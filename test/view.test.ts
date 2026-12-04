import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { reduce } from "../src/core/reducer.ts";
import type { Action, Session } from "../src/core/types.ts";
import { toPublicView } from "../src/core/view.ts";
import { emptySession, RUNS, runScenario, scenarioArb } from "./helpers/arbitraries.ts";

const SENTENCES = {
  waiting: /^Waiting\. Version \d+ \([0-9a-f]{8}\) has (no run yet|passing runs and no approval yet)\.$/,
  fails: /^Fails\. The command '.+' failed on version \d+ \([0-9a-f]{8}\)\.$/,
  approved: /^Approved\. Covers version (\d+) \(([0-9a-f]{8})\)\.$/,
  void: /^Void\. The code changed after approval: approval covers ([0-9a-f]{8,64}), the author is pushing ([0-9a-f]{8,64})\.$/,
};

test("the public view never holds a token or the pairing code, and its sentence matches the status", () => {
  fc.assert(
    fc.property(scenarioArb, (scenario) => {
      runScenario(scenario, ({ after }) => {
        const view = toPublicView(after, "1.0.0");
        const json = JSON.stringify(view);
        assert.equal(json.includes(after.authorToken), false, "author token");
        assert.equal(json.includes("reviewer-token-under-test"), false, "reviewer token");
        assert.equal(json.includes(after.pairingCode), false, "pairing code");
        assert.equal(json.includes(`${after.pairingCode.slice(0, 4)}-${after.pairingCode.slice(4)}`), false);

        assert.match(view.statusSentence, SENTENCES[view.status]);
        if (view.status === "approved") {
          const [, number, short] = SENTENCES.approved.exec(view.statusSentence) ?? [];
          assert.deepEqual(view.coveredVersion, { number: Number(number), shortHash: short });
        }
        if (view.status === "void") {
          const [, covered, pushing] = SENTENCES.void.exec(view.statusSentence) ?? [];
          assert.notEqual(covered, pushing);
        }
        assert.equal(view.timeline.length, after.events.length);
        assert.equal(view.version, "1.0.0");
      });
    }),
    { numRuns: RUNS },
  );
});

const BASE = "1".repeat(40);
const V1 = "a".repeat(64);
const V2 = "b".repeat(64);
const PUSHED = "c".repeat(64);

// Two files. Content lines that look like headers ("+++", "---", "diff --git")
// sit inside hunks and must count as lines.
const TRICKY_DIFF = [
  "diff --git a/one.txt b/one.txt",
  "index 1111111111111111111111111111111111111111..2222222222222222222222222222222222222222 100644",
  "--- a/one.txt",
  "+++ b/one.txt",
  "@@ -1,3 +1,4 @@",
  " keep",
  "---",
  "+++counter",
  "+diff --git looks like a header",
  " keep",
  "\\ No newline at end of file",
  "diff --git a/two.txt b/two.txt",
  "new file mode 100644",
  "index 0000000000000000000000000000000000000000..3333333333333333333333333333333333333333",
  "--- /dev/null",
  "+++ b/two.txt",
  "@@ -0,0 +1 @@",
  "+only line",
  "",
].join("\n");

function build(actions: Action[]): Session {
  let session = emptySession("ABCD2345", 0);
  actions.forEach((action, index) => {
    const result = reduce(session, action, (index + 1) * 1000);
    assert.ok(result.ok, action.type);
    session = result.session;
  });
  return session;
}

const add = (hash: string, diff = "+x\n"): Action => ({ type: "add_version", role: "author", base: BASE, diff, hash, requirement: "Slugs never empty." });
const run = (hash: string, exitCode: number, outputTail: string): Action => ({
  type: "post_run",
  role: "reviewer",
  hash,
  command: "npm test",
  exitCode,
  durationMs: 5,
  outputTail,
});

test("the shared summary counts files and lines from the latest diff's hunks", () => {
  const view = toPublicView(build([add(V1, TRICKY_DIFF)]), "1.0.0");
  assert.deepEqual(view.shared, { fileCount: 2, addedLines: 3, removedLines: 1 });
});

