import { chmod, mkdir, stat, writeFile } from "node:fs/promises";
import { extname, join as joinPath } from "node:path";
import { fileURLToPath } from "node:url";
import { changeHash, shortHash } from "../../web/hash.js";
import type { ChatMessage, DerivedStatus } from "../core/types.ts";
import * as git from "./git.ts";
import { LocalRefusal } from "./refusal.ts";
import * as relay from "./relay-client.ts";
import type { DownloadedVersion, RelayReply } from "./relay-client.ts";
import { runCheck } from "./run-check.ts";
import { SESSION_DIR, readSessionFile, writeSessionFile } from "./session-file.ts";
import type { SessionFile } from "./session-file.ts";

/** Limits shared with the relay (design, Decision 8). */
const DIFF_LIMIT_BYTES = 102_400;
export const REQUIREMENT_LIMIT_CHARS = 2_000;

/** Where an action runs and who runs it. */
export interface ActionContext {
  /** Any directory inside the clone. */
  cwd: string;
  /** Agent name sent to the relay: the MCP client's name, or `seance-cli`. */
  agent: string;
  /** `--relay`, when given. */
  relayFlag?: string | undefined;
  /** The `SEANCE_RELAY` environment variable, when set. */
  relayEnv?: string | undefined;
}

export interface FileSummary {
  path: string;
  added: number;
  removed: number;
}

export interface VersionSummary {
  number: number;
  shortHash: string;
  requirement: string;
}

export interface RunSummary {
  versionNumber: number | null;
  shortHash: string | null;
  command: string;
  exitCode: number;
  pass: boolean;
  /** The last STATUS_TAIL_CHARS of output, for the failing runs `status` shows; otherwise null. */
  outputTail: string | null;
}

/** How much of a failing run's output `status` prints. */
export const STATUS_TAIL_CHARS = 1_500;

export type ActionResult =
  | { kind: "message_sent"; message: ChatMessage }
  | { kind: "messages"; messages: ChatMessage[]; nextCursor: number }
  | { kind: "preview"; base: string; fileCount: number; added: number; removed: number; hash: string; shortHash: string; diff: string; files: FileSummary[] }
  | { kind: "shared_opened"; receiptUrl: string; pairingCode: string; shortHash: string }
  | { kind: "shared_version"; versionNumber: number; shortHash: string }
  | { kind: "joined"; versionNumber: number; shortHash: string; branch: string; requirement: string | null }
  | { kind: "fetched"; versionNumber: number; shortHash: string; updated: boolean; branch: string; requirement: string }
  | { kind: "ran"; exitCode: number; pass: boolean; durationMs: number; outputTail: string; shortHash: string; timedOut: boolean; status: DerivedStatus }
  | { kind: "approved"; shortHash: string; status: DerivedStatus }
  | { kind: "status"; status: DerivedStatus; statusSentence: string; versions: VersionSummary[]; runs: RunSummary[]; coveredVersion: { number: number; shortHash: string } | null }
  | { kind: "check_ok"; shortHash: string }
  | { kind: "check_blocked"; coveredShortHash: string | null; pushingShortHash: string; message: string }
  | { kind: "check_inactive" }
  | { kind: "check_unreachable"; relay: string }
  | { kind: "hook_installed"; path: string }
  | { kind: "refusal"; reason: string; next: string };

const HEX64 = /^[0-9a-f]{64}$/;

async function guarded(work: () => Promise<ActionResult>): Promise<ActionResult> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof LocalRefusal) return { kind: "refusal", reason: error.reason, next: error.next };
    throw error;
  }
}

function unwrap<T>(reply: RelayReply<T>): T {
  if (reply.ok) return reply.value;
  if (reply.kind === "unreachable") {
    throw new LocalRefusal(
      `Could not reach the relay at ${reply.relay}.`,
      `${relay.WAKING_UP} If it still fails, check the relay address (--relay or SEANCE_RELAY) and your connection.`,
    );
  }
  throw new LocalRefusal(reply.reason, reply.next);
}

function relayFor(ctx: ActionContext, file: SessionFile | null): string {
  return relay.resolveRelayAddress(ctx.relayFlag, ctx.relayEnv, file);
}

