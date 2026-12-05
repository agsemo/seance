// The only module that holds or changes session state.
import { Buffer } from "node:buffer";
import { normalisePairingCode } from "../core/pairing.ts";
import { reduce } from "../core/reducer.ts";
import type { Action, Event, Refusal, Role, Session, SessionView } from "../core/types.ts";
import { RECORDED_SESSION_ID } from "./config.ts";
import { newPairingCode, newSessionId, newToken, secretsEqual } from "./ids.ts";

export const SESSION_LIMIT = 500;
export const VERSION_LIMIT = 20;
/** Run records, approvals and gate checks together. */
export const RECORD_LIMIT = 200;
/** Refusal rows stop being added once a timeline holds this many rows. */
export const TIMELINE_LIMIT = 500;

/** A refusal as the relay answers it: status code, what happened, what to do next. */
export interface Problem {
  status: number;
  what: string;
  next: string;
}

/** Same status and body for an unknown id, a wrong token and a token of the wrong role. */
export const UNKNOWN_SESSION: Problem = {
  status: 404,
  what: "No such session.",
  next: "Check the link or pairing code.",
};

export const RECORDED_READ_ONLY: Problem = {
  status: 403,
  what: "The recorded session is read-only.",
  next: "Open your own session with seance share.",
};

export type StoreResult = { ok: true; session: Session } | { ok: false; problem: Problem };

export interface NewSession {
  base: string;
  diff: string;
  hash: string;
  requirement: string;
  agent: string;
}

export interface SessionPersistence {
  load(): Session[];
  save(session: Session): void;
  delete(id: string): void;
}

export interface StoreOptions {
  persistence?: SessionPersistence;
  now: () => number;
  ttlMs: number;
  recorded: SessionView | null;
  /** Budget for the diff bytes of all live sessions together. The recorded session does not count. */
  maxStoredBytes: number;
}

const RELAY_FULL: Problem = {
  status: 503,
  what: "The relay is full: it holds as many diff bytes as it is allowed to store.",
  next: "Try again later, when older sessions have expired, or run your own relay.",
};

function storedBytesOf(session: Session): number {
  return session.versions.reduce((sum, version) => sum + Buffer.byteLength(version.diff, "utf8"), 0)
    + (session.messages ?? []).reduce((sum, message) => sum + Buffer.byteLength(message.text, "utf8"), 0);
}

const RECORDED_REFUSALS = new Set<Refusal["code"]>(["wrong_role", "pairing_reused", "pairing_expired"]);

/** A wrong-role refusal is answered exactly like an unknown session, so a token cannot probe. */
function problemFor(refusal: Refusal): Problem {
  switch (refusal.code) {
    case "wrong_role":
      return UNKNOWN_SESSION;
    case "pairing_expired":
      return { status: 410, what: refusal.reason, next: refusal.next };
    case "limit":
      return { status: 413, what: refusal.reason, next: refusal.next };
    default:
      return { status: 409, what: refusal.reason, next: refusal.next };
  }
}

function hashOf(action: Action): string | null {
  return action.type === "redeem_pairing" ? null : action.hash;
}

export class SessionStore {
  readonly #sessions = new Map<string, Session>();
  readonly #now: () => number;
  readonly #ttlMs: number;
  readonly #recorded: SessionView | null;
  readonly #maxStoredBytes: number;
  #storedBytes = 0;
  readonly #persistence: SessionPersistence | undefined;

  constructor(options: StoreOptions) {
    this.#persistence = options.persistence;
    this.#now = options.now;
    this.#ttlMs = options.ttlMs;
    this.#maxStoredBytes = options.maxStoredBytes;
    this.#recorded = options.recorded === null ? null : { ...options.recorded, id: RECORDED_SESSION_ID };
    for (const session of this.#persistence?.load() ?? []) {
      if (this.#expired(session)) { this.#persistence?.delete(session.id); continue; }
      if (this.#sessions.has(session.id) || this.#sessions.size >= SESSION_LIMIT || this.#storedBytes + storedBytesOf(session) > this.#maxStoredBytes) throw Error("Stored sessions exceed relay limits");
      this.#sessions.set(session.id, session);
      this.#storedBytes += storedBytesOf(session);
    }
  }

  #commit(session: Session): void {
    this.#persistence?.save(session);
    const previous = this.#sessions.get(session.id);
    this.#storedBytes += storedBytesOf(session) - (previous ? storedBytesOf(previous) : 0);
    this.#sessions.set(session.id, session);
  }

  /** A message is conversation data, never a reducer action or approval. */
  postMessage(id: string, role: Role, clientId: string, text: string): StoreResult {
    if (this.isRecorded(id)) return { ok: false, problem: RECORDED_READ_ONLY };
    const session = this.find(id);
    if (!session) return { ok: false, problem: UNKNOWN_SESSION };
    const messages = session.messages ?? [];
    const previous = messages.find(message => message.role === role && message.clientId === clientId);
    if (previous) return previous.text === text ? { ok: true, session } : {
      ok: false, problem: { status: 409, what: "Message ID already has different text", next: "Use a new ID for a different message" },
    };
    if (messages.length >= 500) return { ok: false, problem: { status: 413, what: "Session message limit reached (500)", next: "Open a new session" } };
    if (!this.#fits(text)) return { ok: false, problem: RELAY_FULL };
    const now = this.#now();
    const updated = { ...session, lastActivityAt: now, messages: [...messages, { id: messages.length + 1, clientId, role, text, createdAt: now }] };
    this.#commit(updated);
    return { ok: true, session: updated };
  }

  #expired(session: Session): boolean {
    return this.#now() - session.lastActivityAt >= this.#ttlMs;
  }

  /** A live session, or undefined for an unknown or expired id. Expired sessions are deleted on sight. */
  find(id: string): Session | undefined {
    const session = this.#sessions.get(id);
    if (session === undefined) return undefined;
    if (this.#expired(session)) {
      this.#delete(session);
      return undefined;
    }
    return session;
  }

  /** The only place a session leaves the map, so its diff bytes go back to the budget. */
  #delete(session: Session): void {
    this.#persistence?.delete(session.id);
    this.#sessions.delete(session.id);
    this.#storedBytes -= storedBytesOf(session);
  }