test("a full round renders the design's sentences, short hashes and run rows", () => {
  const session = build([
    add(V1),
    { type: "redeem_pairing", role: "reviewer", pairingCode: "abcd-2345", reviewerToken: "secret-reviewer-token", reviewerAgent: "Claude Code" },
    run(V1, 1, "slugify('!!!') returned ''"),
    add(V2),
    run(V2, 0, "ok"),
    { type: "post_approval", role: "reviewer", hash: V2, note: null },
  ]);
  const approved = toPublicView(session, "1.0.0");
  assert.equal(approved.status, "approved");
  assert.equal(approved.statusSentence, "Approved. Covers version 2 (bbbbbbbb).");
  assert.deepEqual(approved.coveredVersion, { number: 2, shortHash: "bbbbbbbb" });
  assert.equal(approved.reviewerAgent, "Claude Code");
  assert.equal(JSON.stringify(approved).includes("secret-reviewer-token"), false);
  assert.deepEqual(
    approved.timeline.map((row) => [row.kind, row.versionNumber, row.shortHash]),
    [
      ["version_shared", 1, "aaaaaaaa"],
      ["reviewer_joined", 1, "aaaaaaaa"],
      ["run_failed", 1, "aaaaaaaa"],
      ["version_shared", 2, "bbbbbbbb"],
      ["run_passed", 2, "bbbbbbbb"],
      ["approved", 2, "bbbbbbbb"],
    ],
  );
  const failed = approved.timeline[2];
  assert.equal(failed?.command, "npm test");
  assert.equal(failed?.exitCode, 1);
  assert.equal(failed?.outputTail, "slugify('!!!') returned ''");
  assert.equal(approved.timeline[4]?.outputTail, "ok");
  assert.equal("command" in (approved.timeline[0] ?? {}), false);

  const refused = reduce(session, { type: "post_gate_check", role: "author", hash: PUSHED }, 99_000);
  assert.ok(refused.ok);
  const voided = toPublicView(refused.session, "1.0.0");
  assert.equal(voided.status, "void");
  assert.equal(
    voided.statusSentence,
    "Void. The code changed after approval: approval covers bbbbbbbb, the author is pushing cccccccc.",
  );
  assert.deepEqual(voided.timeline.at(-1), {
    kind: "check_refused",
    versionNumber: null,
    shortHash: "cccccccc",
    at: 99_000,
    detail: "Push check refused: no approval covers this code.",
  });
});

test("waiting and fails sentences name the latest version", () => {
  assert.equal(toPublicView(build([add(V1)]), "1.0.0").statusSentence, "Waiting. Version 1 (aaaaaaaa) has no run yet.");
  assert.equal(
    toPublicView(build([add(V1), run(V1, 3, "")]), "1.0.0").statusSentence,
    "Fails. The command 'npm test' failed on version 1 (aaaaaaaa).",
  );
  assert.equal(
    toPublicView(build([add(V1), run(V1, 0, "")]), "1.0.0").statusSentence,
    "Waiting. Version 1 (aaaaaaaa) has passing runs and no approval yet.",
  );
});

function failWith(command: string): ReturnType<typeof toPublicView> {
  const failing: Action = { type: "post_run", role: "reviewer", hash: V1, command, exitCode: 1, durationMs: 5, outputTail: "" };
  return toPublicView(build([add(V1), failing]), "1.0.0");
}

test("the fails sentence quotes a command of 60 characters in full", () => {
  const command = "c".repeat(60);
  assert.equal(failWith(command).statusSentence, `Fails. The command '${command}' failed on version 1 (aaaaaaaa).`);
});

test("the fails sentence cuts a 61-character command to 60 and adds an ellipsis, and the run row keeps it whole", () => {
  const command = `${"c".repeat(60)}d`;
  const view = failWith(command);
  assert.equal(view.statusSentence, `Fails. The command '${"c".repeat(60)}…' failed on version 1 (aaaaaaaa).`);
  assert.equal(view.timeline.find((row) => row.kind === "run_failed")?.command, command);
});

test("the fails sentence never cuts inside a surrogate pair", () => {
  // Code units 60 and 61 (1-based) are the two halves of one emoji.
  const command = `${"c".repeat(59)}\u{1F47B}tail`;
  assert.equal(command.length, 65);
  const sentence = failWith(command).statusSentence;
  assert.equal(sentence, `Fails. The command '${"c".repeat(59)}\u{1F47B}…' failed on version 1 (aaaaaaaa).`);
  assert.equal(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(sentence), false);
});

test("a check refused before the approval leaves the page Approved, naming no stale hash", () => {
  const session = build([
    add(V1),
    { type: "post_gate_check", role: "author", hash: V1 },
    run(V1, 0, ""),
    { type: "post_approval", role: "reviewer", hash: V1, note: null },
  ]);
  const view = toPublicView(session, "1.0.0");
  assert.equal(view.status, "approved");
  assert.equal(view.statusSentence, "Approved. Covers version 1 (aaaaaaaa).");
  assert.deepEqual(
    view.timeline.map((row) => row.kind),
    ["version_shared", "check_refused", "run_passed", "approved"],
  );
});

test("the void sentence lengthens short hashes that would otherwise look equal", () => {
  const session = build([add(V1), run(V1, 0, ""), { type: "post_approval", role: "reviewer", hash: V1, note: null }]);
  const twin = `${"a".repeat(10)}${"f".repeat(54)}`;
  const refused = reduce(session, { type: "post_gate_check", role: "author", hash: twin }, 99_000);
  assert.ok(refused.ok);
  assert.equal(
    toPublicView(refused.session, "1.0.0").statusSentence,
    "Void. The code changed after approval: approval covers aaaaaaaaaaa, the author is pushing aaaaaaaaaaf.",
  );
});