async function refuseDirty(top: string, what: string): Promise<void> {
  const dirty = await git.dirtyFiles(top);
  if (dirty.length > 0) {
    throw new LocalRefusal(
      `These tracked files have uncommitted changes: ${dirty.join(", ")}. ${what}`,
      "Commit or stash them, then run the command again.",
    );
  }
}

const ONLY_COMMITS = "Only commits are shared and pushed.";

async function resolveBase(top: string, flag: string | undefined, file: SessionFile | null): Promise<string> {
  if (flag !== undefined) {
    const base = await git.resolveCommit(top, flag);
    if (base === null) {
      throw new LocalRefusal(
        `The base "${flag}" does not name a commit in this clone.`,
        "Pass a branch, tag or commit id that exists here, for example --base origin/main.",
      );
    }
    return base;
  }
  if (file !== null) {
    if (!(await git.commitExists(top, file.base))) {
      throw new LocalRefusal(
        `The base ${file.base} from the session file is not in this clone.`,
        "Fetch that commit from the shared remote, or pass the base with --base <ref>.",
      );
    }
    return file.base;
  }
  const base = await git.mergeBaseWithMain(top);
  if (base === null) {
    throw new LocalRefusal(
      "Could not find a base: `git merge-base HEAD main` found no commit (is there a branch named main?).",
      "Pass the base with --base <ref>, for example --base origin/main.",
    );
  }
  return base;
}

interface DerivedChange {
  base: string;
  bytes: Uint8Array;
  text: string;
  hash: string;
  files: FileSummary[];
}

/** The change `<base>..HEAD` as preview, share and check all see it. */
async function deriveChange(top: string, base: string): Promise<DerivedChange> {
  const counts = await git.numstat(top, base);
  const binary = counts.filter((file) => file.binary).map((file) => file.path);
  if (binary.length > 0) {
    throw new LocalRefusal(
      `Binary changes are not supported in v1: ${binary.join(", ")}.`,
      "Remove the binary files from these commits, then run seance preview again.",
    );
  }
  const bytes = await git.pinnedDiff(top, base);
  if (bytes.length === 0) {
    throw new LocalRefusal(
      `There are no committed changes between ${shortHash(base)} and HEAD.`,
      "Commit your change, then run seance preview.",
    );
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new LocalRefusal(
      "The diff is not valid UTF-8 text, so it cannot be shared in v1.",
      "Save the changed files as UTF-8, commit again, then run seance preview.",
    );
  }
  if (bytes.length > DIFF_LIMIT_BYTES) {
    throw new LocalRefusal(
      `The diff is ${bytes.length} bytes; the limit is ${DIFF_LIMIT_BYTES} bytes (100 KiB).`,
      "Share a smaller change.",
    );
  }
  const hash = await changeHash(base, bytes);
  return { base, bytes, text, hash, files: counts.map(({ path, added, removed }) => ({ path, added, removed })) };
}

function authorFileOrNull(file: SessionFile | null): SessionFile | null {
  return file !== null && file.role === "author" ? file : null;
}

/** R3.4: show exactly what `share` would send. Sends nothing. */
export function preview(ctx: ActionContext, options: { base?: string | undefined } = {}): Promise<ActionResult> {
  return guarded(async () => {
    const top = await git.topLevel(ctx.cwd);
    await refuseDirty(top, ONLY_COMMITS);
    const file = authorFileOrNull(await readSessionFile(top));
    const change = await deriveChange(top, await resolveBase(top, options.base, file));
    return {
      kind: "preview",
      base: change.base,
      fileCount: change.files.length,
      added: change.files.reduce((sum, file) => sum + file.added, 0),
      removed: change.files.reduce((sum, file) => sum + file.removed, 0),
      hash: change.hash,
      shortHash: shortHash(change.hash),
      diff: change.text,
      files: change.files,
    };
  });
}