  /** Diff bytes held by live sessions, swept first. */
  storedBytes(): number {
    this.sweep();
    return this.#storedBytes;
  }

  #fits(diff: string): boolean {
    const bytes = Buffer.byteLength(diff, "utf8");
    if (this.#storedBytes + bytes <= this.#maxStoredBytes) return true;
    return this.storedBytes() + bytes <= this.#maxStoredBytes;
  }

  isRecorded(id: string): boolean {
    return this.#recorded !== null && id === RECORDED_SESSION_ID;
  }

  recordedView(): SessionView | null {
    return this.#recorded;
  }

  liveCount(): number {
    this.sweep();
    return this.#sessions.size;
  }

  /** Opens a session with its first version. The hash has been checked by the caller. */
  create(input: NewSession): StoreResult {
    if (this.liveCount() >= SESSION_LIMIT) {
      return {
        ok: false,
        problem: { status: 503, what: `Too many live sessions (limit ${SESSION_LIMIT}).`, next: "Try again later." },
      };
    }
    if (!this.#fits(input.diff)) return { ok: false, problem: RELAY_FULL };
    const now = this.#now();
    let id = newSessionId();
    while (this.#sessions.has(id)) id = newSessionId();
    const empty: Session = {
      id,
      authorToken: newToken(),
      reviewerToken: null,
      pairingCode: newPairingCode(),
      pairingCreatedAt: now,
      pairingRedeemed: false,
      authorAgent: input.agent,
      reviewerAgent: null,
      createdAt: now,
      lastActivityAt: now,
      versions: [],
      runs: [],
      approvals: [],
      gateChecks: [],
      events: [],
      recorded: false,
    };
    const result = reduce(
      empty,
      { type: "add_version", role: "author", base: input.base, diff: input.diff, hash: input.hash, requirement: input.requirement },
      now,
    );
    if (!result.ok) return { ok: false, problem: problemFor(result.refusal) };
    this.#commit(result.session);
    return { ok: true, session: result.session };
  }

  /** The role whose token this is, or null. Compares in constant time against both tokens. */
  roleOf(session: Session, token: string | null): "author" | "reviewer" | null {
    if (token === null) return null;
    const author = secretsEqual(token, session.authorToken);
    const reviewer = session.reviewerToken !== null && secretsEqual(token, session.reviewerToken);
    if (author) return "author";
    if (reviewer) return "reviewer";
    return null;
  }

  /** True when the code matches the session's pairing code after normalisation, in constant time. */
  pairingMatches(session: Session, code: string): boolean {
    return secretsEqual(normalisePairingCode(code), normalisePairingCode(session.pairingCode));
  }

  /** Runs an action through the reducer, enforces the limits, and stores the result. */
  apply(id: string, action: Action): StoreResult {
    if (this.isRecorded(id)) return { ok: false, problem: RECORDED_READ_ONLY };
    const session = this.find(id);
    if (session === undefined) return { ok: false, problem: UNKNOWN_SESSION };
    const now = this.#now();
    const result = reduce(session, action, now);
    if (!result.ok) {
      const refusal = result.refusal;
      if (RECORDED_REFUSALS.has(refusal.code) || action.type === "post_approval") {
        this.#addRefusalRow(session, action, refusal, now);
      }
      return { ok: false, problem: problemFor(refusal) };
    }
    const limit = this.#overLimit(session, action);
    if (limit !== null) return { ok: false, problem: limit };
    if (action.type === "add_version") {
      if (!this.#fits(action.diff)) return { ok: false, problem: RELAY_FULL };
    }
    this.#commit(result.session);
    return { ok: true, session: result.session };
  }

  #overLimit(session: Session, action: Action): Problem | null {
    if (action.type === "add_version" && session.versions.length >= VERSION_LIMIT) {
      return {
        status: 413,
        what: `This session already holds ${VERSION_LIMIT} versions, the limit.`,
        next: "Open a new session for further changes.",
      };
    }
    const isRecord = action.type === "post_run" || action.type === "post_approval" || action.type === "post_gate_check";
    const records = session.runs.length + session.approvals.length + session.gateChecks.length;
    if (isRecord && records >= RECORD_LIMIT) {
      return {
        status: 413,
        what: `This session already holds ${RECORD_LIMIT} records, the limit.`,
        next: "Open a new session to continue the review.",
      };
    }
    return null;
  }

  /** Refusal rows do not count as activity, so they never extend a session's life. */
  #addRefusalRow(session: Session, action: Action, refusal: Refusal, now: number): void {
    if (session.events.length >= TIMELINE_LIMIT) return;
    const hash = hashOf(action);
    const version = hash === null ? undefined : session.versions.find((candidate) => candidate.hash === hash);
    const row: Event = {
      kind: "refusal",
      versionNumber: version?.number ?? null,
      hash,
      at: now,
      detail: refusal.reason,
    };
    this.#commit({ ...session, events: [...session.events, row] });
  }

  /** Deletes sessions whose last accepted write is older than the time to live. Returns how many went. */
  sweep(): number {
    let deleted = 0;
    for (const session of this.#sessions.values()) {
      if (this.#expired(session)) {
        this.#delete(session);
        deleted += 1;
      }
    }
    return deleted;
  }
}
