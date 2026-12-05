// node:http server: routing, security headers, body size cap, one-line JSON logs.
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { RelayApi } from "./api.ts";
import type { ApiResponse } from "./api.ts";
import { PairingRateLimiter } from "./rate-limit.ts";
import { staticFile } from "./static.ts";
import type { StaticRoots } from "./static.ts";
import { SessionStore } from "./store.ts";
import type { SessionPersistence } from "./store.ts";
import type { SessionView } from "../core/types.ts";

/** 256 KiB. */
export const BODY_LIMIT_BYTES = 262_144;

const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

/** Longer than a hosting proxy's idle time, so the proxy never reuses a connection the relay has closed. */
const KEEP_ALIVE_TIMEOUT_MS = 65_000;
/** Must exceed the keep-alive timeout, or Node can drop a request that arrives on a reused connection. */
const HEADERS_TIMEOUT_MS = 66_000;
/** File systems refuse longer names; such a path is answered as not found. */
const MAX_SEGMENT_LENGTH = 255;

const SESSION_HEADERS: Record<string, string> = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex",
};

export interface RelayOptions {
  persistence?: SessionPersistence;
  now: () => number;
  sessionTtlHours: number;
  publicUrl: string | null;
  trustProxy: boolean;
  packageVersion: string;
  recorded: SessionView | null;
  /** Store-wide budget for stored diff bytes; the recorded session does not count. */
  maxStoredBytes: number;
  roots: StaticRoots;
  /** Receives one JSON line per request. Lines hold no ids, tokens, codes, diffs or output. */
  log: (line: string) => void;
}

export interface Relay {
  server: Server;
  store: SessionStore;
  limiter: PairingRateLimiter;
}

class BodyError extends Error {
  readonly status: number;
  readonly next: string;
  constructor(status: number, what: string, next: string) {
    super(what);
    this.status = status;
    this.next = next;
  }
}

const BODY_TOO_LARGE = new BodyError(413, "Request body exceeds 256 KiB.", "Send a smaller request; a diff may be at most 100 KiB.");

function readBody(req: IncomingMessage): Promise<unknown> {
  const declared = Number(req.headers["content-length"] ?? "0");
  if (declared > BODY_LIMIT_BYTES) return Promise.reject(BODY_TOO_LARGE);
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let failed = false;
    req.on("data", (chunk: Buffer) => {
      if (failed) return;
      size += chunk.length;
      if (size > BODY_LIMIT_BYTES) {
        failed = true;
        chunks.length = 0;
        reject(BODY_TOO_LARGE);
        return;
      }
      chunks.push(chunk);
    });
    req.on("error", (error) => {
      if (!failed) reject(error);
    });
    req.on("end", () => {
      if (failed) return;
      if (size === 0) {
        resolve(undefined);
        return;
      }
      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
      } catch {
        reject(new BodyError(400, "The request body is not valid UTF-8.", "Send the diff and texts as UTF-8 JSON."));
        return;
      }
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(new BodyError(400, "The request body is not valid JSON.", "Send a JSON object with Content-Type application/json."));
      }
    });
  });
}

function clientAddress(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const forwarded = req.headers["x-forwarded-for"];
    const value = Array.isArray(forwarded) ? forwarded.at(-1) : forwarded;
    const last = value?.split(",").at(-1)?.trim();
    if (last !== undefined && last !== "") return last;
  }
  return req.socket.remoteAddress ?? "unknown";
}

function isSessionPath(pathname: string): boolean {
  return pathname.startsWith("/api/") || pathname.startsWith("/s/") || pathname === "/recorded-session.json";
}

// Log labels are fixed strings: no path segment a client sent ever reaches a log line.
const NAMED_ROUTES = new Set(["/", "/hash.js", "/recorded-session.json", "/healthz", "/api/sessions", "/api/recorded"]);
const API_ACTIONS = new Set(["join", "versions", "runs", "approvals", "checks", "messages"]);
const API_SESSION_PATH = /^\/api\/sessions\/[^/]+(?:\/([^/]+))?$/;

function routeLabel(pathname: string): string {
  if (NAMED_ROUTES.has(pathname)) return pathname;
  const api = API_SESSION_PATH.exec(pathname);
  if (api !== null) {
    const action = api[1];
    if (action === undefined) return "/api/sessions/:id";
    return API_ACTIONS.has(action) ? `/api/sessions/:id/${action}` : "/api/*";
  }
  if (pathname === "/api" || pathname.startsWith("/api/")) return "/api/*";
  if (pathname.startsWith("/s/")) return "/s/:id";
  if (pathname.startsWith("/js/")) return "/js/*";
  if (pathname.startsWith("/css/")) return "/css/*";
  return "other";
}

