// Single-process durable storage; keep the database on a persistent private volume.
import { chmodSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { Session } from "../core/types.ts";
import type { SessionPersistence } from "./store.ts";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const time = z.number().finite().nonnegative();
const token = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const snapshot = z.strictObject({
  id: token, authorToken: token, reviewerToken: token.nullable(), pairingCode: z.string().min(1),
  pairingCreatedAt: time, pairingRedeemed: z.boolean(), authorAgent: z.string(), reviewerAgent: z.string().nullable(),
  createdAt: time, lastActivityAt: time, recorded: z.literal(false),
  versions: z.array(z.strictObject({ number: z.int().positive(), base: z.string().regex(/^[a-f0-9]{40}$/), diff: z.string(), hash, createdAt: time, requirement: z.string() })).max(20),
  runs: z.array(z.strictObject({ hash, command: z.string(), exitCode: z.int(), pass: z.boolean(), durationMs: time, outputTail: z.string(), createdAt: time })).max(200),
  approvals: z.array(z.strictObject({ hash, note: z.string().nullable(), createdAt: time })).max(200),
  gateChecks: z.array(z.strictObject({ hash, covered: z.boolean(), createdAt: time })).max(200),
  events: z.array(z.strictObject({ kind: z.enum(["version_shared", "reviewer_joined", "run_failed", "run_passed", "approved", "check_allowed", "check_refused", "refusal"]), versionNumber: z.int().positive().nullable(), hash: hash.nullable(), at: time, detail: z.string() })).max(1000),
  messages: z.array(z.strictObject({ id: z.int().positive(), clientId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), role: z.enum(["author", "reviewer"]), text: z.string().max(8000), createdAt: time })).max(500).optional(),
});

export class SqliteSessionPersistence implements SessionPersistence {
  readonly #db: DatabaseSync;
  constructor(path: string) {
    const absolute = resolve(path);
    mkdirSync(dirname(absolute), { recursive: true, mode: 0o700 });
    this.#db = new DatabaseSync(absolute);
    chmodSync(absolute, 0o600);
    this.#db.exec("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, payload TEXT NOT NULL)");
  }
  load(): Session[] {
    const rows = this.#db.prepare("SELECT id, payload FROM sessions LIMIT 501").all();
    if (rows.length > 500) throw Error("Stored session limit exceeded");
    return rows.map(row => {
      if (typeof row.payload !== "string" || Buffer.byteLength(row.payload) > 16 * 1024 * 1024) throw Error("Invalid stored session size");
      const session = snapshot.parse(JSON.parse(row.payload));
      if (session.id !== row.id || session.id === "recorded") throw Error("Invalid stored session identity");
      const ids = new Set<string>();
      for (const [index, message] of (session.messages ?? []).entries()) {
        const key = `${message.role}:${message.clientId}`;
        if (message.id !== index + 1 || ids.has(key)) throw Error("Invalid stored message sequence");
        ids.add(key);
      }
      return { ...session, messages: session.messages ?? [] };
    });
  }
  save(session: Session): void {
    this.#db.prepare("INSERT INTO sessions(id,payload) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload").run(session.id, JSON.stringify(session));
  }
  delete(id: string): void { this.#db.prepare("DELETE FROM sessions WHERE id=?").run(id); }
  close(): void { this.#db.close(); }
}
