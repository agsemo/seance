// Shared fast-check arbitraries for the core tests: bases, hashes, diffs, pairing
// codes, and random sequences that mix valid and invalid actions, plus a fold
// that runs a sequence through `reduce` and reports every step as it happens.
import fc, { type Arbitrary } from "fast-check";
import { reduce } from "../../src/core/reducer.ts";
import { latestVersion } from "../../src/core/status.ts";
import type { Action, ReduceResult, Role, Session } from "../../src/core/types.ts";

const HEX = [..."0123456789abcdef"];
/** The relay's pairing alphabet: no 0/O or 1/I/L look-alikes. */
export const PAIRING_ALPHABET = [..."23456789ABCDEFGHJKMNPQRSTUVWXYZ"];

function hexString(length: number): Arbitrary<string> {
  return fc.array(fc.constantFrom(...HEX), { minLength: length, maxLength: length }).map((chars) => chars.join(""));
}

export const baseArb = hexString(40);
export const hashArb = hexString(64);
export const diffBytesArb = fc.uint8Array({ maxLength: 512 });

/** A stored (normalised) pairing code. */
export const pairingCodeArb = fc
  .array(fc.constantFrom(...PAIRING_ALPHABET), { minLength: 8, maxLength: 8 })
  .map((chars) => chars.join(""));

/** How a code is typed: which letters are lower case, and whether the dash is there. */
export interface Presentation {
  lowerMask: number;
  dashed: boolean;
}

export const presentationArb: Arbitrary<Presentation> = fc.record({
  lowerMask: fc.integer({ min: 0, max: 255 }),
  dashed: fc.boolean(),
});

export function present(code: string, { lowerMask, dashed }: Presentation): string {
  const typed = [...code].map((char, index) => ((lowerMask >> index) & 1 ? char.toLowerCase() : char)).join("");
  return dashed ? `${typed.slice(0, 4)}-${typed.slice(4)}` : typed;
}

/** A session as the relay holds it just before its first Version is added. */
export function emptySession(pairingCode: string, createdAt: number): Session {
  return {
    id: "session-under-test",
    authorToken: "author-token-under-test",
    reviewerToken: null,
    pairingCode,
    pairingCreatedAt: createdAt,
    pairingRedeemed: false,
    authorAgent: "author-agent",
    reviewerAgent: null,
    createdAt,
    lastActivityAt: createdAt,
    versions: [],
    runs: [],
    approvals: [],
    gateChecks: [],
    events: [],
    recorded: false,
  };
}

/**
 * Which hash an action names, resolved against the session at that step:
 * the latest version, an older version, a hash no version has, or a "twin"
 * that shares the 8-character short hash of the newest approved (else latest) hash.
 */
export type HashPick =
  | { from: "latest" }
  | { from: "older"; index: number }
  | { from: "unknown"; hash: string }
  | { from: "twin"; suffix: string };

export type Intent = { elapsedMs: number } & (
  | { kind: "add"; role: Role; base: string; diff: string; pick: HashPick }
  | { kind: "redeem"; role: Role; matching: boolean; wrongAt: number; presentation: Presentation }
  | { kind: "run"; role: Role; pick: HashPick; command: string; exitCode: number }
  | { kind: "approve"; role: Role; pick: HashPick }
  | { kind: "check"; role: Role; pick: HashPick }
);

function weighted<T>(...options: Array<[number, Arbitrary<T>]>): Arbitrary<T> {
  return fc.oneof(...options.map(([weight, arbitrary]) => ({ weight, arbitrary })));
}

/** Mostly the right role, sometimes the wrong one. */
function roleArb(right: Role): Arbitrary<Role> {
  const wrong: Role = right === "author" ? "reviewer" : "author";
  return weighted([4, fc.constant(right)], [1, fc.constant(wrong)]);
}

const pickArb = (latestWeight: number): Arbitrary<HashPick> =>
  weighted<HashPick>(
    [latestWeight, fc.constant({ from: "latest" })],
    [2, fc.nat({ max: 30 }).map((index) => ({ from: "older", index }))],
    [2, hashArb.map((hash) => ({ from: "unknown", hash }))],
    [1, hexString(56).map((suffix) => ({ from: "twin", suffix }))],
  );

/** Mostly short steps; sometimes more than the 30-minute pairing lifetime. */
const elapsedArb = weighted([9, fc.integer({ min: 1, max: 60_000 })], [1, fc.integer({ min: 30 * 60_000, max: 3 * 3_600_000 })]);

export const COMMANDS = ["npm test", "npm run lint"] as const;

const intentArb: Arbitrary<Intent> = weighted<Intent>(
  [
    2,
    fc.record({
      elapsedMs: elapsedArb,
      kind: fc.constant("add" as const),
      role: roleArb("author"),
      base: weighted([3, fc.constant("a".repeat(40))], [1, baseArb]),
      diff: fc.string({ maxLength: 40 }),
      // An add that names the latest or an older hash is a duplicate.
      pick: weighted<HashPick>([6, hashArb.map((hash) => ({ from: "unknown", hash }))], [1, pickArb(1)]),
    }),
  ],
  [
    1,
    fc.record({
      elapsedMs: elapsedArb,
      kind: fc.constant("redeem" as const),
      role: roleArb("reviewer"),
      matching: weighted([4, fc.constant(true)], [1, fc.constant(false)]),
      wrongAt: fc.nat({ max: 7 }),
      presentation: presentationArb,
    }),
  ],
  [
    5,
    fc.record({
      elapsedMs: elapsedArb,
      kind: fc.constant("run" as const),
      role: roleArb("reviewer"),
      pick: pickArb(8),
      command: fc.constantFrom(...COMMANDS),
      exitCode: weighted([3, fc.constant(0)], [2, fc.integer({ min: 1, max: 255 })]),
    }),
  ],
  [
    3,
    fc.record({
      elapsedMs: elapsedArb,
      kind: fc.constant("approve" as const),
      role: roleArb("reviewer"),
      pick: pickArb(8),
    }),
  ],
  [
    2,
    fc.record({
      elapsedMs: elapsedArb,
      kind: fc.constant("check" as const),
      role: roleArb("author"),
      pick: pickArb(4),
    }),
  ],
);

