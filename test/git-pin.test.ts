import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { changeHash } from "../web/hash.js";
import { preview } from "../src/local/actions.ts";
import type { ActionContext } from "../src/local/actions.ts";
import { PINNED_DIFF_CONFIG, PINNED_DIFF_OPTIONS, pinnedDiff } from "../src/local/git.ts";
import { TEST_GIT_ENV, makeRepo, tempDir } from "./helpers/git-repo.ts";
import type { TempRepo } from "./helpers/git-repo.ts";

const scratch = tempDir("seance-git-pin-");
after(() => scratch.cleanup());

/** A change that each hostile setting below would alter in plain `git diff`. */
function seedChange(repo: TempRepo): string {
  repo.write("a.txt", "one\n\ntwo\nthree\n");
  repo.write("ü-file.txt", "old\n");
  repo.write("z.txt", "zed\n");
  repo.write("dir/inner.txt", "inner\n");
  const base = repo.commitAll("base");
  repo.write("a.txt", "one\n\nTWO\nthree\nfour\n");
  repo.write("ü-file.txt", "new\n");
  repo.write("z.txt", "zed zed\n");
  repo.write("dir/inner.txt", "inner changed\n");
  repo.commitAll("change");
  return base;
}

const HOSTILE: ReadonlyArray<[string, string]> = [
  ["diff.noprefix", "true"],
  ["diff.mnemonicPrefix", "true"],
  ["diff.algorithm", "histogram"],
  ["diff.orderFile", "order.txt"],
  ["diff.external", "/bin/echo"],
  ["diff.upper.textconv", "tr a-z A-Z"],
  ["color.ui", "always"],
  ["color.diff", "always"],
  ["core.quotepath", "true"],
  ["core.autocrlf", "true"],
  ["diff.suppressBlankEmpty", "true"],
  ["diff.relative", "true"],
  ["diff.indentHeuristic", "false"],
  ["diff.interHunkContext", "10"],
  ["diff.context", "8"],
];

function plainDiff(repo: TempRepo, base: string, env: NodeJS.ProcessEnv): Buffer {
  return execFileSync("git", ["diff", `${base}..HEAD`], { cwd: repo.dir, env });
}

describe("pinned diff command", () => {
  let repo: TempRepo;
  let base: string;
  let clean: Uint8Array;

  before(async () => {
    repo = makeRepo(scratch.dir, "pin");
    base = seedChange(repo);
    clean = await pinnedDiff(repo.dir, base);
  });

  test("keeps every option of the design's command line", () => {
    for (const option of ["--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--full-index", "--binary", "--unified=3", "--src-prefix=a/", "--dst-prefix=b/", "--diff-algorithm=myers"]) {
      assert.ok(PINNED_DIFF_OPTIONS.includes(option), option);
    }
    assert.deepEqual(PINNED_DIFF_CONFIG.slice(0, 2), ["-c", "core.quotepath=false"]);
  });

  test("gives the same bytes as the design's command in a clean repository", () => {
    const design = execFileSync(
      "git",
      ["-c", "core.quotepath=false", "diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--full-index", "--binary", "--unified=3", "--src-prefix=a/", "--dst-prefix=b/", "--diff-algorithm=myers", `${base}..HEAD`],
      { cwd: repo.dir, env: TEST_GIT_ENV },
    );
    assert.deepEqual(Buffer.from(clean), design);
  });

  test("gives identical bytes on repeated runs", async () => {
    for (let i = 0; i < 5; i += 1) {
      assert.deepEqual(await pinnedDiff(repo.dir, base), clean);
    }
  });

  test("gives identical bytes under each hostile repository setting on its own", async () => {
    const single = makeRepo(scratch.dir, "single");
    const singleBase = seedChange(single);
    const expected = await pinnedDiff(single.dir, singleBase);
    single.write(".git/order.txt", "z.txt\n");
    single.write(".git/info/attributes", "*.txt diff=upper\n");
    for (const [key, value] of HOSTILE) {
      single.git("config", key, key === "diff.orderFile" ? join(single.dir, ".git/order.txt") : value);
      assert.deepEqual(await pinnedDiff(single.dir, singleBase), expected, `${key}=${value}`);
      single.git("config", "--unset", key);
    }
  });

  test("gives identical bytes under hostile repository config", async () => {
    const hostile = makeRepo(scratch.dir, "hostile");
    const hostileBase = seedChange(hostile);
    const before = await pinnedDiff(hostile.dir, hostileBase);
    const plainBefore = plainDiff(hostile, hostileBase, TEST_GIT_ENV);

    hostile.write(".git/order.txt", "z.txt\n");
    hostile.write(".git/info/attributes", "*.txt diff=upper\n");
    for (const [key, value] of HOSTILE) hostile.git("config", key, key === "diff.orderFile" ? join(hostile.dir, ".git/order.txt") : value);

    // The settings really change plain git diff output, so the comparison below means something.
    assert.notDeepEqual(plainDiff(hostile, hostileBase, TEST_GIT_ENV), plainBefore);
    assert.deepEqual(await pinnedDiff(hostile.dir, hostileBase), before);
    assert.deepEqual(await pinnedDiff(join(hostile.dir, "dir"), hostileBase), before, "run from a subdirectory with diff.relative");
  });

  test("gives identical bytes under a hostile global config and config from the environment", async () => {
    const globalFile = join(scratch.dir, "hostile-global.gitconfig");
    writeFileSync(globalFile, "[diff]\n\tnoprefix = true\n\talgorithm = patience\n\texternal = /bin/echo\n[color]\n\tui = always\n[core]\n\tquotepath = true\n");
    const saved = { ...process.env };
    try {
      process.env["GIT_CONFIG_GLOBAL"] = globalFile;
      process.env["GIT_CONFIG_PARAMETERS"] = "'diff.mnemonicPrefix'='true' 'diff.suppressBlankEmpty'='true'";
      process.env["GIT_EXTERNAL_DIFF"] = "/bin/echo";
      process.env["GIT_DIFF_OPTS"] = "--unified=9";
      assert.notDeepEqual(plainDiff(repo, base, process.env), Buffer.from(clean));
      assert.deepEqual(await pinnedDiff(repo.dir, base), clean);
    } finally {
      for (const key of ["GIT_CONFIG_GLOBAL", "GIT_CONFIG_PARAMETERS", "GIT_EXTERNAL_DIFF", "GIT_DIFF_OPTS"]) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
    }
  });

  test("passes CRLF bytes to the hash unchanged", async () => {
    const crlf = makeRepo(scratch.dir, "crlf");
    const crlfBase = crlf.git("rev-parse", "HEAD");
    crlf.write("win.txt", "line one\r\nline two\r\n");
    crlf.commitAll("crlf");
    const bytes = await pinnedDiff(crlf.dir, crlfBase);
    const text = Buffer.from(bytes).toString("utf8");
    assert.ok(text.includes("+line one\r\n+line two\r\n"));
    const normalised = new TextEncoder().encode(text.replaceAll("\r\n", "\n"));
    assert.notEqual(await changeHash(crlfBase, bytes), await changeHash(crlfBase, normalised));
  });

  test("leaves uncommitted and untracked files out of the diff", async () => {
    const work = makeRepo(scratch.dir, "work");
    const workBase = seedChange(work);
    const committed = await pinnedDiff(work.dir, workBase);
    work.write("a.txt", "uncommitted edit\n");
    work.write("staged.txt", "staged\n");
    work.git("add", "staged.txt");
    work.write("untracked.txt", "untracked\n");
    assert.deepEqual(await pinnedDiff(work.dir, workBase), committed);
  });
});