/** R3.8 to R3.13: send the previewed change, opening a session or adding a version. */
export function share(ctx: ActionContext, options: { requirement: string; hash: string; base?: string | undefined }): Promise<ActionResult> {
  return guarded(async () => {
    if (!HEX64.test(options.hash)) {
      throw new LocalRefusal(
        "The hash must be the 64-character change hash that seance preview printed.",
        "Run seance preview and pass its full change hash with --hash.",
      );
    }
    const requirement = options.requirement.trim();
    if (requirement === "") {
      throw new LocalRefusal("The requirement is empty.", "Describe in one or two sentences what the change must do, with --requirement.");
    }
    if (requirement.length > REQUIREMENT_LIMIT_CHARS) {
      throw new LocalRefusal(
        `The requirement is ${requirement.length} characters; the limit is ${REQUIREMENT_LIMIT_CHARS}.`,
        "Shorten the requirement and share again.",
      );
    }

    const top = await git.topLevel(ctx.cwd);
    const file = await readSessionFile(top);
    if (file !== null && file.role === "reviewer") {
      throw new LocalRefusal(
        "This clone joined a session as the reviewer, so it cannot share a change.",
        "Share from the author's clone.",
      );
    }
    if (!(await git.isIgnored(top, `${SESSION_DIR}/session.json`))) {
      throw new LocalRefusal(
        `${SESSION_DIR}/ is not ignored by git in this clone, so the session file and its token could be committed.`,
        `Add the line ${SESSION_DIR}/ to .gitignore (or to .git/info/exclude), commit, then run seance preview again.`,
      );
    }
    await refuseDirty(top, ONLY_COMMITS);
    const change = await deriveChange(top, await resolveBase(top, options.base, file));
    if (change.hash !== options.hash) {
      throw new LocalRefusal(
        `The change is now ${shortHash(change.hash)}, not the ${shortHash(options.hash)} that was previewed. Nothing was sent.`,
        "Run seance preview again, show it to the user, and share the new hash after an explicit yes.",
      );
    }

    const address = relayFor(ctx, file);
    const body = { base: change.base, diff: change.text, requirement, hash: change.hash };
    if (file === null) {
      const opened = unwrap(await relay.openSession(address, { ...body, agent: ctx.agent }));
      await writeSessionFile(top, { relay: address, sessionId: opened.sessionId, role: "author", token: opened.authorToken, base: change.base });
      return { kind: "shared_opened", receiptUrl: opened.receiptUrl, pairingCode: opened.pairingCode, shortHash: shortHash(change.hash) };
    }
    const added = unwrap(await relay.addVersion(address, file.sessionId, file.token, body));
    await writeSessionFile(top, { relay: address, sessionId: file.sessionId, role: "author", token: file.token, base: change.base });
    return { kind: "shared_version", versionNumber: added.version.number, shortHash: shortHash(added.version.hash) };
  });
}

const SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** A receipt link `<relay>/s/<id>`, or a bare session id. */
function parseLink(link: string): { relay: string | null; sessionId: string } {
  const trimmed = link.trim();
  if (SESSION_ID.test(trimmed)) return { relay: null, sessionId: trimmed };
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    url = new URL("invalid:");
  }
  const match = /^(.*)\/s\/([A-Za-z0-9_-]{1,128})\/?$/.exec(url.pathname);
  if ((url.protocol !== "https:" && url.protocol !== "http:") || match === null) {
    throw new LocalRefusal(
      "The link is not a receipt link of the form https://<relay>/s/<id>.",
      "Copy the receipt link exactly as the author sent it.",
    );
  }
  const [, prefix = "", sessionId = ""] = match;
  return { relay: `${url.origin}${prefix}`, sessionId };
}

