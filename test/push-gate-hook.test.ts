import assert from "node:assert/strict";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { spawnSync } from "node:child_process";

const repoRoot = join(import.meta.dirname, "..");
const hookScript = join(repoRoot, ".kiro", "hooks", "push-gate.sh");

const scratch = mkdtempSync(join(tmpdir(), "seance-hook-"));
after(() => {
  rmSync(scratch, { recursive: true, force: true });
});

interface Stub {
  readonly path: string;
  readonly marker: string;
}

let stubCount = 0;

/** A fake gate: records that it ran and its arguments, prints `message`, exits with `code`. */
function makeStub(code: number, message: string): Stub {
  stubCount += 1;
  const path = join(scratch, `gate-${stubCount}.sh`);
  const marker = join(scratch, `gate-${stubCount}.ran`);
  writeFileSync(path, `#!/bin/sh\necho "$@" > '${marker}'\nprintf '%s\\n' '${message}'\nexit ${code}\n`);
  chmodSync(path, 0o755);
  return { path, marker };
}

function shellEvent(command: unknown, toolName = "execute_bash"): string {
  return JSON.stringify({
    session_id: "s1",
    hook_event_name: "PreToolUse",
    cwd: "/tmp",
    tool_name: toolName,
    tool_input: { command, description: "", cwd: null, run_in_background: false, timeout: null },
  });
}

function runHook(input: string, gate: Stub | null, script = hookScript) {
  const env: Record<string, string> = { PATH: process.env["PATH"] ?? "" };
  if (gate !== null) env["SEANCE_GATE_CMD"] = gate.path;
  const result = spawnSync("bash", [script], { input, env, encoding: "utf8" });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe("push gate hook: calls it lets through", () => {
  test("a tool that is not a shell call", () => {
    const gate = makeStub(1, "should not run");
    const event = JSON.stringify({ tool_name: "fs_write", tool_input: { path: "/tmp/x", text: "git push" } });
    const result = runHook(event, gate);
    assert.equal(result.status, 0);
    assert.equal(existsSync(gate.marker), false);
  });

  test("an MCP tool whose command text mentions git push", () => {
    const gate = makeStub(1, "should not run");
    const result = runHook(shellEvent("git push", "mcp_seance-mcp_run_check"), gate);
    assert.equal(result.status, 0);
    assert.equal(existsSync(gate.marker), false);
  });

  const notPushes = [
    "git status",
    "git log --oneline -n 5",
    "npm test && git diff",
    "git pushd",
    "mygit push",
    "git-push origin main",
    "echo pushing",
    "git -C push status",
    "git commit -m wip",
  ];
  for (const command of notPushes) {
    test(`shell call without a push: ${command}`, () => {
      const gate = makeStub(1, "should not run");
      const result = runHook(shellEvent(command), gate);
      assert.equal(result.status, 0);
      assert.equal(existsSync(gate.marker), false, "the gate must not run");
      assert.equal(result.stdout, "", "a call that is not a push prints nothing");
      assert.equal(result.stderr, "", "a call that is not a push prints nothing");
    });
  }
});

describe("push gate hook: calls it sends to the gate", () => {
  const pushes = [
    "git push",
    "git push origin main",
    "git push --force-with-lease",
    "cd packages/app && git push",
    "git add . ; git commit -m x; git push -u origin HEAD",
    "npm test || git push",
    "(git push)",
    "git status\ngit push",
    "git -C /tmp/clone push",
    "git -c core.editor=true push",
    "git --no-pager push",
    "/usr/bin/git push",
    "sudo git push",
    "bash -c 'git push origin main'",
    "echo $(git push)",
    "true | git push",
  ];
  for (const command of pushes) {
    test(`runs the gate for: ${JSON.stringify(command)}`, () => {
      const gate = makeStub(0, "gate ran");
      const result = runHook(shellEvent(command), gate);
      assert.equal(existsSync(gate.marker), true, "the gate must run");
      assert.equal(readFileSync(gate.marker, "utf8").trim(), "check");
      assert.equal(result.status, 0);
    });
  }

  test("an approval covers the code: allowed, and the gate's result is on standard error", () => {
    const gate = makeStub(0, "Push allowed. Approval covers 3f9a1c2b.");
    const result = runHook(shellEvent("git push origin main"), gate);
    assert.equal(result.status, 0);
    assert.equal(result.stderr, "Push allowed. Approval covers 3f9a1c2b.\n");
    assert.equal(result.stdout, "");
  });

  test("a gate that allows without a message still says the push was allowed", () => {
    const gate = makeStub(0, "");
    const result = runHook(shellEvent("git push"), gate);
    assert.equal(result.status, 0);
    assert.match(result.stderr, /^Push allowed\./);
  });

  test("no approval covers the code: denied with the gate's message", () => {
    const message = "Push blocked. No approval covers 7c21b0e4. Run seance preview, then share.";
    const gate = makeStub(1, message);
    const result = runHook(shellEvent("git push origin main"), gate);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /Push blocked\. No approval covers 7c21b0e4\./);
  });

  test("the approval covers another hash: denied and both hashes reach the agent", () => {
    const message = "Push blocked. Approval covers a3f9c2d1; you are pushing 7c21b0e4.";
    const gate = makeStub(1, message);
    const result = runHook(shellEvent("cd app && git push"), gate);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /a3f9c2d1/);
    assert.match(result.stderr, /7c21b0e4/);
  });

  test("the relay is unreachable: denied", () => {
    const gate = makeStub(2, "Push blocked: the relay at http://localhost:8787 is unreachable.");
    const result = runHook(shellEvent("git push"), gate);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /unreachable/);
  });

  test("a gate that fails without a message still denies, with a next step", () => {
    const gate = makeStub(1, "");
    const result = runHook(shellEvent("git push"), gate);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /Push blocked/);
    assert.match(result.stderr, /npm run build/);
  });

  test("a gate that cannot be started denies", () => {
    const missing: Stub = { path: join(scratch, "no-such-gate"), marker: join(scratch, "unused") };
    const result = runHook(shellEvent("git push"), missing);
    assert.equal(result.status, 2);
    assert.notEqual(result.stderr, "");
  });
});

