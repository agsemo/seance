// Starts a relay on a random localhost port with an injected clock, and gives small request helpers.
import { Buffer } from "node:buffer";
import type { AddressInfo } from "node:net";
import { changeHash } from "../../web/hash.js";
import type { SessionView } from "../../src/core/types.ts";
import { DEFAULT_MAX_STORED_BYTES } from "../../src/relay/config.ts";
import { createRelay } from "../../src/relay/server.ts";
import type { Relay } from "../../src/relay/server.ts";
import type { StaticRoots } from "../../src/relay/static.ts";
import { DATA_ROOT, WEB_ROOT } from "../../src/relay/static.ts";

export const PACKAGE_VERSION = "9.9.9-test";

export class FakeClock {
  #now: number;
  constructor(start = Date.UTC(2026, 9, 31, 12, 0, 0)) {
    this.#now = start;
  }
  now = (): number => this.#now;
  advance(ms: number): void {
    this.#now += ms;
  }
}

export interface TestRelay {
  relay: Relay;
  clock: FakeClock;
  url: string;
  logs: string[];
  close: () => Promise<void>;
}

export interface TestRelayOptions {
  persistence?: import("../../src/relay/store.ts").SessionPersistence;
  recorded?: SessionView | null;
  roots?: StaticRoots;
  trustProxy?: boolean;
  sessionTtlHours?: number;
  maxStoredBytes?: number;
}

export async function startRelay(options: TestRelayOptions = {}): Promise<TestRelay> {
  const clock = new FakeClock();
  const logs: string[] = [];
  const relay = createRelay({
    ...(options.persistence ? { persistence: options.persistence } : {}),
    now: clock.now,
    sessionTtlHours: options.sessionTtlHours ?? 72,
    publicUrl: null,
    trustProxy: options.trustProxy ?? false,
    packageVersion: PACKAGE_VERSION,
    recorded: options.recorded ?? null,
    maxStoredBytes: options.maxStoredBytes ?? DEFAULT_MAX_STORED_BYTES,
    roots: options.roots ?? { web: WEB_ROOT, data: DATA_ROOT },
    log: (line) => logs.push(line),
  });
  await new Promise<void>((resolve) => relay.server.listen(0, "127.0.0.1", resolve));
  const { port } = relay.server.address() as AddressInfo;
  return {
    relay,
    clock,
    url: `http://127.0.0.1:${port}`,
    logs,
    close: () =>
      new Promise<void>((resolve) => {
        relay.server.close(() => resolve());
        relay.server.closeAllConnections();
      }),
  };
}

export interface JsonReply {
  status: number;
  headers: Headers;
  text: string;
  json: Record<string, unknown>;
}

export async function call(
  base: string,
  method: string,
  path: string,
  body?: unknown,
  token?: string,
  extraHeaders: Record<string, string> = {},
): Promise<JsonReply> {
  const headers: Record<string, string> = { ...extraHeaders };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token !== undefined) headers["Authorization"] = `Bearer ${token}`;
  const init: RequestInit = { method, headers };
  if (body !== undefined) init.body = typeof body === "string" ? body : JSON.stringify(body);
  const res = await fetch(`${base}${path}`, init);
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === "object" && parsed !== null) json = parsed as Record<string, unknown>;
  } catch {
    json = {};
  }
  return { status: res.status, headers: res.headers, text, json };
}

export const BASE_A = "a".repeat(40);

/** A small diff whose text depends on `n`, so each call gives a different change. */
export function sampleDiff(n: number): string {
  return [
    "diff --git a/src/slug.js b/src/slug.js",
    "index 3b18e512dba79e4c8300dd08aeb37f8e728b8dad..9f1c2a4d0b7e6f53a8c1d2e3f4a5b6c7d8e9f0a1 100644",
    "--- a/src/slug.js",
    "+++ b/src/slug.js",
    "@@ -1,2 +1,2 @@",
    "-export const LIMIT = 0;",
    `+export const LIMIT = ${n};`,
    " export function slugify(title) {",
    "",
  ].join("\n");
}

export async function hashOf(base: string, diff: string): Promise<string> {
  return changeHash(base, new Uint8Array(Buffer.from(diff, "utf8")));
}

export interface OpenedSession {
  sessionId: string;
  pairingCode: string;
  authorToken: string;
  receiptUrl: string;
  hash: string;
}

export async function openSession(base: string, n = 1, agent = "Kiro"): Promise<OpenedSession> {
  const diff = sampleDiff(n);
  const hash = await hashOf(BASE_A, diff);
  const reply = await call(base, "POST", "/api/sessions", { base: BASE_A, diff, requirement: "Slugs never empty.", hash, agent });
  if (reply.status !== 201) throw new Error(`open failed: ${reply.status} ${reply.text}`);
  return {
    sessionId: String(reply.json["sessionId"]),
    pairingCode: String(reply.json["pairingCode"]),
    authorToken: String(reply.json["authorToken"]),
    receiptUrl: String(reply.json["receiptUrl"]),
    hash,
  };
}

export async function joinSession(base: string, opened: OpenedSession, agent = "Claude Code"): Promise<string> {
  const reply = await call(base, "POST", `/api/sessions/${opened.sessionId}/join`, { pairingCode: opened.pairingCode, agent });
  if (reply.status !== 200) throw new Error(`join failed: ${reply.status} ${reply.text}`);
  return String(reply.json["reviewerToken"]);
}

export async function addVersion(base: string, opened: OpenedSession, n: number): Promise<{ status: number; hash: string; reply: JsonReply }> {
  const diff = sampleDiff(n);
  const hash = await hashOf(BASE_A, diff);
  const reply = await call(
    base,
    "POST",
    `/api/sessions/${opened.sessionId}/versions`,
    { base: BASE_A, diff, requirement: "Slugs never empty.", hash },
    opened.authorToken,
  );
  return { status: reply.status, hash, reply };
}

export function postRun(base: string, sessionId: string, token: string, hash: string, exitCode: number, command = "npm test"): Promise<JsonReply> {
  return call(base, "POST", `/api/sessions/${sessionId}/runs`, { hash, command, exitCode, durationMs: 1200, outputTail: exitCode === 0 ? "ok" : "1 failing" }, token);
}

export function postApproval(base: string, sessionId: string, token: string, hash: string): Promise<JsonReply> {
  return call(base, "POST", `/api/sessions/${sessionId}/approvals`, { hash, note: null }, token);
}

export function postCheck(base: string, sessionId: string, token: string, hash: string): Promise<JsonReply> {
  return call(base, "POST", `/api/sessions/${sessionId}/checks`, { hash }, token);
}
