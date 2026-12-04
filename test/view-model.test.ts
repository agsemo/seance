// The Void stamp's hash pair: which hash the page says is being pushed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSessionView, toSessionModel } from "../web/js/view-model.js";

const H1 = "11111111";
const H2 = "22222222";
const H3 = "33333333";

function version(number: number, short: string): Record<string, unknown> {
  return {
    number,
    base: "a".repeat(40),
    shortHash: short,
    hash: short.repeat(8),
    requirement: "Slugs never empty.",
    diff: `diff --git a/x b/x\n+${number}\n`,
    createdAt: number * 1000,
  };
}

function row(kind: string, versionNumber: number | null, shortHash: string, at: number): Record<string, unknown> {
  return { kind, versionNumber, shortHash, at, detail: kind };
}

function voidView(versions: Array<Record<string, unknown>>, timeline: Array<Record<string, unknown>>, covered: { number: number; shortHash: string }) {
  return parseSessionView({
    id: "x",
    status: "void",
    statusSentence: "Void.",
    authorAgent: "Kiro",
    reviewerAgent: "Claude Code",
    shared: { fileCount: 1, addedLines: 1, removedLines: 0 },
    versions,
    coveredVersion: covered,
    timeline,
  });
}

test("a refused check from before the approval does not name the pushed hash: the latest version does", () => {
  const view = voidView(
    [version(1, H1), version(2, H2)],
    [
      row("version_shared", 1, H1, 1000),
      row("check_refused", 1, H1, 2000),
      row("run_passed", 1, H1, 3000),
      row("approved", 1, H1, 4000),
      row("version_shared", 2, H2, 5000),
    ],
    { number: 1, shortHash: H1 },
  );
  assert.deepEqual(toSessionModel(view).voidPair, { covered: H1, pushing: H2 });
});

test("a refused check after the newest approval names the pushed hash", () => {
  const view = voidView(
    [version(1, H1)],
    [row("version_shared", 1, H1, 1000), row("run_passed", 1, H1, 2000), row("approved", 1, H1, 3000), row("check_refused", null, H3, 4000)],
    { number: 1, shortHash: H1 },
  );
  assert.deepEqual(toSessionModel(view).voidPair, { covered: H1, pushing: H3 });
});

test("a check recorded at the same time as the approval but after it in the timeline still counts", () => {
  const view = voidView(
    [version(1, H1)],
    [row("version_shared", 1, H1, 1000), row("approved", 1, H1, 3000), row("check_refused", null, H3, 3000)],
    { number: 1, shortHash: H1 },
  );
  assert.deepEqual(toSessionModel(view).voidPair, { covered: H1, pushing: H3 });
});

test("when the newest check passed, the latest version is the pushed hash", () => {
  const view = voidView(
    [version(1, H1), version(2, H2)],
    [
      row("approved", 1, H1, 1000),
      row("check_refused", null, H3, 2000),
      row("check_allowed", 1, H1, 3000),
      row("version_shared", 2, H2, 4000),
    ],
    { number: 1, shortHash: H1 },
  );
  assert.deepEqual(toSessionModel(view).voidPair, { covered: H1, pushing: H2 });
});

test("no pair is shown when both hashes would be the same", () => {
  const view = voidView(
    [version(1, H1)],
    [row("version_shared", 1, H1, 1000), row("check_refused", 1, H1, 2000), row("approved", 1, H1, 3000)],
    { number: 1, shortHash: H1 },
  );
  assert.equal(toSessionModel(view).voidPair, null);
});
