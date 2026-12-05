// JSON routes under /api. Validates bodies with schemas.ts, resolves tokens to roles, and calls the store.
import { Buffer } from "node:buffer";
import type { z } from "zod";
import { changeHash, shortHash } from "../../web/hash.js";
import { deriveStatus, latestVersion } from "../core/status.ts";
import type { Action, Role, Session } from "../core/types.ts";
import { toPublicView } from "../core/view.ts";
import { formatPairingCode, newToken } from "./ids.ts";
import type { PairingRateLimiter } from "./rate-limit.ts";
import {
  chatBody,
  addVersionBody,
  approvalBody,
  checkBody,
  createSessionBody,
  describeProblem,
  joinBody,
  runBody,
} from "./schemas.ts";
import { RECORDED_READ_ONLY, UNKNOWN_SESSION } from "./store.ts";
import type { Problem, SessionStore } from "./store.ts";

export interface ApiRequest {
  method: string;
  pathname: string;
  search?: string;
  /** The raw Authorization header, if any. Tokens are read from nowhere else. */
  authorization: string | undefined;
  /** The parsed JSON body of a POST, or undefined. */
  body: unknown;
  /** The client address used for the pairing rate limit. */
  address: string;
}

export interface ApiResponse {
  status: number;
  body: unknown;
  /** The route pattern, for logs. Never holds an id. */
  route: string;
  /** Methods allowed here, set on 405 answers. */
  allow?: string;
}

export interface ApiOptions {
  store: SessionStore;
  limiter: PairingRateLimiter;
  /** The package version, shown in every session view. */
  packageVersion: string;
  /** The base URL for receipt links, without a trailing slash. */
  publicBase: () => string;
}

const HASH_MISMATCH: Problem = {
  status: 409,
  what: "Change hash does not match the diff.",
  next: "Run seance preview again and share the new hash.",
};

const NO_RECORDING: Problem = {
  status: 404,
  what: "No recorded session is loaded on this relay.",
  next: "Add data/recorded-session.json and restart the relay to show one.",
};

const TOO_MANY_ATTEMPTS: Problem = {
  status: 429,
  what: "Too many attempts.",
  next: "Wait a minute and try again.",
};

const ID = "[A-Za-z0-9_-]{1,64}";
const SESSION_ROUTE = new RegExp(`^/api/sessions/(${ID})$`);
const SESSION_ACTION_ROUTE = new RegExp(`^/api/sessions/(${ID})/(join|versions|runs|approvals|checks)$`);
const BEARER = /^Bearer ([A-Za-z0-9_-]{1,128})$/;

type Parsed<T> = { ok: true; value: T } | { ok: false; problem: Problem };

function parse<S extends z.ZodType>(schema: S, body: unknown): Parsed<z.infer<S>> {
  const result = schema.safeParse(body);
  if (result.success) return { ok: true, value: result.data };
  return { ok: false, problem: describeProblem(result.error) };
}

function answer(route: string, status: number, body: unknown): ApiResponse {
  return { route, status, body };
}

function refuse(route: string, problem: Problem): ApiResponse {
  return { route, status: problem.status, body: { what: problem.what, next: problem.next } };
}

function bearer(header: string | undefined): string | null {
  if (header === undefined) return null;
  return BEARER.exec(header)?.[1] ?? null;
}

async function hashMatches(base: string, diff: string, hash: string): Promise<boolean> {
  return (await changeHash(base, new Uint8Array(Buffer.from(diff, "utf8")))) === hash;
}

const EXPECTED_ROLE: Record<"versions" | "runs" | "approvals" | "checks", Role> = {
  versions: "author",
  checks: "author",
  runs: "reviewer",
  approvals: "reviewer",
};

export class RelayApi {
  readonly #store: SessionStore;
  readonly #limiter: PairingRateLimiter;
  readonly #packageVersion: string;
  readonly #publicBase: () => string;

  constructor(options: ApiOptions) {
    this.#store = options.store;
    this.#limiter = options.limiter;
    this.#packageVersion = options.packageVersion;
    this.#publicBase = options.publicBase;
  }

