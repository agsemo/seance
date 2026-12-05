// The only relay module that reads process.env.

/** The fixed id at which the Recorded_Session is served. Generated ids are 22 characters, so they never collide with it. */
export const RECORDED_SESSION_ID = "recorded";

const DEFAULT_PORT = 8787;
const DEFAULT_TTL_HOURS = 72;
/** 64 MiB of stored diffs across all sessions. */
export const DEFAULT_MAX_STORED_BYTES = 67_108_864;

export interface RelayConfig {
  databasePath?: string;
  /** Port to listen on. 0 picks a free port. */
  port: number;
  /** Base URL used to build receipt links, without a trailing slash: SEANCE_PUBLIC_URL, then RENDER_EXTERNAL_URL. null means http://localhost:<port>. */
  publicUrl: string | null;
  /** Hours after the last accepted write before a session is deleted. */
  sessionTtlHours: number;
  /** When true, the client address for rate limiting is the last X-Forwarded-For entry (set it behind one proxy, for example on Render). */
  trustProxy: boolean;
  /** Store-wide budget for stored diff bytes. Opening a session or adding a version past it is refused. */
  maxStoredBytes: number;
}

export class ConfigError extends Error {}

function parsePort(value: string | undefined): number {
  if (value === undefined || value === "") return DEFAULT_PORT;
  const port = Number(value);
  if (!/^\d+$/.test(value) || port > 65535) {
    throw new ConfigError(`PORT is "${value}", which is not a port number. Set PORT to an integer from 0 to 65535.`);
  }
  return port;
}

function parsePublicUrl(name: string, value: string | undefined): string | null {
  if (value === undefined || value === "") return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigError(`${name} is "${value}", which is not a URL. Set SEANCE_PUBLIC_URL to the relay's address, for example https://seance.example.org.`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new ConfigError(`${name} uses ${url.protocol}, which is not http or https. Set SEANCE_PUBLIC_URL to an http:// or https:// address.`);
  }
  if (url.search !== "" || url.hash !== "") {
    throw new ConfigError(`${name} has a query or fragment. Set SEANCE_PUBLIC_URL to the relay's base address only.`);
  }
  return url.href.replace(/\/+$/, "");
}

function parseTtl(value: string | undefined): number {
  if (value === undefined || value === "") return DEFAULT_TTL_HOURS;
  const hours = Number(value);
  if (!Number.isFinite(hours) || hours <= 0) {
    throw new ConfigError(`SEANCE_SESSION_TTL_HOURS is "${value}", which is not a positive number of hours. Set it to a number such as 72.`);
  }
  return hours;
}

function parseMaxStoredBytes(value: string | undefined): number {
  if (value === undefined || value === "") return DEFAULT_MAX_STORED_BYTES;
  const bytes = Number(value);
  if (!/^\d+$/.test(value) || bytes <= 0 || !Number.isSafeInteger(bytes)) {
    throw new ConfigError(`SEANCE_MAX_STORED_BYTES is "${value}", which is not a positive whole number of bytes. Set it to a number such as 67108864 (64 MiB).`);
  }
  return bytes;
}

function parseFlag(name: string, value: string | undefined): boolean {
  if (value === undefined || value === "" || value === "0" || value === "false") return false;
  if (value === "1" || value === "true") return true;
  throw new ConfigError(`${name} is "${value}". Set it to 1 or 0.`);
}

export function readConfig(env: Record<string, string | undefined> = process.env): RelayConfig {
  return {
    ...(env["SEANCE_DATABASE_PATH"] ? { databasePath: env["SEANCE_DATABASE_PATH"] } : {}),
    port: parsePort(env["PORT"]),
    // The hosting platform sets RENDER_EXTERNAL_URL to the service's public address; an explicit setting wins.
    publicUrl: parsePublicUrl("SEANCE_PUBLIC_URL", env["SEANCE_PUBLIC_URL"]) ?? parsePublicUrl("RENDER_EXTERNAL_URL", env["RENDER_EXTERNAL_URL"]),
    sessionTtlHours: parseTtl(env["SEANCE_SESSION_TTL_HOURS"]),
    trustProxy: parseFlag("SEANCE_TRUST_PROXY", env["SEANCE_TRUST_PROXY"]),
    maxStoredBytes: parseMaxStoredBytes(env["SEANCE_MAX_STORED_BYTES"]),
  };
}
