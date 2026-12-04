import { spawn } from "node:child_process";
import { isAbsolute, resolve } from "node:path";
import { LocalRefusal } from "./refusal.ts";

/**
 * Every git call goes through this module. All of them ignore user and system config, and the diff
 * calls also pin each option that repository config could change.
 */

/** Options of the pinned diff command, in this order, after `git <PINNED_DIFF_CONFIG> diff`. */
export const PINNED_DIFF_OPTIONS: readonly string[] = [
  "--no-color",
  "--no-ext-diff",
  "--no-textconv",
  "--no-renames",
  "--full-index",
  "--binary",
  "--unified=3",
  "--src-prefix=a/",
  "--dst-prefix=b/",
  "--diff-algorithm=myers",
  // Git's defaults, stated so that repository config cannot change them.
  "--no-relative",
  "--indent-heuristic",
  "--inter-hunk-context=0",
  "--ignore-submodules=none",
  "--submodule=short",
  "-O/dev/null",
];

/** `-c` settings placed before `diff`. Command-line config beats repository config. */
export const PINNED_DIFF_CONFIG: readonly string[] = [
  "-c",
  "core.quotepath=false",
  "-c",
  "diff.suppressBlankEmpty=false",
];

/** Variables that inject config or change diff output from the environment. */
const STRIPPED_ENV = /^GIT_(CONFIG|CONFIG_PARAMETERS|CONFIG_COUNT|CONFIG_KEY_\d+|CONFIG_VALUE_\d+|EXTERNAL_DIFF|DIFF_OPTS|DIFF_PATH_COUNTER|DIFF_PATH_TOTAL|PAGER)$/;

function gitEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!STRIPPED_ENV.test(key)) env[key] = value;
  }
  return {
    ...env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_SYSTEM: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    LC_ALL: "C",
    ...extra,
  };
}

interface GitOutput {
  code: number;
  stdout: Buffer;
  stderr: string;
}

function runGit(cwd: string, args: readonly string[], options: { input?: Uint8Array; env?: Record<string, string> } = {}): Promise<GitOutput> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn("git", args, {
      cwd,
      env: gitEnv(options.env),
      stdio: ["pipe", "pipe", "pipe"],
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
    child.on("error", (error) => {
      reject(new LocalRefusal(`git could not be started: ${error.message}.`, "Install git and make sure it is on PATH, then try again."));
    });
    child.on("close", (code) => {
      resolvePromise({ code: code ?? 1, stdout: Buffer.concat(out), stderr: Buffer.concat(err).toString("utf8").trim() });
    });
    child.stdin.on("error", () => {
      // git may exit before reading all of stdin; its exit code reports the failure.
    });
    child.stdin.end(options.input ?? null);
  });
}

function failed(what: string, output: GitOutput): LocalRefusal {
  const detail = output.stderr === "" ? "" : ` git said: ${output.stderr.split("\n")[0] ?? ""}`;
  return new LocalRefusal(`${what}.${detail}`, "Fix the problem git reported, then run the command again.");
}

async function gitText(cwd: string, args: readonly string[], what: string): Promise<string> {
  const output = await runGit(cwd, args);
  if (output.code !== 0) throw failed(what, output);
  return output.stdout.toString("utf8").trim();
}

/** The top-level directory of the clone that contains `cwd`. */
export async function topLevel(cwd: string): Promise<string> {
  const output = await runGit(cwd, ["rev-parse", "--show-toplevel"]);
  if (output.code !== 0) {
    throw new LocalRefusal(
      `${cwd} is not inside a git clone.`,
      "Run seance from inside the clone you want to share or review.",
    );
  }
  return output.stdout.toString("utf8").trim();
}

