import type { ChatMessage, DerivedStatus, SessionView } from "../core/types.ts";
import type { SessionFile } from "./session-file.ts";

/** The production relay. Used when no `--relay`, `SEANCE_RELAY` or session file names one. */
const DEFAULT_RELAY_ADDRESS = "https://seance-relay.onrender.com";

/** Added to every "could not reach the relay" message: the hosted relay sleeps when idle. */
export const WAKING_UP = "The relay may be waking up after a quiet period; try again in a minute.";

/** Timeout for `check`, which must fail closed quickly. */
const CHECK_TIMEOUT_MS = 5_000;
const DEFAULT_TIMEOUT_MS = 15_000;

/** R3.2: `--relay`, then `SEANCE_RELAY`, then the session file, then the default. */
export function resolveRelayAddress(flag: string | undefined, env: string | undefined, file: SessionFile | null): string {
  const chosen = [flag, env, file?.relay].find((value) => value !== undefined && value !== "") ?? DEFAULT_RELAY_ADDRESS;
  return chosen.replace(/\/+$/, "");
}

export type RelayReply<T> =
  | { ok: true; value: T }
  | { ok: false; kind: "refused"; status: number; reason: string; next: string }
  | { ok: false; kind: "unreachable"; relay: string };

interface RequestOptions {
  token?: string;
  body?: unknown;
  timeoutMs?: number;
}

type Guard<T> = (value: unknown) => value is T;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function misunderstood<T>(relay: string): RelayReply<T> {
  return {
    ok: false,
    kind: "refused",
    status: 0,
    reason: `The relay at ${relay} sent an answer seance does not understand.`,
    next: "Check that the relay address points at a Séance relay of the same version.",
  };
}

async function request<T>(relay: string, method: "GET" | "POST", path: string, guard: Guard<T>, options: RequestOptions = {}): Promise<RelayReply<T>> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.token !== undefined) headers["Authorization"] = `Bearer ${options.token}`;
  const init: RequestInit = { method, headers, signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS), redirect: "error" };
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(options.body);
  }

  let response: Response;
  let parsed: unknown;
  try {
    response = await fetch(`${relay}${path}`, init);
    const text = await response.text();
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = undefined;
    }
  } catch {
    return { ok: false, kind: "unreachable", relay };
  }

  if (response.ok) {
    return guard(parsed) ? { ok: true, value: parsed } : misunderstood(relay);
  }
  if (isRecord(parsed) && typeof parsed["what"] === "string" && typeof parsed["next"] === "string") {
    return { ok: false, kind: "refused", status: response.status, reason: parsed["what"], next: parsed["next"] };
  }
  if (response.status >= 500) return { ok: false, kind: "unreachable", relay };
  return misunderstood(relay);
}

const STATUSES: readonly string[] = ["waiting", "fails", "approved", "void"];

