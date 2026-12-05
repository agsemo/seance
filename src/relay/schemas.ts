// zod schemas for request bodies and the recorded session file.
import { Buffer } from "node:buffer";
import { z } from "zod";
import type { EventKind } from "../core/types.ts";

/** 100 KiB. */
export const DIFF_LIMIT_BYTES = 102_400;
export const REQUIREMENT_LIMIT_CHARS = 2_000;
export const NOTE_LIMIT_CHARS = 2_000;
export const COMMAND_LIMIT_CHARS = 1_000;
export const OUTPUT_TAIL_LIMIT_CHARS = 4_000;
export const AGENT_LIMIT_CHARS = 100;

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function codePoints(value: string): number {
  let count = 0;
  for (const _ of value) count += 1;
  return count;
}

/** The two parts of every relay error, plus the status code. */
export interface BodyProblem {
  status: 400 | 413;
  what: string;
  next: string;
}

const NEXT_FOR_SHAPE = "Update seance on this machine to the relay's version, then try again.";

// Limit messages are looked up by field when an issue has code "too_big".
const LIMITS: Record<string, { what: string; next: string }> = {
  diff: { what: "Diff exceeds 100 KiB.", next: "Share a smaller change." },
  requirement: {
    what: `Requirement text exceeds ${REQUIREMENT_LIMIT_CHARS} characters.`,
    next: "Shorten the requirement text and share again.",
  },
  note: { what: `Note exceeds ${NOTE_LIMIT_CHARS} characters.`, next: "Shorten the note and approve again." },
  command: {
    what: `Command exceeds ${COMMAND_LIMIT_CHARS} characters.`,
    next: "Run a shorter command, for example a script that wraps the long one.",
  },
  outputTail: {
    what: `Output tail exceeds ${OUTPUT_TAIL_LIMIT_CHARS} characters.`,
    next: "Send only the last 4000 characters of the output.",
  },
  agent: { what: `Agent name exceeds ${AGENT_LIMIT_CHARS} characters.`, next: "Report a shorter agent name." },
};

function text(field: string, max: number, options: { allowEmpty: boolean }) {
  return z.string({ error: `${field} must be a string.` }).superRefine((value, ctx) => {
    if (!options.allowEmpty && value.length === 0) {
      ctx.addIssue({ code: "custom", message: `${field} must not be empty.` });
    }
    if (LONE_SURROGATE.test(value)) {
      ctx.addIssue({ code: "custom", message: `${field} is not valid UTF-8.` });
    }
    if (codePoints(value) > max) {
      ctx.addIssue({ code: "too_big", maximum: max, origin: "string", inclusive: true, input: value, message: field });
    }
  });
}

const base = z.string({ error: "base must be a string." }).regex(/^[0-9a-f]{40}$/, "base must be 40 lower-case hex characters.");
const hash = z.string({ error: "hash must be a string." }).regex(/^[0-9a-f]{64}$/, "hash must be 64 lower-case hex characters.");

const diff = z.string({ error: "diff must be a string." }).superRefine((value, ctx) => {
  if (value.length === 0) ctx.addIssue({ code: "custom", message: "diff must not be empty." });
  if (LONE_SURROGATE.test(value)) ctx.addIssue({ code: "custom", message: "diff is not valid UTF-8." });
  if (Buffer.byteLength(value, "utf8") > DIFF_LIMIT_BYTES) {
    ctx.addIssue({ code: "too_big", maximum: DIFF_LIMIT_BYTES, origin: "string", inclusive: true, input: value, message: "diff" });
  }
});

const agent = text("agent", AGENT_LIMIT_CHARS, { allowEmpty: false });

export const createSessionBody = z.strictObject({
  base,
  diff,
  requirement: text("requirement", REQUIREMENT_LIMIT_CHARS, { allowEmpty: false }),
  hash,
  agent,
});

export const addVersionBody = z.strictObject({
  base,
  diff,
  requirement: text("requirement", REQUIREMENT_LIMIT_CHARS, { allowEmpty: false }),
  hash,
});

export const chatBody = z.strictObject({
  clientId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  text: text("text", 4000, { allowEmpty: false }).refine(value => value.trim().length > 0, "Message must not be blank"),
});