describe("push gate hook: input it cannot read", () => {
  const unreadable: Array<[string, string]> = [
    ["malformed JSON", "{not json"],
    ["empty input", ""],
    ["a JSON array", "[]"],
    ["a JSON string", '"git push"'],
    ["a shell call without a command", JSON.stringify({ tool_name: "execute_bash", tool_input: {} })],
    ["a shell call with a non-text command", shellEvent(42)],
  ];
  for (const [name, input] of unreadable) {
    test(`denied: ${name}`, () => {
      const gate = makeStub(0, "gate ran");
      const result = runHook(input, gate);
      assert.equal(result.status, 2);
      assert.match(result.stderr, /could not read the tool event/);
      assert.equal(existsSync(gate.marker), false);
    });
  }
});

describe("push gate hook: the real command line", () => {
  test("denies and says to build when dist/cli.js is missing", () => {
    const tree = join(scratch, "unbuilt");
    mkdirSync(join(tree, ".kiro", "hooks"), { recursive: true });
    const script = join(tree, ".kiro", "hooks", "push-gate.sh");
    copyFileSync(hookScript, script);
    const result = runHook(shellEvent("git push"), null, script);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /npm run build/);
    assert.match(result.stderr, /dist\/cli\.js/);
  });

  test("lets a non-push through without a build", () => {
    const tree = join(scratch, "unbuilt");
    const result = runHook(shellEvent("git status"), null, join(tree, ".kiro", "hooks", "push-gate.sh"));
    assert.equal(result.status, 0);
  });

  test("runs `node dist/cli.js check` from the repository root", () => {
    const tree = join(scratch, "fake-root");
    mkdirSync(join(tree, ".kiro", "hooks"), { recursive: true });
    mkdirSync(join(tree, "dist"), { recursive: true });
    const script = join(tree, ".kiro", "hooks", "push-gate.sh");
    copyFileSync(hookScript, script);
    writeFileSync(
      join(tree, "dist", "cli.js"),
      'console.error("Push blocked. No approval covers 0123456789ab. args=" + process.argv.slice(2).join(",") + " cwd=" + process.cwd());\nprocess.exit(1);\n',
    );
    const result = runHook(shellEvent("git push"), null, script);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /No approval covers 0123456789ab\. args=check /);
    assert.ok(result.stderr.includes(`cwd=${realpathSync(tree)}`), result.stderr);
  });
});

describe("push gate hook: definition", () => {
  test("push-gate.json is a PreToolUse hook on the shell tool that calls the script", () => {
    const parsed: unknown = JSON.parse(readFileSync(join(repoRoot, ".kiro", "hooks", "push-gate.json"), "utf8"));
    assert.deepEqual(parsed, {
      version: "v1",
      hooks: [
        {
          name: "push-gate",
          trigger: "PreToolUse",
          matcher: "execute_bash",
          action: { type: "command", command: "bash .kiro/hooks/push-gate.sh" },
          timeout: 20,
        },
      ],
    });
  });
});
