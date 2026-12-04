import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** Environment for the tests' own git calls: no user or system config. */
export const TEST_GIT_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@localhost",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@localhost",
};

export interface TempRepo {
  dir: string;
  git(...args: string[]): string;
  write(path: string, content: string | Uint8Array): void;
  commitAll(message: string): string;
}

function wrap(dir: string): TempRepo {
  const git = (...args: string[]): string => execFileSync("git", args, { cwd: dir, env: TEST_GIT_ENV, encoding: "utf8" }).trim();
  return {
    dir,
    git,
    write(path, content) {
      const full = join(dir, path);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content);
    },
    commitAll(message) {
      git("add", "-A");
      git("commit", "-q", "-m", message);
      return git("rev-parse", "HEAD");
    },
  };
}

/** A temporary directory removed when `cleanup` runs. */
export function tempDir(prefix: string): { dir: string; cleanup(): void } {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** A new repository on branch main, with `.seance/` ignored and one first commit. */
export function makeRepo(parent: string, name = "repo"): TempRepo {
  const dir = join(parent, name);
  mkdirSync(dir, { recursive: true });
  const repo = wrap(dir);
  repo.git("init", "-q", "-b", "main");
  repo.write(".gitignore", ".seance/\n");
  repo.write("README.md", "start\n");
  repo.commitAll("first");
  return repo;
}

/** A clone of `source` in `parent/name`. */
export function cloneRepo(source: TempRepo, parent: string, name: string): TempRepo {
  const dir = join(parent, name);
  execFileSync("git", ["clone", "-q", source.dir, dir], { env: TEST_GIT_ENV });
  return wrap(dir);
}
