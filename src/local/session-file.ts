import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { LocalRefusal } from "./refusal.ts";

/** `.seance/session.json` in a clone. It holds a token, so it is never printed, logged or returned. */
export interface SessionFile {
  relay: string;
  sessionId: string;
  role: "author" | "reviewer";
  token: string;
  base: string;
  appliedHash?: string;
}

export const SESSION_DIR = ".seance";

function sessionFilePath(topLevel: string): string {
  return join(topLevel, SESSION_DIR, "session.json");
}

const HEX40 = /^[0-9a-f]{40}$/;
const HEX64 = /^[0-9a-f]{64}$/;

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

function parse(value: unknown): SessionFile | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const { relay, sessionId, role, token, base, appliedHash } = record;
  if (!nonEmptyString(relay) || !nonEmptyString(sessionId) || !nonEmptyString(token)) return null;
  if (role !== "author" && role !== "reviewer") return null;
  if (typeof base !== "string" || !HEX40.test(base)) return null;
  const file: SessionFile = { relay, sessionId, role, token, base };
  if (appliedHash !== undefined) {
    if (typeof appliedHash !== "string" || !HEX64.test(appliedHash)) return null;
    file.appliedHash = appliedHash;
  }
  return file;
}

/** The session file of this clone, or null when there is none. */
export async function readSessionFile(topLevel: string): Promise<SessionFile | null> {
  const path = sessionFilePath(topLevel);
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw new LocalRefusal(`The session file ${path} could not be read.`, "Check its permissions, then try again.");
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    value = null;
  }
  const file = parse(value);
  if (file === null) {
    throw new LocalRefusal(
      `The session file ${path} is damaged.`,
      "Restore the file, or delete it yourself if this session is over, then try again.",
    );
  }
  return file;
}

/** Write the session file with mode 0600, replacing any previous one in one step. */
export async function writeSessionFile(topLevel: string, file: SessionFile): Promise<void> {
  const dir = join(topLevel, SESSION_DIR);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const path = sessionFilePath(topLevel);
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });
  await chmod(temporary, 0o600);
  await rename(temporary, path);
}
