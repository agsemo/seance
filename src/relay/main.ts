// Relay entry: read config, load the recorded session, start the server and the expiry sweep, stop on SIGTERM.
import { readFile } from "node:fs/promises";
import { SqliteSessionPersistence } from "./persistence.ts";
import { readConfig } from "./config.ts";
import { loadRecordedSession } from "./recorded.ts";
import { createRelay } from "./server.ts";
import { DATA_ROOT, PACKAGE_ROOT, RECORDED_SESSION_FILE, WEB_ROOT } from "./static.ts";

const SWEEP_INTERVAL_MS = 60_000;

async function readPackageVersion(): Promise<string> {
  const parsed: unknown = JSON.parse(await readFile(new URL("package.json", PACKAGE_ROOT), "utf8"));
  if (typeof parsed === "object" && parsed !== null && "version" in parsed && typeof parsed.version === "string") {
    return parsed.version;
  }
  throw new Error("package.json has no version string. Add a \"version\" field.");
}

function log(line: string): void {
  process.stdout.write(`${line}\n`);
}

async function main(): Promise<void> {
  const config = readConfig();
  const packageVersion = await readPackageVersion();
  const recorded = await loadRecordedSession(new URL(RECORDED_SESSION_FILE, DATA_ROOT));

  const persistence = config.databasePath ? new SqliteSessionPersistence(config.databasePath) : undefined;
  const relay = createRelay({
    ...(persistence ? { persistence } : {}),
    now: Date.now,
    sessionTtlHours: config.sessionTtlHours,
    publicUrl: config.publicUrl,
    trustProxy: config.trustProxy,
    packageVersion,
    recorded,
    maxStoredBytes: config.maxStoredBytes,
    roots: { web: WEB_ROOT, data: DATA_ROOT },
    log,
  });

  const sweep = setInterval(() => {
    const deleted = relay.store.sweep();
    relay.limiter.sweep();
    if (deleted > 0) log(JSON.stringify({ event: "sweep", deleted }));
  }, SWEEP_INTERVAL_MS);
  sweep.unref();

  relay.server.listen(config.port, () => {
    const address = relay.server.address();
    const port = typeof address === "object" && address !== null ? address.port : config.port;
    log(JSON.stringify({ event: "listening", port, version: packageVersion, recordedSession: recorded !== null }));
  });

  const stop = (): void => {
    clearInterval(sweep);
    relay.server.close(() => { persistence?.close(); process.exit(0); });
    relay.server.closeAllConnections();
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}

main().catch((error: unknown) => {
  process.stderr.write(`${JSON.stringify({ event: "start_failed", what: error instanceof Error ? error.message : String(error) })}\n`);
  process.exit(1);
});