/** Verify downloaded bytes and apply them at their base on `seance/<short>`, as one commit. */
async function applyVersion(top: string, version: DownloadedVersion): Promise<string> {
  const bytes = new TextEncoder().encode(version.diff);
  let recomputed: string;
  try {
    recomputed = await changeHash(version.base, bytes);
  } catch {
    recomputed = "";
  }
  if (recomputed !== version.hash) {
    throw new LocalRefusal(
      `Version ${version.number} says its hash is ${shortHash(version.hash)}, but the downloaded bytes hash to ${shortHash(recomputed) || "nothing (the base is malformed)"}. Nothing was applied.`,
      "Do not approve this version. Tell the author, then run seance fetch again.",
    );
  }
  if (!(await git.commitExists(top, version.base))) {
    throw new LocalRefusal(
      `The base commit ${version.base} of version ${version.number} is not in this clone.`,
      "Fetch that commit from the shared remote (for example git fetch origin), then run seance fetch.",
    );
  }
  await refuseDirty(top, "Applying a version replaces the checked-out tree.");
  const branch = `seance/${shortHash(version.hash)}`;
  await git.checkoutBranch(top, branch, version.base);
  await git.applyDiff(top, bytes);
  await git.commitApplied(top, `seance: version ${version.number} (${shortHash(version.hash)})`);
  return branch;
}

async function requirementOf(address: string, sessionId: string, versionNumber: number): Promise<string | null> {
  const reply = await relay.readSession(address, sessionId);
  if (!reply.ok) return null;
  return reply.value.versions.find((version) => version.number === versionNumber)?.requirement ?? null;
}

/** R3.14 to R3.20: redeem the pairing code, verify the latest version and apply it. */
export function join(ctx: ActionContext, options: { link: string; pairingCode: string }): Promise<ActionResult> {
  return guarded(async () => {
    const target = parseLink(options.link);
    const top = await git.topLevel(ctx.cwd);
    const existing = await readSessionFile(top);
    if (existing !== null) {
      throw existing.role === "author"
        ? new LocalRefusal("This clone is the author's side of a session.", "Join from a separate clone of the repository.")
        : new LocalRefusal("This clone has already joined a session.", "Run seance fetch to get the latest version.");
    }
    // Checked before redeeming: the pairing code works only once.
    await refuseDirty(top, "Joining replaces the checked-out tree.");

    const address = target.relay ?? relayFor(ctx, null);
    const joined = unwrap(await relay.redeemPairingCode(address, target.sessionId, { pairingCode: options.pairingCode, agent: ctx.agent }));
    const file: SessionFile = { relay: address, sessionId: target.sessionId, role: "reviewer", token: joined.reviewerToken, base: joined.version.base };
    await writeSessionFile(top, file);

    const branch = await applyVersion(top, joined.version);
    await writeSessionFile(top, { ...file, appliedHash: joined.version.hash });
    return {
      kind: "joined",
      versionNumber: joined.version.number,
      shortHash: shortHash(joined.version.hash),
      branch,
      requirement: await requirementOf(address, target.sessionId, joined.version.number),
    };
  });
}

async function reviewerFile(top: string): Promise<SessionFile> {
  const file = await readSessionFile(top);
  if (file === null) {
    throw new LocalRefusal("This clone has not joined a session.", "Run seance join <receipt link> <pairing code> first.");
  }
  if (file.role !== "reviewer") {
    throw new LocalRefusal("This clone is the author's side of the session; only the reviewer's clone does this.", "Run it in the reviewer's clone.");
  }
  return file;
}

function appliedHashOf(file: SessionFile): string {
  if (file.appliedHash === undefined) {
    throw new LocalRefusal("No version is applied in this clone yet.", "Run seance fetch to download, verify and apply the latest version.");
  }
  return file.appliedHash;
}

/** R3.21, R3.22: apply the latest version if it is newer than the applied one. */
export function fetchLatest(ctx: ActionContext): Promise<ActionResult> {
  return guarded(async () => {
    const top = await git.topLevel(ctx.cwd);
    const file = await reviewerFile(top);
    const address = relayFor(ctx, file);
    const view = unwrap(await relay.readSession(address, file.sessionId));
    const latest = view.versions.reduce<(typeof view.versions)[number] | undefined>(
      (best, version) => (best === undefined || version.number > best.number ? version : best),
      undefined,
    );
    if (latest === undefined) {
      throw new LocalRefusal("The session has no versions.", "Ask the author to share a version.");
    }
    const branch = `seance/${shortHash(latest.hash)}`;
    if (file.appliedHash === latest.hash) {
      return { kind: "fetched", versionNumber: latest.number, shortHash: shortHash(latest.hash), updated: false, branch, requirement: latest.requirement };
    }
    await applyVersion(top, latest);
    await writeSessionFile(top, { ...file, relay: address, base: latest.base, appliedHash: latest.hash });
    return { kind: "fetched", versionNumber: latest.number, shortHash: shortHash(latest.hash), updated: true, branch, requirement: latest.requirement };
  });
}