export interface Scenario {
  pairingCode: string;
  createdAt: number;
  intents: Intent[];
}

/** A session opened with one valid Version, then 0 to 60 random valid and invalid actions. */
export const scenarioArb: Arbitrary<Scenario> = fc.record({
  pairingCode: pairingCodeArb,
  createdAt: fc.integer({ min: 0, max: 2_000_000_000_000 }),
  intents: fc
    .tuple(
      fc.record({
        elapsedMs: fc.constant(0),
        kind: fc.constant("add" as const),
        role: fc.constant<Role>("author"),
        base: baseArb,
        diff: fc.string({ maxLength: 40 }),
        pick: hashArb.map((hash): HashPick => ({ from: "unknown", hash })),
      }),
      fc.array(intentArb, { maxLength: 60, size: "max" }),
    )
    .map(([first, rest]) => [first, ...rest]),
});

/** Changes the last character so the result differs from every hash in `taken`. */
function avoid(hash: string, taken: ReadonlySet<string>): string {
  let candidate = hash;
  let step = 1;
  while (taken.has(candidate)) {
    const last = HEX[(HEX.indexOf(candidate.at(-1) ?? "0") + step) % 16] ?? "0";
    candidate = `${candidate.slice(0, 63)}${last}`;
    step += 1;
  }
  return candidate;
}

export function resolvePick(session: Session, pick: HashPick): string {
  const versionHashes = new Set(session.versions.map((version) => version.hash));
  switch (pick.from) {
    case "latest":
      return latestVersion(session)?.hash ?? avoid("0".repeat(64), versionHashes);
    case "older": {
      const version = session.versions[pick.index % Math.max(1, session.versions.length)];
      return version?.hash ?? avoid("0".repeat(64), versionHashes);
    }
    case "unknown":
      return avoid(pick.hash, versionHashes);
    case "twin": {
      const target = session.approvals.at(-1)?.hash ?? latestVersion(session)?.hash ?? "0".repeat(64);
      return avoid(`${target.slice(0, 8)}${pick.suffix}`, new Set([...versionHashes, target]));
    }
  }
}

function mistype(code: string, at: number): string {
  const current = code[at] ?? "2";
  const replacement = PAIRING_ALPHABET[(PAIRING_ALPHABET.indexOf(current) + 1) % PAIRING_ALPHABET.length] ?? "2";
  return `${code.slice(0, at)}${replacement}${code.slice(at + 1)}`;
}

export function toAction(session: Session, intent: Intent): Action {
  switch (intent.kind) {
    case "add":
      return {
        type: "add_version",
        role: intent.role,
        base: intent.base,
        diff: intent.diff,
        hash: resolvePick(session, intent.pick),
        requirement: "Generated requirement.",
      };
    case "redeem": {
      const code = intent.matching ? session.pairingCode : mistype(session.pairingCode, intent.wrongAt);
      return {
        type: "redeem_pairing",
        role: intent.role,
        pairingCode: present(code, intent.presentation),
        reviewerToken: "reviewer-token-under-test",
        reviewerAgent: "reviewer-agent",
      };
    }
    case "run":
      return {
        type: "post_run",
        role: intent.role,
        hash: resolvePick(session, intent.pick),
        command: intent.command,
        exitCode: intent.exitCode,
        durationMs: 10,
        outputTail: "generated output",
      };
    case "approve":
      return { type: "post_approval", role: intent.role, hash: resolvePick(session, intent.pick), note: null };
    case "check":
      return { type: "post_gate_check", role: intent.role, hash: resolvePick(session, intent.pick) };
  }
}

export interface Step {
  /** A deep copy of the session taken before `reduce` was called. */
  before: Session;
  /** The very object passed to `reduce`, to detect mutation. */
  input: Session;
  action: Action;
  result: ReduceResult;
  /** The session after the step: the new session if accepted, else the input. */
  after: Session;
  now: number;
}

/**
 * Folds a scenario through `reduce`. `onStep` runs right after each call,
 * before the next action, so invariants are checked at every step.
 */
export function runScenario(scenario: Scenario, onStep: (step: Step) => void = () => {}): Session {
  let session = emptySession(scenario.pairingCode, scenario.createdAt);
  let now = scenario.createdAt;
  for (const intent of scenario.intents) {
    now += intent.elapsedMs;
    const before = structuredClone(session);
    const action = toAction(session, intent);
    const result = reduce(session, action, now);
    const after = result.ok ? result.session : session;
    onStep({ before, input: session, action, result, after, now });
    session = after;
  }
  return session;
}

/** Number of runs per property: at least 200, as the task requires. */
export const RUNS = 300;