describe("preview", () => {
  const ctx = (cwd: string): ActionContext => ({ cwd, agent: "test" });

  test("reports base, files, line counts, hash and diff, and the hash matches the bytes", async () => {
    const repo = makeRepo(scratch.dir, "preview");
    const base = seedChange(repo);
    const result = await preview(ctx(repo.dir), { base });
    assert.equal(result.kind, "preview");
    if (result.kind !== "preview") return;
    assert.equal(result.base, base);
    assert.equal(result.fileCount, 4);
    assert.equal(result.added, 5);
    assert.equal(result.removed, 4);
    assert.deepEqual(result.files.map((file) => file.path).sort(), ["a.txt", "dir/inner.txt", "z.txt", "ü-file.txt"]);
    const bytes = await pinnedDiff(repo.dir, base);
    assert.equal(result.hash, await changeHash(base, bytes));
    assert.equal(result.shortHash, result.hash.slice(0, 8));
    assert.equal(result.diff, Buffer.from(bytes).toString("utf8"));
  });

  test("defaults the base to the merge base with main", async () => {
    const repo = makeRepo(scratch.dir, "mergebase");
    const base = repo.git("rev-parse", "HEAD");
    repo.git("checkout", "-q", "-b", "feature");
    repo.write("f.txt", "feature\n");
    repo.commitAll("feature");
    const result = await preview(ctx(repo.dir));
    assert.equal(result.kind, "preview");
    if (result.kind === "preview") assert.equal(result.base, base);
  });

  test("refuses a dirty tree and lists the files", async () => {
    const repo = makeRepo(scratch.dir, "dirty");
    const base = seedChange(repo);
    repo.write("z.txt", "not committed\n");
    const result = await preview(ctx(repo.dir), { base });
    assert.equal(result.kind, "refusal");
    if (result.kind !== "refusal") return;
    assert.match(result.reason, /z\.txt/);
    assert.match(result.reason, /Only commits are shared and pushed\./);
  });

  test("refuses a base that is not a commit and says how to pass one", async () => {
    const repo = makeRepo(scratch.dir, "badbase");
    const result = await preview(ctx(repo.dir), { base: "no-such-branch" });
    assert.equal(result.kind, "refusal");
    if (result.kind !== "refusal") return;
    assert.match(result.reason, /no-such-branch/);
    assert.match(result.next, /--base <ref>|--base origin\/main/);
  });

  test("refuses binary changes", async () => {
    const repo = makeRepo(scratch.dir, "binary");
    const base = repo.git("rev-parse", "HEAD");
    repo.write("image.bin", new Uint8Array([0, 1, 2, 0, 255, 0]));
    repo.commitAll("binary");
    const result = await preview(ctx(repo.dir), { base });
    assert.equal(result.kind, "refusal");
    if (result.kind === "refusal") assert.match(result.reason, /Binary changes are not supported in v1: image\.bin/);
  });

  test("refuses a diff that is not valid UTF-8", async () => {
    const repo = makeRepo(scratch.dir, "latin1");
    const base = repo.git("rev-parse", "HEAD");
    repo.write("latin1.txt", new Uint8Array([0x63, 0x61, 0x66, 0xe9, 0x0a]));
    repo.commitAll("latin1");
    const result = await preview(ctx(repo.dir), { base });
    assert.equal(result.kind, "refusal");
    if (result.kind === "refusal") assert.match(result.reason, /not valid UTF-8/);
  });

  test("refuses an empty change", async () => {
    const repo = makeRepo(scratch.dir, "empty");
    const result = await preview(ctx(repo.dir), { base: "HEAD" });
    assert.equal(result.kind, "refusal");
    if (result.kind === "refusal") assert.match(result.reason, /no committed changes/);
  });
});
