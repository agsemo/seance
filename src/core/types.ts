// The session model. Records only: nothing here stores a status, an "approved"
// flag or a mark that an approval is no longer valid. Coverage and status are
// computed from these records on every read (coverage.ts, status.ts).

export type Role = "author" | "reviewer";

export interface Version {
  number: number;
  base: string;
  diff: string;
  hash: string;
  createdAt: number;
  requirement: string;
}

export interface RunRecord {
  hash: string;
  command: string;
  exitCode: number;
  pass: boolean;
  durationMs: number;
  outputTail: string;
  createdAt: number;
}

export interface Approval {
  hash: string;
  note: string | null;
  createdAt: number;
}

export interface GateCheck {
  hash: string;
  covered: boolean;
  createdAt: number;
}

export type EventKind =
  | "version_shared"
  | "reviewer_joined"
  | "run_failed"
  | "run_passed"
  | "approved"
  | "check_allowed"
  | "check_refused"
  | "refusal";

export interface Event {
  kind: EventKind;
  versionNumber: number | null;
  hash: string | null;
  at: number;
  detail: string;
}

export interface ChatMessage {
  id: number;
  clientId: string;
  role: Role;
  text: string;
  createdAt: number;
}

export interface Session {
  messages?: ChatMessage[] | undefined;
  id: string;
  authorToken: string;
  reviewerToken: string | null;
  /** Normalised (no dash, upper case). Kept after redemption so a reuse is recognised. */
  pairingCode: string;
  pairingCreatedAt: number;
  pairingRedeemed: boolean;
  authorAgent: string;
  reviewerAgent: string | null;
  createdAt: number;
  /** Time of the last accepted write; drives the 72-hour expiry. */
  lastActivityAt: number;
  versions: Version[];
  runs: RunRecord[];
  approvals: Approval[];
  gateChecks: GateCheck[];
  events: Event[];
  /** True for the Recorded_Session; the store refuses writes to it. */
  recorded: boolean;
}

/**
 * One request to change a Session. `role` is the role of the bearer token,
 * resolved by the caller. The reducer decides whether that role may act.
 */
export type Action =
  | { type: "add_version"; role: Role; base: string; diff: string; hash: string; requirement: string }
  | { type: "redeem_pairing"; role: Role; pairingCode: string; reviewerToken: string; reviewerAgent: string }
  | {
      type: "post_run";
      role: Role;
      hash: string;
      command: string;
      exitCode: number;
      durationMs: number;
      outputTail: string;
    }
  | { type: "post_approval"; role: Role; hash: string; note: string | null }
  | { type: "post_gate_check"; role: Role; hash: string };

export type RefusalCode =
  | "wrong_role"
  | "not_latest_version"
  | "unresolved_failure"
  | "no_passing_run"
  | "unknown_version"
  | "duplicate_version"
  | "pairing_mismatch"
  | "pairing_reused"
  | "pairing_expired"
  | "limit";

/** `reason`: what happened. `next`: what to do next. */
export interface Refusal {
  reason: string;
  next: string;
  code: RefusalCode;
}

export type ReduceResult =
  | { ok: true; session: Session; event: Event }
  | { ok: false; refusal: Refusal };

export type DerivedStatus = "waiting" | "fails" | "approved" | "void";

/** What `GET /api/sessions/:id` returns. Never holds a token or the pairing code. */
export interface SessionView {
  messages?: ChatMessage[] | undefined;
  id: string;
  status: DerivedStatus;
  statusSentence: string;
  authorAgent: string;
  reviewerAgent: string | null;
  shared: { fileCount: number; addedLines: number; removedLines: number };
  versions: Array<{
    number: number;
    base: string;
    shortHash: string;
    hash: string;
    requirement: string;
    diff: string;
    createdAt: number;
  }>;
  coveredVersion: { number: number; shortHash: string } | null;
  timeline: Array<{
    kind: EventKind;
    versionNumber: number | null;
    shortHash: string | null;
    at: number;
    detail: string;
    command?: string;
    exitCode?: number;
    outputTail?: string;
  }>;
  /** The package version, as in package.json (for example "1.0.0"). */
  version: string;
}