/** Resolve a ref to a full commit id, or null if it names no commit. */
export async function resolveCommit(cwd: string, ref: string): Promise<string | null> {
  if (ref === "" || ref.startsWith("-")) return null;
  const output = await runGit(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  if (output.code !== 0) return null;
  return output.stdout.toString("utf8").trim();
}

/** `git merge-base HEAD main`, or null when there is none. */
export async function mergeBaseWithMain(cwd: string): Promise<string | null> {
  const output = await runGit(cwd, ["merge-base", "HEAD", "main"]);
  if (output.code !== 0) return null;
  return output.stdout.toString("utf8").trim();
}

/** True if the commit is present in this clone. */
export async function commitExists(cwd: string, base: string): Promise<boolean> {
  const output = await runGit(cwd, ["cat-file", "-e", `${base}^{commit}`]);
  return output.code === 0;
}

/** The exact bytes of the pinned diff command for `<base>..HEAD`. */
export async function pinnedDiff(cwd: string, base: string): Promise<Uint8Array> {
  const output = await runGit(cwd, [...PINNED_DIFF_CONFIG, "diff", ...PINNED_DIFF_OPTIONS, `${base}..HEAD`]);
  if (output.code !== 0) throw failed(`git diff ${base}..HEAD failed`, output);
  return new Uint8Array(output.stdout.buffer, output.stdout.byteOffset, output.stdout.byteLength);
}

export interface FileCount {
  path: string;
  added: number;
  removed: number;
  binary: boolean;
}

/** Per-file added and removed line counts for `<base>..HEAD`. A binary file has `binary: true`. */
export async function numstat(cwd: string, base: string): Promise<FileCount[]> {
  const output = await runGit(cwd, [
    "-c",
    "core.quotepath=false",
    "diff",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
    "--no-renames",
    "--no-relative",
    "--ignore-submodules=none",
    "--numstat",
    "-z",
    `${base}..HEAD`,
  ]);
  if (output.code !== 0) throw failed(`git diff --numstat ${base}..HEAD failed`, output);
  const files: FileCount[] = [];
  for (const entry of output.stdout.toString("utf8").split("\0")) {
    if (entry === "") continue;
    const match = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(entry);
    if (match === null) continue;
    const [, added = "", removed = "", path = ""] = match;
    const binary = added === "-" || removed === "-";
    files.push({ path, added: binary ? 0 : Number(added), removed: binary ? 0 : Number(removed), binary });
  }
  return files;
}

/** Tracked files with uncommitted changes (staged or not). Untracked files are not listed. */
export async function dirtyFiles(cwd: string): Promise<string[]> {
  const output = await runGit(cwd, ["status", "--porcelain=v1", "--untracked-files=no", "--no-renames", "-z"]);
  if (output.code !== 0) throw failed("git status failed", output);
  return output.stdout
    .toString("utf8")
    .split("\0")
    .filter((entry) => entry.length > 3)
    .map((entry) => entry.slice(3));
}

/** True if git ignores `path` (relative to the clone's top level). */
export async function isIgnored(cwd: string, path: string): Promise<boolean> {
  const output = await runGit(cwd, ["check-ignore", "-q", "--no-index", path]);
  if (output.code === 0) return true;
  if (output.code === 1) return false;
  throw failed(`git check-ignore ${path} failed`, output);
}

/** `git checkout -B <branch> <base>`. */
export async function checkoutBranch(cwd: string, branch: string, base: string): Promise<void> {
  await gitText(cwd, ["checkout", "-q", "-B", branch, base], `git checkout -B ${branch} ${base} failed`);
}

/** Apply diff bytes from stdin to the working tree and the index. Nothing is written to disk first. */
export async function applyDiff(cwd: string, diff: Uint8Array): Promise<void> {
  const output = await runGit(cwd, ["apply", "--index", "--whitespace=nowarn", "--binary", "-"], { input: diff });
  if (output.code !== 0) throw failed("git apply could not apply the downloaded diff at its base", output);
}

/** Commit the index with a fixed identity, so the reviewer's clone holds the version as a commit. */
export async function commitApplied(cwd: string, message: string): Promise<void> {
  const identity = {
    GIT_AUTHOR_NAME: "seance",
    GIT_AUTHOR_EMAIL: "seance@localhost",
    GIT_COMMITTER_NAME: "seance",
    GIT_COMMITTER_EMAIL: "seance@localhost",
  };
  const output = await runGit(cwd, ["-c", "commit.gpgsign=false", "commit", "-q", "-m", message], { env: identity });
  if (output.code !== 0) throw failed("git commit of the applied version failed", output);
}

/** The absolute path of the hooks directory git uses for this clone. */
export async function hooksDir(cwd: string): Promise<string> {
  const path = await gitText(cwd, ["rev-parse", "--git-path", "hooks"], "git rev-parse --git-path hooks failed");
  return isAbsolute(path) ? path : resolve(cwd, path);
}
