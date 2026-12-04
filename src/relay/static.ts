// Static files from the package's web/ and data/ directories. Never from dist/.
import { readFile } from "node:fs/promises";

// Both src/relay/ and dist/relay/ sit two levels below the package root.
export const PACKAGE_ROOT = new URL("../../", import.meta.url);
export const WEB_ROOT = new URL("web/", PACKAGE_ROOT);
export const DATA_ROOT = new URL("data/", PACKAGE_ROOT);
export const RECORDED_SESSION_FILE = "recorded-session.json";

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

// No leading dot, no "..", no percent escapes, no backslashes.
const SAFE_SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
const SESSION_PAGE = /^\/s\/([A-Za-z0-9_-]{1,64})$/;

export interface StaticRoots {
  web: URL;
  data: URL;
}

export interface StaticFile {
  contentType: string;
  body: Buffer;
  /** True for pages that show one session: they get no-store and noindex. */
  sessionRoute: boolean;
}

function contentTypeOf(name: string): string | undefined {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? undefined : CONTENT_TYPES[name.slice(dot).toLowerCase()];
}

async function load(root: URL, relative: string, sessionRoute: boolean): Promise<StaticFile | null> {
  const segments = relative.split("/");
  if (!segments.every((segment) => SAFE_SEGMENT.test(segment) && !segment.includes(".."))) return null;
  const name = segments.at(-1) ?? "";
  const contentType = contentTypeOf(name);
  if (contentType === undefined) return null;
  try {
    const body = await readFile(new URL(segments.join("/"), root));
    return { contentType, body, sessionRoute };
  } catch (error) {
    if (error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "EISDIR" || error.code === "ENOTDIR")) {
      return null;
    }
    throw error;
  }
}

/** Resolves a GET path to a file, or null when nothing is served there. */
export async function staticFile(pathname: string, roots: StaticRoots): Promise<StaticFile | null> {
  if (pathname === "/") return load(roots.web, "index.html", false);
  if (SESSION_PAGE.test(pathname)) return load(roots.web, "session.html", true);
  if (pathname === `/${RECORDED_SESSION_FILE}`) return load(roots.data, RECORDED_SESSION_FILE, true);
  const relative = pathname.slice(1);
  const segments = relative.split("/");
  const top = segments[0];
  // Top-level files (for example /hash.js), and anything below /js/ or /css/.
  if (segments.length === 1 || top === "js" || top === "css") return load(roots.web, relative, false);
  return null;
}