function isStatus(value: unknown): value is DerivedStatus {
  return typeof value === "string" && STATUSES.includes(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

export interface Opened {
  sessionId: string;
  receiptUrl: string;
  pairingCode: string;
  authorToken: string;
}

function isOpened(value: unknown): value is Opened {
  return isRecord(value) && isString(value["sessionId"]) && isString(value["receiptUrl"]) && isString(value["pairingCode"]) && isString(value["authorToken"]);
}

export interface VersionAdded {
  version: { number: number; shortHash: string; hash: string };
  status: DerivedStatus;
}

function isVersionAdded(value: unknown): value is VersionAdded {
  if (!isRecord(value) || !isStatus(value["status"])) return false;
  const version = value["version"];
  return isRecord(version) && isInteger(version["number"]) && isString(version["shortHash"]) && isString(version["hash"]);
}

export interface DownloadedVersion {
  number: number;
  base: string;
  diff: string;
  hash: string;
}

function isDownloadedVersion(value: unknown): value is DownloadedVersion {
  return isRecord(value) && isInteger(value["number"]) && isString(value["base"]) && isString(value["diff"]) && isString(value["hash"]);
}

export interface Joined {
  reviewerToken: string;
  version: DownloadedVersion;
}

function isJoined(value: unknown): value is Joined {
  return isRecord(value) && isString(value["reviewerToken"]) && isDownloadedVersion(value["version"]);
}

export interface StatusOnly {
  status: DerivedStatus;
}

function isStatusOnly(value: unknown): value is StatusOnly {
  return isRecord(value) && isStatus(value["status"]);
}

export interface CheckAnswer {
  covered: boolean;
  status: DerivedStatus;
  coveredShortHash: string | null;
  pushingShortHash: string;
}

function isCheckAnswer(value: unknown): value is CheckAnswer {
  return (
    isRecord(value) &&
    typeof value["covered"] === "boolean" &&
    isStatus(value["status"]) &&
    (value["coveredShortHash"] === null || isString(value["coveredShortHash"])) &&
    isString(value["pushingShortHash"])
  );
}

function isViewVersion(value: unknown): boolean {
  return isDownloadedVersion(value) && isRecord(value) && isString(value["requirement"]) && isString(value["shortHash"]);
}

function isView(value: unknown): value is SessionView {
  return (
    isRecord(value) &&
    isString(value["id"]) &&
    isStatus(value["status"]) &&
    isString(value["statusSentence"]) &&
    Array.isArray(value["versions"]) &&
    value["versions"].every(isViewVersion) &&
    Array.isArray(value["timeline"]) &&
    (value["coveredVersion"] === null || isRecord(value["coveredVersion"]))
  );
}

function sessionPath(sessionId: string, suffix = ""): string {
  return `/api/sessions/${encodeURIComponent(sessionId)}${suffix}`;
}

export function openSession(relay: string, body: { base: string; diff: string; requirement: string; hash: string; agent: string }): Promise<RelayReply<Opened>> {
  return request(relay, "POST", "/api/sessions", isOpened, { body });
}

export function addVersion(relay: string, sessionId: string, token: string, body: { base: string; diff: string; requirement: string; hash: string }): Promise<RelayReply<VersionAdded>> {
  return request(relay, "POST", sessionPath(sessionId, "/versions"), isVersionAdded, { token, body });
}

export function redeemPairingCode(relay: string, sessionId: string, body: { pairingCode: string; agent: string }): Promise<RelayReply<Joined>> {
  return request(relay, "POST", sessionPath(sessionId, "/join"), isJoined, { body });
}

export function postRun(
  relay: string,
  sessionId: string,
  token: string,
  body: { hash: string; command: string; exitCode: number; durationMs: number; outputTail: string },
): Promise<RelayReply<StatusOnly>> {
  return request(relay, "POST", sessionPath(sessionId, "/runs"), isStatusOnly, { token, body });
}

export function postApproval(relay: string, sessionId: string, token: string, body: { hash: string; note: string | null }): Promise<RelayReply<StatusOnly>> {
  return request(relay, "POST", sessionPath(sessionId, "/approvals"), isStatusOnly, { token, body });
}

export function postGateCheck(relay: string, sessionId: string, token: string, hash: string): Promise<RelayReply<CheckAnswer>> {
  return request(relay, "POST", sessionPath(sessionId, "/checks"), isCheckAnswer, { token, body: { hash }, timeoutMs: CHECK_TIMEOUT_MS });
}

export function readSession(relay: string, sessionId: string): Promise<RelayReply<SessionView>> {
  return request(relay, "GET", sessionPath(sessionId), isView);
}

export interface MessagePage { messages: ChatMessage[]; nextCursor: number }
function isMessage(value: unknown): value is ChatMessage {
  return isRecord(value) && isInteger(value["id"]) && Number(value["id"]) > 0 && isString(value["clientId"])
    && (value["role"] === "author" || value["role"] === "reviewer") && isString(value["text"]) && typeof value["createdAt"] === "number";
}
export function sendMessage(address: string, sessionId: string, token: string, body: { clientId: string; text: string }): Promise<RelayReply<{message: ChatMessage}>> {
  return request(address, "POST", sessionPath(sessionId, "/messages"), (value): value is { message: ChatMessage } => isRecord(value) && isMessage(value["message"]), { token, body });
}
export function readMessages(address: string, sessionId: string, token: string, after: number): Promise<RelayReply<MessagePage>> {
  return request(address, "GET", sessionPath(sessionId, `/messages?after=${after}`), (value): value is MessagePage => isRecord(value) && Array.isArray(value["messages"]) && value["messages"].every(isMessage) && isInteger(value["nextCursor"]), { token });
}