export const joinBody = z.strictObject({
  pairingCode: z.string({ error: "pairingCode must be a string." }).max(32, "pairingCode must be 8 characters, shown as XXXX-XXXX."),
  agent,
});

export const runBody = z.strictObject({
  hash,
  command: text("command", COMMAND_LIMIT_CHARS, { allowEmpty: false }),
  exitCode: z.int({ error: "exitCode must be an integer." }),
  durationMs: z.int({ error: "durationMs must be an integer." }).nonnegative("durationMs must not be negative."),
  outputTail: text("outputTail", OUTPUT_TAIL_LIMIT_CHARS, { allowEmpty: true }),
});

export const approvalBody = z.strictObject({
  hash,
  note: text("note", NOTE_LIMIT_CHARS, { allowEmpty: true }).nullable().optional(),
});

export const checkBody = z.strictObject({ hash });

const EVENT_KINDS = [
  "version_shared",
  "reviewer_joined",
  "run_failed",
  "run_passed",
  "approved",
  "check_allowed",
  "check_refused",
  "refusal",
] as const satisfies readonly EventKind[];
// Fails to type-check if the core adds an event kind that this list lacks.
type MissingKind = Exclude<EventKind, (typeof EVENT_KINDS)[number]>;
const eventKind = z.enum(EVENT_KINDS satisfies ([MissingKind] extends [never] ? readonly EventKind[] : never));
const shortHashField = z.string().regex(/^[0-9a-f]{8}$/, "shortHash must be 8 lower-case hex characters.");
const count = z.int().nonnegative();
const time = z.number().nonnegative();

/**
 * data/recorded-session.json: one session view exactly as GET /api/sessions/:id returned it.
 * Strict objects, so a token or pairing-code field cannot be present.
 */
export const recordedSessionFile = z.strictObject({
  messages: z.array(chatBody.extend({ id: z.int().positive(), role: z.enum(["author", "reviewer"]), createdAt: time })).max(500).optional(),
  id: z.string().min(1),
  status: z.enum(["waiting", "fails", "approved", "void"]),
  statusSentence: z.string().min(1),
  authorAgent: z.string().min(1),
  reviewerAgent: z.string().min(1).nullable(),
  shared: z.strictObject({ fileCount: count, addedLines: count, removedLines: count }),
  versions: z
    .array(
      z.strictObject({
        number: z.int().positive(),
        base,
        shortHash: shortHashField,
        hash,
        requirement: z.string(),
        diff,
        createdAt: time,
      }),
    )
    .min(1, "versions must hold at least one version."),
  coveredVersion: z.strictObject({ number: z.int().positive(), shortHash: shortHashField }).nullable(),
  timeline: z.array(
    z.strictObject({
      kind: eventKind,
      versionNumber: z.int().positive().nullable(),
      shortHash: shortHashField.nullable(),
      at: time,
      detail: z.string(),
      command: z.string().optional(),
      exitCode: z.int().optional(),
      outputTail: z.string().optional(),
    }),
  ),
  version: z.string().min(1),
});

export type RecordedSessionFile = z.infer<typeof recordedSessionFile>;

/** Turns a validation failure into a 413 naming the limit, or a 400 naming the field. */
export function describeProblem(error: z.ZodError): BodyProblem {
  const tooBig = error.issues.find((issue) => issue.code === "too_big");
  if (tooBig !== undefined) {
    const field = String(tooBig.path[0] ?? tooBig.message);
    const limit = LIMITS[field];
    if (limit !== undefined) return { status: 413, what: limit.what, next: limit.next };
  }
  const first = error.issues[0];
  if (first === undefined) return { status: 400, what: "The request body is not valid.", next: NEXT_FOR_SHAPE };
  if (first.code === "unrecognized_keys") {
    return { status: 400, what: `The request has unexpected fields: ${first.keys.join(", ")}.`, next: NEXT_FOR_SHAPE };
  }
  const what = first.path.length === 0 ? "The request body must be a JSON object." : first.message;
  return { status: 400, what: what.endsWith(".") ? what : `${what}.`, next: NEXT_FOR_SHAPE };
}