  /** Answers an /api request, or returns null when the path is not an API route. */
  async handle(req: ApiRequest): Promise<ApiResponse | null> {
    const { method, pathname } = req;

    if (pathname === "/api/recorded") {
      const route = "/api/recorded";
      if (method !== "GET" && method !== "HEAD") return this.#notAllowed(route, "GET, HEAD");
      const view = this.#store.recordedView();
      return view === null ? refuse(route, NO_RECORDING) : answer(route, 200, view);
    }

    if (pathname === "/api/sessions") {
      const route = "/api/sessions";
      if (method !== "POST") return this.#notAllowed(route, "POST");
      return this.#create(route, req.body);
    }

    const read = SESSION_ROUTE.exec(pathname);
    if (read !== null) {
      const route = "/api/sessions/:id";
      if (method !== "GET" && method !== "HEAD") return this.#notAllowed(route, "GET, HEAD");
      return this.#read(route, read[1] ?? "");
    }

    const chat = /^\/api\/sessions\/([A-Za-z0-9_-]{1,64})\/messages$/.exec(pathname);
    if (chat) {
      const route = "/api/sessions/:id/messages";
      if (method !== "GET" && method !== "POST") return this.#notAllowed(route, "GET, POST");
      const id = chat[1]!;
      if (this.#store.isRecorded(id)) return refuse(route, RECORDED_READ_ONLY);
      const session = this.#store.find(id);
      const role = session && this.#store.roleOf(session, bearer(req.authorization));
      if (!session || !role) return refuse(route, UNKNOWN_SESSION);
      if (method === "GET") {
        const params = new URLSearchParams(req.search);
        const after = params.get("after") ?? "0";
        if (!/^(0|[1-9][0-9]*)$/.test(after) || !Number.isSafeInteger(Number(after)) || [...params.keys()].some(key => key !== "after") || params.getAll("after").length > 1) return refuse(route, { status: 400, what: "Invalid message cursor", next: "Use after=0 or the last received message ID" });
        const messages = (session.messages ?? []).filter(message => message.id > Number(after)).slice(0, 100);
        return answer(route, 200, { messages, nextCursor: messages.at(-1)?.id ?? Number(after) });
      }
      const parsed = parse(chatBody, req.body);
      if (!parsed.ok) return refuse(route, parsed.problem);
      const result = this.#store.postMessage(id, role, parsed.value.clientId, parsed.value.text);
      if (!result.ok) return refuse(route, result.problem);
      return answer(route, 200, { message: result.session.messages!.find(message => message.role === role && message.clientId === parsed.value.clientId) });
    }

    const write = SESSION_ACTION_ROUTE.exec(pathname);
    if (write !== null) {
      const id = write[1] ?? "";
      const kind = write[2] as "join" | "versions" | "runs" | "approvals" | "checks";
      const route = `/api/sessions/:id/${kind}`;
      if (method !== "POST") return this.#notAllowed(route, "POST");
      if (kind === "join") return this.#join(route, id, req);
      return this.#write(route, id, kind, req);
    }

    if (pathname === "/api" || pathname.startsWith("/api/")) {
      return refuse("/api/*", { status: 404, what: "No API route at this address.", next: "Check the relay address and the seance version." });
    }
    return null;
  }

  #notAllowed(route: string, allow: string): ApiResponse {
    return {
      route,
      status: 405,
      body: { what: "This route does not answer that method.", next: `Use ${allow}.` },
      allow,
    };
  }