export function createRelay(options: RelayOptions): Relay {
  const store = new SessionStore({ now: options.now, ttlMs: options.sessionTtlHours * 3_600_000, recorded: options.recorded, maxStoredBytes: options.maxStoredBytes, ...(options.persistence ? { persistence: options.persistence } : {}) });
  const limiter = new PairingRateLimiter(options.now);
  let server: Server;

  const publicBase = (): string => {
    if (options.publicUrl !== null) return options.publicUrl;
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    return `http://localhost:${port}`;
  };

  const api = new RelayApi({ store, limiter, packageVersion: options.packageVersion, publicBase });

  const send = (
    res: ServerResponse,
    head: boolean,
    status: number,
    headers: Record<string, string>,
    body: Buffer | string,
  ): void => {
    res.writeHead(status, { ...SECURITY_HEADERS, ...headers, "Content-Length": String(Buffer.byteLength(body)) });
    res.end(head ? undefined : body);
  };

  const sendJson = (
    res: ServerResponse,
    head: boolean,
    status: number,
    value: unknown,
    extra: Record<string, string> = {},
  ): void => {
    send(res, head, status, { "Content-Type": "application/json; charset=utf-8", ...extra }, JSON.stringify(value));
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<{ route: string; status: number }> => {
    const method = req.method ?? "GET";
    const head = method === "HEAD";
    let pathname: string;
    try {
      pathname = new URL(req.url ?? "/", "http://relay.invalid").pathname;
    } catch {
      sendJson(res, head, 400, { what: "The request address is not valid.", next: "Check the address." });
      return { route: "other", status: 400 };
    }
    const sessionHeaders = isSessionPath(pathname) ? SESSION_HEADERS : {};

    if (pathname === "/healthz") {
      if (method !== "GET" && method !== "HEAD") {
        sendJson(res, head, 405, { what: "This route does not answer that method.", next: "Use GET." }, { Allow: "GET, HEAD" });
        return { route: "/healthz", status: 405 };
      }
      sendJson(res, head, 200, { ok: true, version: options.packageVersion });
      return { route: "/healthz", status: 200 };
    }

    let body: unknown;
    if (method === "POST") {
      try {
        body = await readBody(req);
      } catch (error) {
        const problem = error instanceof BodyError ? error : new BodyError(400, "The request body could not be read.", "Send the request again.");
        res.setHeader("Connection", "close");
        sendJson(res, false, problem.status, { what: problem.message, next: problem.next }, sessionHeaders);
        return { route: routeLabel(pathname), status: problem.status };
      }
    }

    const apiResponse: ApiResponse | null = await api.handle({
      method,
      pathname,
      search: new URL(req.url ?? "/", "http://relay.invalid").search,
      authorization: req.headers.authorization,
      body,
      address: clientAddress(req, options.trustProxy),
    });
    if (apiResponse !== null) {
      const extra: Record<string, string> = { ...SESSION_HEADERS };
      if (apiResponse.allow !== undefined) extra["Allow"] = apiResponse.allow;
      sendJson(res, head, apiResponse.status, apiResponse.body, extra);
      return { route: apiResponse.route, status: apiResponse.status };
    }

    if (method !== "GET" && method !== "HEAD") {
      sendJson(res, head, 405, { what: "Only GET is answered here.", next: "Use GET." }, { Allow: "GET, HEAD", ...sessionHeaders });
      return { route: routeLabel(pathname), status: 405 };
    }
    const file = pathname.split("/").some((segment) => segment.length > MAX_SEGMENT_LENGTH) ? null : await staticFile(pathname, options.roots);
    if (file === null) {
      sendJson(res, head, 404, { what: "Nothing is served at this address.", next: "Open / for the landing page." }, sessionHeaders);
      return { route: routeLabel(pathname), status: 404 };
    }
    const headers: Record<string, string> = { "Content-Type": file.contentType, ...(file.sessionRoute ? SESSION_HEADERS : { "Cache-Control": "no-cache" }) };
    send(res, head, 200, headers, file.body);
    return { route: routeLabel(pathname), status: 200 };
  };

  server = createServer((req, res) => {
    const started = options.now();
    handle(req, res)
      .then(({ route, status }) => {
        options.log(JSON.stringify({ event: "request", method: req.method, route, status, ms: options.now() - started }));
      })
      .catch((error: unknown) => {
        options.log(JSON.stringify({ event: "error", method: req.method, kind: error instanceof Error ? error.name : "unknown" }));
        if (res.headersSent) {
          res.destroy();
          return;
        }
        sendJson(res, false, 500, { what: "The relay failed to answer this request.", next: "Try again; if it keeps failing, restart the relay." });
      });
  });

  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
  server.headersTimeout = HEADERS_TIMEOUT_MS;

  return { server, store, limiter };
}
