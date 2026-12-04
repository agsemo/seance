import { spawn } from "node:child_process";
import { constants } from "node:os";

/** R3.23: the reviewer's command may run for 120 seconds. */
const RUN_TIMEOUT_MS = 120_000;
/** R3.23: the run record keeps the last 4000 characters of output. */
export const OUTPUT_TAIL_CHARS = 4_000;
/** Exit code recorded for a command stopped at the time limit (the same as timeout(1)). */
export const TIMEOUT_EXIT_CODE = 124;

/** Bytes of output kept while the command runs; enough for 4000 characters of any UTF-8 text. */
const KEPT_BYTES = OUTPUT_TAIL_CHARS * 4;
const KILL_GRACE_MS = 2_000;

export interface RunOutcome {
  exitCode: number;
  pass: boolean;
  durationMs: number;
  outputTail: string;
  timedOut: boolean;
}

function tail(text: string, limit: number): string {
  if (text.length <= limit) return text;
  let cut = text.slice(text.length - limit);
  const first = cut.charCodeAt(0);
  if (first >= 0xdc00 && first <= 0xdfff) cut = cut.slice(1);
  return cut;
}

function signalExitCode(signal: NodeJS.Signals | null): number {
  if (signal === null) return 1;
  return 128 + (constants.signals[signal] ?? 0);
}

/**
 * Run the reviewer's command with `/bin/sh -c` in `cwd`. Standard output and standard error are
 * captured together; nothing reaches this process's own output.
 */
export function runCheck(command: string, cwd: string, timeoutMs: number = RUN_TIMEOUT_MS): Promise<RunOutcome> {
  return new Promise((resolvePromise) => {
    const started = performance.now();
    let kept = Buffer.alloc(0);
    let timedOut = false;
    let settled = false;

    const child = spawn("/bin/sh", ["-c", command], { cwd, detached: true, stdio: ["ignore", "pipe", "pipe"] });

    const keep = (chunk: Buffer): void => {
      kept = Buffer.concat([kept, chunk]);
      if (kept.length > KEPT_BYTES) kept = kept.subarray(kept.length - KEPT_BYTES);
    };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);

    const killGroup = (signal: NodeJS.Signals): void => {
      if (child.pid === undefined) return;
      try {
        process.kill(-child.pid, signal);
      } catch {
        // The group has already gone.
      }
    };

    let killTimer: NodeJS.Timeout | undefined;
    const limitTimer = setTimeout(() => {
      timedOut = true;
      killGroup("SIGTERM");
      killTimer = setTimeout(() => killGroup("SIGKILL"), KILL_GRACE_MS);
    }, timeoutMs);

    const finish = (exitCode: number): void => {
      if (settled) return;
      settled = true;
      clearTimeout(limitTimer);
      if (killTimer !== undefined) clearTimeout(killTimer);
      const durationMs = Math.round(performance.now() - started);
      let output = kept.toString("utf8");
      if (timedOut) {
        const note = `\n[seance] Stopped after ${timeoutMs / 1000} seconds; recorded as a fail.`;
        output = tail(output, OUTPUT_TAIL_CHARS - note.length) + note;
      }
      const recorded = timedOut ? TIMEOUT_EXIT_CODE : exitCode;
      resolvePromise({ exitCode: recorded, pass: recorded === 0, durationMs, outputTail: tail(output, OUTPUT_TAIL_CHARS), timedOut });
    };

    child.on("error", (error) => {
      keep(Buffer.from(`[seance] The command could not be started: ${error.message}\n`));
      finish(127);
    });
    child.on("exit", (code, signal) => {
      // Background processes may keep the pipes open; read what is there, then stop waiting.
      const exitCode = code ?? signalExitCode(signal);
      setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        finish(exitCode);
      }, 1_000).unref();
      child.on("close", () => finish(exitCode));
    });
  });
}
