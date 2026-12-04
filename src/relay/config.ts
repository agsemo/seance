// The only relay module that reads process.env.

/** The fixed id at which the Recorded_Session is served. Generated ids are 22 characters, so they never collide with it. */
export const RECORDED_SESSION_ID = "recorded";

const DEFAULT_PORT = 8787;
const DEFAULT_TTL_HOURS = 72;

export interface RelayConfig {
  /** Port to listen on. 0 picks a free port. */
  port: number;
  /** Base URL used to build receipt links, without a trailing slash. null means http://localhost:<port>. */
  publicUrl: string | null;
  /** Hours after the last accepted write before a session is deleted. */
  sessionTtlHours: number;
  /** When true, the client address for rate limiting is the last X-Forwarded-For entry (set it behind one proxy, for example on Render). */
  trustProxy: boolean;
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

function parsePublicUrl(value: string | undefined): string | null {
  if (value === undefined || value === "") return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigError(`SEANCE_PUBLIC_URL is "${value}", which is not a URL. Set it to the relay's address, for example https://seance.example.org.`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new ConfigError(`SEANCE_PUBLIC_URL uses ${url.protocol}, which is not http or https. Set it to an http:// or https:// address.`);
  }
  if (url.search !== "" || url.hash !== "") {
    throw new ConfigError("SEANCE_PUBLIC_URL has a query or fragment. Set it to the relay's base address only.");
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

function parseFlag(name: string, value: string | undefined): boolean {
  if (value === undefined || value === "" || value === "0" || value === "false") return false;
  if (value === "1" || value === "true") return true;
  throw new ConfigError(`${name} is "${value}". Set it to 1 or 0.`);
}

export function readConfig(env: Record<string, string | undefined> = process.env): RelayConfig {
  return {
    port: parsePort(env["PORT"]),
    publicUrl: parsePublicUrl(env["SEANCE_PUBLIC_URL"]),
    sessionTtlHours: parseTtl(env["SEANCE_SESSION_TTL_HOURS"]),
    trustProxy: parseFlag("SEANCE_TRUST_PROXY", env["SEANCE_TRUST_PROXY"]),
  };
}