/** R3.23 to R3.25: run the reviewer's command on the applied version and post the run record. */
export function run(ctx: ActionContext, options: { command: string; timeoutMs?: number | undefined }): Promise<ActionResult> {
  return guarded(async () => {
    const command = options.command.trim();
    if (command === "") {
      throw new LocalRefusal("No command was given.", "Pass the command to run, for example seance run -- npm test.");
    }
    const top = await git.topLevel(ctx.cwd);
    const file = await reviewerFile(top);
    const hash = appliedHashOf(file);
    const outcome = await runCheck(command, top, options.timeoutMs);
    const posted = unwrap(
      await relay.postRun(relayFor(ctx, file), file.sessionId, file.token, {
        hash,
        command,
        exitCode: outcome.exitCode,
        durationMs: outcome.durationMs,
        outputTail: outcome.outputTail,
      }),
    );
    return { kind: "ran", ...outcome, shortHash: shortHash(hash), status: posted.status };
  });
}

/** R3.26, R3.27: approve the applied version. */
export function approve(ctx: ActionContext, options: { note?: string | undefined } = {}): Promise<ActionResult> {
  return guarded(async () => {
    const top = await git.topLevel(ctx.cwd);
    const file = await reviewerFile(top);
    const hash = appliedHashOf(file);
    const note = options.note === undefined || options.note.trim() === "" ? null : options.note.trim();
    const posted = unwrap(await relay.postApproval(relayFor(ctx, file), file.sessionId, file.token, { hash, note }));
    return { kind: "approved", shortHash: shortHash(hash), status: posted.status };
  });
}

/** R3.28: the derived status, the versions, the run records and what the approval covers. */
export function status(ctx: ActionContext): Promise<ActionResult> {
  return guarded(async () => {
    const top = await git.topLevel(ctx.cwd);
    const file = await readSessionFile(top);
    if (file === null) {
      throw new LocalRefusal("This clone has no session.", "Run seance share (author) or seance join (reviewer) first.");
    }
    const view = unwrap(await relay.readSession(relayFor(ctx, file), file.sessionId));
    const runs: RunSummary[] = [];
    const tails: string[] = [];
    for (const row of view.timeline) {
      if ((row.kind === "run_failed" || row.kind === "run_passed") && row.command !== undefined && row.exitCode !== undefined) {
        runs.push({ versionNumber: row.versionNumber, shortHash: row.shortHash, command: row.command, exitCode: row.exitCode, pass: row.kind === "run_passed", outputTail: null });
        tails.push(row.outputTail ?? "");
      }
    }
    // The author needs the input that broke the change: the output of every failing run on the
    // latest version, or, while the latest has no runs yet, of the newest failing run before it.
    const latestNumber = Math.max(0, ...view.versions.map((version) => version.number));
    const failing = runs.flatMap((entry, index) => (entry.pass ? [] : [index]));
    const latestHasRuns = runs.some((entry) => entry.versionNumber === latestNumber);
    const shown = latestHasRuns ? failing.filter((index) => runs[index]?.versionNumber === latestNumber) : failing.slice(-1);
    for (const index of shown) {
      const entry = runs[index];
      if (entry !== undefined) entry.outputTail = (tails[index] ?? "").slice(-STATUS_TAIL_CHARS);
    }
    return {
      kind: "status",
      status: view.status,
      statusSentence: view.statusSentence,
      versions: view.versions.map((version) => ({ number: version.number, shortHash: version.shortHash, requirement: version.requirement })),
      runs,
      coveredVersion: view.coveredVersion,
    };
  });
}

const BLOCKED_NEXT = "Next: run seance preview, share the new version, and ask the reviewer to run it again and approve it.";

