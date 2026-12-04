import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";

const DEFAULT_PORT = 8787;

// Both src/relay/ and dist/relay/ sit two levels below the package root.
const packageRoot = new URL("../../", import.meta.url);

const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

function parsePort(value: string | undefined): number {
  if (value === undefined || value === "") return DEFAULT_PORT;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`PORT is "${value}", which is not a port number. Set PORT to an integer from 0 to 65535.`);
  }
  return port;
}

async function readVersion(): Promise<string> {
  const text = await readFile(new URL("package.json", packageRoot), "utf8");
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed === "object" && parsed !== null && "version" in parsed && typeof parsed.version === "string") {
    return parsed.version;
  }
  throw new Error("package.json has no version string. Add a \"version\" field.");
}

function send(res: ServerResponse, status: number, contentType: string, body: string): void {
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    "Content-Type": contentType,
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function sendJson(res: ServerResponse, status: number, value: unknown): void {
  send(res, status, "application/json; charset=utf-8", JSON.stringify(value));
}

function path(req: IncomingMessage): string {
  return new URL(req.url ?? "/", "http://relay.invalid").pathname;
}

async function handle(req: IncomingMessage, res: ServerResponse, version: string): Promise<void> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    sendJson(res, 405, { what: "The relay only answers GET requests here.", next: "Use GET." });
    return;
  }
  const route = path(req);
  if (route === "/healthz") {
    sendJson(res, 200, { ok: true, version });
    return;
  }
  if (route === "/") {
    send(res, 200, "text/html; charset=utf-8", await readFile(new URL("web/index.html", packageRoot), "utf8"));
    return;
  }
  sendJson(res, 404, { what: "Nothing is served at this address.", next: "Open / for the landing page." });
}

async function main(): Promise<void> {
  const port = parsePort(process.env["PORT"]);
  const version = await readVersion();

  const server = createServer((req, res) => {
    handle(req, res, version).catch(() => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      sendJson(res, 500, { what: "The relay failed to answer this request.", next: "Try again." });
    });
  });

  server.listen(port, () => {
    const address = server.address();
    const listening = typeof address === "object" && address !== null ? address.port : port;
    console.log(JSON.stringify({ event: "listening", port: listening, version }));
  });

  process.once("SIGTERM", () => {
    server.close(() => process.exit(0));
    server.closeAllConnections();
  });
  process.once("SIGINT", () => {
    server.close(() => process.exit(0));
    server.closeAllConnections();
  });
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
