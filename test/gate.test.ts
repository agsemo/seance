import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { HOOK_MARKER, preview, share, status } from "../src/local/actions.ts";
import type { ActionContext } from "../src/local/actions.ts";
import { TEST_GIT_ENV, makeRepo, tempDir } from "./helpers/git-repo.ts";
import type { TempRepo } from "./helpers/git-repo.ts";
import { call, startRelay } from "./helpers/relay-server.ts";
import type { TestRelay } from "./helpers/relay-server.ts";

const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const scratch = tempDir("seance-gate-");
let relay: TestRelay;
let deadRelay: string;

before(async () => {
  relay = await startRelay();
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  deadRelay = `http://127.0.0.1:${(probe.address() as AddressInfo).port}`;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
});
after(async () => {
  await relay.close();
  scratch.cleanup();
});

interface CliRun {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Run a program without blocking this process, so the in-process relay can answer it. */
function runProgram(program: string, args: string[], cwd: string): Promise<CliRun> {
  const env = { ...TEST_GIT_ENV };
  delete env["SEANCE_RELAY"];
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

function cli(cwd: string, ...args: string[]): Promise<CliRun> {
  return runProgram(process.execPath, [CLI, ...args], cwd);
}

function ctx(cwd: string, relayFlag: string = relay.url): ActionContext {
  return { cwd, agent: "gate-test", relayFlag };
}

/** A repository with a base on main and one committed change on a feature branch. */
function authorRepo(name: string): { repo: TempRepo; base: string } {
  const repo = makeRepo(scratch.dir, name);
  repo.write("src/slug.js", "export const LIMIT = 0;\n");
  const base = repo.commitAll("base");
  repo.git("checkout", "-q", "-b", "feature");
  repo.write("src/slug.js", "export const LIMIT = 1;\n");
  repo.commitAll("change");
  return { repo, base };
}

async function previewedHash(repo: TempRepo): Promise<string> {
  const result = await preview(ctx(repo.dir));
  assert.equal(result.kind, "preview");
  return result.kind === "preview" ? result.hash : "";
}

async function approveLatest(sessionId: string, pairingCode: string): Promise<string> {
  const joined = await call(relay.url, "POST", `/api/sessions/${sessionId}/join`, { pairingCode, agent: "reviewer" });
  assert.equal(joined.status, 200, joined.text);
  const token = String(joined.json["reviewerToken"]);
  const version = joined.json["version"] as { hash: string };
  const ran = await call(relay.url, "POST", `/api/sessions/${sessionId}/runs`, { hash: version.hash, command: "npm test", exitCode: 0, durationMs: 10, outputTail: "ok" }, token);
  assert.equal(ran.status, 201, ran.text);
  const approved = await call(relay.url, "POST", `/api/sessions/${sessionId}/approvals`, { hash: version.hash, note: null }, token);
  assert.equal(approved.status, 201, approved.text);
  return version.hash;
}

describe("seance check", () => {
  test("exits 0 and says the gate is off when there is no session file", async () => {
    const { repo } = authorRepo("inactive");
    const run = await cli(repo.dir, "check");
    assert.equal(run.code, 0);
    assert.equal(run.stdout, "The gate is not active here: this clone has no author session file (.seance/session.json).\n");
  });

  test("blocks with no approval, allows when covered, blocks after an edit", async () => {
    const { repo } = authorRepo("gate");
    const hash = await previewedHash(repo);
    const opened = await share(ctx(repo.dir), { hash, requirement: "LIMIT is one." });
    assert.equal(opened.kind, "shared_opened");
    if (opened.kind !== "shared_opened") return;
    const sessionId = String(JSON.parse(readFileSync(join(repo.dir, ".seance/session.json"), "utf8")).sessionId);

    const short = hash.slice(0, 8);
    const blocked = await cli(repo.dir, "check");
    assert.equal(blocked.code, 1);
    assert.equal(blocked.stdout, "");
    assert.equal(
      blocked.stderr,
      `Push blocked. No approval covers ${short}.\nNext: run seance preview, share the new version, and ask the reviewer to run it again and approve it.\n`,
    );

    await approveLatest(sessionId, opened.pairingCode);
    const allowed = await cli(repo.dir, "check");
    assert.equal(allowed.code, 0, allowed.stderr);
    assert.equal(allowed.stdout, `Push allowed. Approval covers ${short}.\n`);

    repo.write("src/slug.js", "export const LIMIT = 2;\n");
    repo.commitAll("edit after approval");
    const pushing = (await previewedHash(repo)).slice(0, 8);
    const edited = await cli(repo.dir, "check");
    assert.equal(edited.code, 1);
    assert.equal(
      edited.stderr,
      `Push blocked. Approval covers ${short}; you are pushing ${pushing}.\nNext: run seance preview, share the new version, and ask the reviewer to run it again and approve it.\n`,
    );
    const view = await call(relay.url, "GET", `/api/sessions/${sessionId}`);
    assert.equal(view.json["status"], "void");
  });

  test("exits 2 and names the address when the relay is unreachable", async () => {
    const { repo } = authorRepo("unreachable");
    const hash = await previewedHash(repo);
    assert.equal((await share(ctx(repo.dir), { hash, requirement: "LIMIT is one." })).kind, "shared_opened");
    const run = await cli(repo.dir, "check", "--relay", deadRelay);
    assert.equal(run.code, 2);
    assert.equal(
      run.stderr,
      `Push blocked. The relay at ${deadRelay} could not be reached.\nThe relay may be waking up after a quiet period; try again in a minute.\nNext: if it still fails, check your connection and the relay address. The gate fails closed.\n`,
    );
  });

  test("the other actions also say the relay may be waking up", async () => {
    const { repo } = authorRepo("asleep");
    const hash = await previewedHash(repo);
    assert.equal((await share(ctx(repo.dir), { hash, requirement: "LIMIT is one." })).kind, "shared_opened");
    const result = await status(ctx(repo.dir, deadRelay));
    assert.deepEqual(result, {
      kind: "refusal",
      reason: `Could not reach the relay at ${deadRelay}.`,
      next: "The relay may be waking up after a quiet period; try again in a minute. If it still fails, check the relay address (--relay or SEANCE_RELAY) and your connection.",
    });
  });

  test("exits 1 when the relay does not know the session", async () => {
    const { repo, base } = authorRepo("unknown");
    const file = { relay: relay.url, sessionId: "AAAAAAAAAAAAAAAAAAAAAA", role: "author", token: "x".repeat(43), base };
    repo.write(".seance/session.json", JSON.stringify(file));
    const run = await cli(repo.dir, "check");
    assert.equal(run.code, 1);
    assert.match(run.stderr, /^Push blocked\. /);
  });
});

describe("seance share refusals", () => {
  test("a stale --hash sends nothing and names the current short hash", async () => {
    const { repo } = authorRepo("stale");
    const stale = await previewedHash(repo);
    repo.write("src/slug.js", "export const LIMIT = 3;\n");
    repo.commitAll("later");
    const current = await previewedHash(repo);
    // The dead relay proves nothing was sent: sending would have failed as unreachable.
    const result = await share(ctx(repo.dir, deadRelay), { hash: stale, requirement: "LIMIT is three." });
    assert.equal(result.kind, "refusal");
    if (result.kind !== "refusal") return;
    assert.match(result.reason, new RegExp(`now ${current.slice(0, 8)}, not the ${stale.slice(0, 8)}`));
    assert.match(result.next, /preview again/);
    assert.equal(existsSync(join(repo.dir, ".seance")), false);
  });

  test("a dirty tree sends nothing and lists the files", async () => {
    const { repo } = authorRepo("dirty-share");
    const hash = await previewedHash(repo);
    repo.write("src/slug.js", "uncommitted\n");
    const result = await share(ctx(repo.dir, deadRelay), { hash, requirement: "LIMIT is one." });
    assert.equal(result.kind, "refusal");
    if (result.kind !== "refusal") return;
    assert.match(result.reason, /src\/slug\.js/);
    assert.match(result.reason, /Only commits are shared and pushed\./);
    assert.equal(existsSync(join(repo.dir, ".seance")), false);
  });

  test("refuses when .seance/ is not ignored, and says how to fix it", async () => {
    const { repo } = authorRepo("not-ignored");
    repo.write(".gitignore", "node_modules/\n");
    repo.commitAll("drop ignore");
    const hash = await previewedHash(repo);
    const result = await share(ctx(repo.dir, deadRelay), { hash, requirement: "LIMIT is one." });
    assert.equal(result.kind, "refusal");
    if (result.kind !== "refusal") return;
    assert.match(result.reason, /\.seance\/ is not ignored/);
    assert.match(result.next, /\.gitignore/);
  });

  test("writes the session file with mode 0600 and no secret on screen", async () => {
    const { repo, base } = authorRepo("file-mode");
    const hash = await previewedHash(repo);
    const run = await cli(repo.dir, "share", "--hash", hash, "--requirement", "LIMIT is one.", "--relay", relay.url);
    assert.equal(run.code, 0, run.stderr);
    const path = join(repo.dir, ".seance/session.json");
    assert.equal(statSync(path).mode & 0o777, 0o600);
    const file = JSON.parse(readFileSync(path, "utf8")) as Record<string, string>;
    assert.equal(file["role"], "author");
    assert.equal(file["base"], base);
    assert.equal(file["relay"], relay.url);
    assert.ok(!run.stdout.includes(file["token"] ?? "missing"));
    assert.match(run.stdout, /^Session opened with version 1 \([0-9a-f]{8}\)\.\nReceipt: .*\/s\/.*\nPairing code: [A-Z0-9]{4}-[A-Z0-9]{4} /);
  });
});

describe("seance install-hook", () => {
  test("writes the pre-push hook, refuses to replace it without --force, and the hook runs check", async () => {
    const { repo } = authorRepo("hook");
    const first = await cli(repo.dir, "install-hook");
    assert.equal(first.code, 0, first.stderr);
    const path = join(repo.dir, ".git/hooks/pre-push");
    const written = readFileSync(path, "utf8");
    assert.ok(written.startsWith(`#!/bin/sh\n${HOOK_MARKER}\n`));
    assert.ok((statSync(path).mode & 0o111) !== 0);

    writeFileSync(path, "#!/bin/sh\nexit 0\n");
    const second = await cli(repo.dir, "install-hook");
    assert.equal(second.code, 1);
    assert.match(second.stderr, /already exists/);
    assert.match(second.stderr, /--force/);
    assert.equal(readFileSync(path, "utf8"), "#!/bin/sh\nexit 0\n");

    const forced = await cli(repo.dir, "install-hook", "--force");
    assert.equal(forced.code, 0, forced.stderr);
    assert.equal(readFileSync(path, "utf8"), written);

    const off = await runProgram(path, [], repo.dir);
    assert.equal(off.code, 0, off.stderr);
    const hash = await previewedHash(repo);
    assert.equal((await share(ctx(repo.dir), { hash, requirement: "LIMIT is one." })).kind, "shared_opened");
    const on = await runProgram(path, [], repo.dir);
    assert.equal(on.code, 1);
    assert.match(on.stderr, /^Push blocked\. No approval covers [0-9a-f]{8}\./);
  });

  test("uses the hooks directory git reports", async () => {
    const { repo } = authorRepo("hooks-path");
    repo.git("config", "core.hooksPath", "custom-hooks");
    // install-hook ignores user config but honours this clone's own core.hooksPath.
    const run = await cli(repo.dir, "install-hook");
    assert.equal(run.code, 0, run.stderr);
    assert.ok(existsSync(join(repo.dir, "custom-hooks/pre-push")));
  });
});

describe("seance command line", () => {
  test("unknown commands and missing options exit 1 with what and next", async () => {
    const { repo } = authorRepo("usage");
    const unknown = await cli(repo.dir, "push");
    assert.equal(unknown.code, 1);
    assert.equal(unknown.stderr, `"push" is not a seance command.\nRun seance --help to see the commands.\n`);
    const missing = await cli(repo.dir, "share", "--hash", "0".repeat(64));
    assert.equal(missing.code, 1);
    assert.match(missing.stderr, /needs --requirement/);
    const noCommand = await cli(repo.dir, "run", "npm", "test");
    assert.equal(noCommand.code, 1);
    assert.match(noCommand.stderr, /after --/);
  });

  test("preview prints the summary, the diff and the share command, and exits 0", async () => {
    const { repo } = authorRepo("cli-preview");
    const run = await cli(repo.dir, "preview");
    assert.equal(run.code, 0, run.stderr);
    assert.match(run.stdout, /^Preview\. Nothing was sent\.\nBase: [0-9a-f]{40}\nChanged: 1 file, \+1 -1 lines\n/);
    assert.match(run.stdout, /\n-export const LIMIT = 0;\n\+export const LIMIT = 1;\n/);
    assert.match(run.stdout, /To send exactly this: seance share --hash [0-9a-f]{64} /);
  });
});