/** R3.29 to R3.34: the gate. Recompute the hash of `<base>..HEAD` and ask the relay. */
export function check(ctx: ActionContext, options: { base?: string | undefined } = {}): Promise<ActionResult> {
  return guarded(async () => {
    const top = await git.topLevel(ctx.cwd);
    const file = await readSessionFile(top);
    if (file === null || file.role !== "author") return { kind: "check_inactive" };
    let change: DerivedChange;
    try {
      change = await deriveChange(top, await resolveBase(top, options.base, file));
    } catch (error) {
      if (error instanceof LocalRefusal) throw new LocalRefusal(`Push blocked. ${error.reason}`, error.next);
      throw error;
    }
    const address = relayFor(ctx, file);
    const reply = await relay.postGateCheck(address, file.sessionId, file.token, change.hash);
    if (!reply.ok) {
      if (reply.kind === "unreachable") return { kind: "check_unreachable", relay: reply.relay };
      throw new LocalRefusal(`Push blocked. ${reply.reason}`, reply.next);
    }
    const pushing = shortHash(change.hash);
    if (reply.value.covered) return { kind: "check_ok", shortHash: pushing };
    const covered = reply.value.coveredShortHash;
    const first = covered === null ? `Push blocked. No approval covers ${pushing}.` : `Push blocked. Approval covers ${covered}; you are pushing ${pushing}.`;
    return { kind: "check_blocked", coveredShortHash: covered, pushingShortHash: pushing, message: `${first}\n${BLOCKED_NEXT}` };
  });
}

/** Marker line that identifies a hook written by install-hook. */
export const HOOK_MARKER = "# Written by seance install-hook.";

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function hookScript(): string {
  const self = fileURLToPath(import.meta.url);
  const cli = fileURLToPath(new URL(`../cli${extname(self)}`, import.meta.url));
  return [
    "#!/bin/sh",
    HOOK_MARKER,
    "# Refuses the push unless an approval on the relay covers exactly the code being pushed.",
    `exec ${shellQuote(process.execPath)} ${shellQuote(cli)} check`,
    "",
  ].join("\n");
}

/** R3.35, R3.36: write the git pre-push hook into the hooks directory git reports. */
export function installHook(ctx: ActionContext, options: { force?: boolean | undefined } = {}): Promise<ActionResult> {
  return guarded(async () => {
    const top = await git.topLevel(ctx.cwd);
    const dir = await git.hooksDir(top);
    const path = joinPath(dir, "pre-push");
    const exists = await stat(path).then(
      () => true,
      () => false,
    );
    if (exists && options.force !== true) {
      throw new LocalRefusal(`A pre-push hook already exists at ${path}; it was left unchanged.`, "Run seance install-hook --force to replace it.");
    }
    await mkdir(dir, { recursive: true });
    await writeFile(path, hookScript(), { mode: 0o755 });
    await chmod(path, 0o755);
    return { kind: "hook_installed", path };
  });
}

async function chatSession(ctx: ActionContext): Promise<SessionFile> {
  const file = await readSessionFile(await git.topLevel(ctx.cwd));
  if (!file) throw new LocalRefusal("This clone has no session", "Share or join a session first");
  return file;
}
export function send(ctx: ActionContext, options: { text: string; id: string }): Promise<ActionResult> {
  return guarded(async () => {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(options.id) || !options.text.trim() || Array.from(options.text).length > 4000) throw new LocalRefusal("Invalid message or message ID", "Send 1–4000 characters and an ID of 1–64 letters, digits, underscores or hyphens");
    const file = await chatSession(ctx);
    const result = unwrap(await relay.sendMessage(relayFor(ctx, file), file.sessionId, file.token, { clientId: options.id, text: options.text }));
    return { kind: "message_sent", message: result.message };
  });
}
export function messages(ctx: ActionContext, options: { after?: number | undefined } = {}): Promise<ActionResult> {
  return guarded(async () => {
    const after = options.after ?? 0;
    if (!Number.isSafeInteger(after) || after < 0) throw new LocalRefusal("Invalid message cursor", "Use 0 or the last received message ID");
    const file = await chatSession(ctx);
    const result = unwrap(await relay.readMessages(relayFor(ctx, file), file.sessionId, file.token, after));
    return { kind: "messages", ...result };
  });
}
