// Reads and checks data/recorded-session.json: schema, recomputed hashes, no secrets.
import { Buffer } from "node:buffer";
import { readFile } from "node:fs/promises";
import { changeHash, shortHash } from "../../web/hash.js";
import type { SessionView } from "../core/types.ts";
import { recordedSessionFile } from "./schemas.ts";

export class RecordedSessionError extends Error {}

// A base64url run of 43 characters is the shape of a token; 8 pairing-alphabet characters split by a
// dash is the shape of a pairing code. Neither may appear in any string value of the file.
const TOKEN_SHAPE = /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/;
const PAIRING_SHAPE = /(?<![A-Za-z0-9])[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}(?![A-Za-z0-9])/g;
// The placeholder that help text and the docs print where a code goes. It is not a code.
const PAIRING_PLACEHOLDER = "XXXX-XXXX";

/** Every string value in a parsed JSON value, at any depth, with the path of the field that holds it. */
function* stringValues(value: unknown, path: string): Generator<[string, string]> {
  if (typeof value === "string") {
    yield [path, value];
  } else if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) yield* stringValues(item, `${path}[${index}]`);
  } else if (typeof value === "object" && value !== null) {
    for (const [key, item] of Object.entries(value)) yield* stringValues(item, path === "" ? key : `${path}.${key}`);
  }
}

/** The kind of secret a string looks like, or null. */
function secretShape(text: string): "a token" | "a pairing code" | null {
  if (TOKEN_SHAPE.test(text)) return "a token";
  for (const match of text.matchAll(PAIRING_SHAPE)) {
    if (match[0] !== PAIRING_PLACEHOLDER) return "a pairing code";
  }
  return null;
}

/** Checks a parsed recorded session and returns it as a view. Throws RecordedSessionError on any problem. */
export async function checkRecordedSession(text: string, source: string): Promise<SessionView> {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new RecordedSessionError(`${source} is not valid JSON. Fix the file or remove it, then start the relay again.`);
  }
  const parsed = recordedSessionFile.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue === undefined || issue.path.length === 0 ? "the top level" : issue.path.join(".");
    throw new RecordedSessionError(
      `${source} does not match the session view format at ${where}: ${issue?.message ?? "unknown problem"}. Record it again from GET /api/sessions/<id>.`,
    );
  }
  for (const [field, value] of stringValues(json, "")) {
    const shape = secretShape(value);
    if (shape !== null) {
      throw new RecordedSessionError(
        `${source} has a string shaped like ${shape} at ${field}. Remove it; the recording must hold no secrets.`,
      );
    }
  }
  for (const version of parsed.data.versions) {
    const hash = await changeHash(version.base, new Uint8Array(Buffer.from(version.diff, "utf8")));
    if (hash !== version.hash || shortHash(hash) !== version.shortHash) {
      throw new RecordedSessionError(
        `${source}: version ${version.number} has hash ${shortHash(version.hash)}, but its base and diff give ${shortHash(hash)}. Record the session again without editing it.`,
      );
    }
  }
  const view = parsed.data;
  return {
    ...view,
    timeline: view.timeline.map(({ command, exitCode, outputTail, ...row }) => ({
      ...row,
      ...(command === undefined ? {} : { command }),
      ...(exitCode === undefined ? {} : { exitCode }),
      ...(outputTail === undefined ? {} : { outputTail }),
    })),
  };
}

/** Loads the recorded session, or returns null when the file does not exist. */
export async function loadRecordedSession(file: URL): Promise<SessionView | null> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
  return checkRecordedSession(text, file.pathname);
}