  #read(route: string, id: string): ApiResponse {
    if (this.#store.isRecorded(id)) return answer(route, 200, this.#store.recordedView());
    const session = this.#store.find(id);
    if (session === undefined) return refuse(route, UNKNOWN_SESSION);
    return answer(route, 200, toPublicView(session, this.#packageVersion));
  }

  async #create(route: string, body: unknown): Promise<ApiResponse> {
    const parsed = parse(createSessionBody, body);
    if (!parsed.ok) return refuse(route, parsed.problem);
    const { base, diff, requirement, hash, agent } = parsed.value;
    if (!(await hashMatches(base, diff, hash))) return refuse(route, HASH_MISMATCH);
    const result = this.#store.create({ base, diff, requirement, hash, agent });
    if (!result.ok) return refuse(route, result.problem);
    const session = result.session;
    return answer(route, 201, {
      sessionId: session.id,
      receiptUrl: `${this.#publicBase()}/s/${session.id}`,
      pairingCode: formatPairingCode(session.pairingCode),
      authorToken: session.authorToken,
    });
  }

  #join(route: string, id: string, req: ApiRequest): ApiResponse {
    if (this.#limiter.isBlocked(req.address)) return refuse(route, TOO_MANY_ATTEMPTS);
    const parsed = parse(joinBody, req.body);
    if (!parsed.ok) return refuse(route, parsed.problem);
    if (this.#store.isRecorded(id)) return refuse(route, RECORDED_READ_ONLY);

    const session = this.#store.find(id);
    if (session === undefined || !this.#store.pairingMatches(session, parsed.value.pairingCode)) {
      this.#limiter.recordFailure(req.address);
      return refuse(route, UNKNOWN_SESSION);
    }

    const reviewerToken = newToken();
    const result = this.#store.apply(id, {
      type: "redeem_pairing",
      role: "reviewer",
      pairingCode: parsed.value.pairingCode,
      reviewerAgent: parsed.value.agent,
      reviewerToken,
    });
    if (!result.ok) {
      this.#limiter.recordFailure(req.address);
      return refuse(route, result.problem);
    }
    const latest = latestVersion(result.session);
    if (latest === undefined) return refuse(route, UNKNOWN_SESSION);
    return answer(route, 200, {
      reviewerToken,
      version: { number: latest.number, base: latest.base, diff: latest.diff, hash: latest.hash },
    });
  }

  async #write(
    route: string,
    id: string,
    kind: "versions" | "runs" | "approvals" | "checks",
    req: ApiRequest,
  ): Promise<ApiResponse> {
    if (this.#store.isRecorded(id)) return refuse(route, RECORDED_READ_ONLY);
    const session = this.#store.find(id);
    if (session === undefined) return refuse(route, UNKNOWN_SESSION);
    const role = this.#store.roleOf(session, bearer(req.authorization));
    if (role === null) return refuse(route, UNKNOWN_SESSION);

    const action = this.#action(kind, role, req.body);
    if (!action.ok) return refuse(route, action.problem);

    // A token of the wrong role goes to the reducer, which refuses it and leaves a timeline row.
    if (role === EXPECTED_ROLE[kind] && action.value.type === "add_version") {
      const { base, diff, hash } = action.value;
      if (!(await hashMatches(base, diff, hash))) return refuse(route, HASH_MISMATCH);
    }

    const result = this.#store.apply(id, action.value);
    if (!result.ok) return refuse(route, result.problem);
    return answer(route, kind === "checks" ? 200 : 201, this.#written(kind, action.value, result.session));
  }

  #action(kind: "versions" | "runs" | "approvals" | "checks", role: Role, body: unknown): Parsed<Action> {
    switch (kind) {
      case "versions": {
        const parsed = parse(addVersionBody, body);
        return parsed.ok ? { ok: true, value: { type: "add_version", role, ...parsed.value } } : parsed;
      }
      case "runs": {
        const parsed = parse(runBody, body);
        return parsed.ok ? { ok: true, value: { type: "post_run", role, ...parsed.value } } : parsed;
      }
      case "approvals": {
        const parsed = parse(approvalBody, body);
        return parsed.ok
          ? { ok: true, value: { type: "post_approval", role, hash: parsed.value.hash, note: parsed.value.note ?? null } }
          : parsed;
      }
      case "checks": {
        const parsed = parse(checkBody, body);
        return parsed.ok ? { ok: true, value: { type: "post_gate_check", role, hash: parsed.value.hash } } : parsed;
      }
    }
  }

  #written(kind: "versions" | "runs" | "approvals" | "checks", action: Action, session: Session): unknown {
    const status = deriveStatus(session);
    if (kind === "versions") {
      const version = latestVersion(session);
      return {
        version: version === undefined ? null : { number: version.number, shortHash: shortHash(version.hash), hash: version.hash },
        status,
      };
    }
    if (kind === "checks") {
      const check = session.gateChecks.at(-1);
      const approval = session.approvals.at(-1);
      return {
        covered: check?.covered ?? false,
        status,
        coveredShortHash: approval === undefined ? null : shortHash(approval.hash),
        pushingShortHash: action.type === "redeem_pairing" ? null : shortHash(action.hash),
      };
    }
    return { status };
  }
}
