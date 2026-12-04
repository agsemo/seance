import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { reduce } from "../src/core/reducer.ts";
import { deriveStatus } from "../src/core/status.ts";
import type { Action, DerivedStatus, Session } from "../src/core/types.ts";
import { emptySession, RUNS, runScenario, scenarioArb } from "./helpers/arbitraries.ts";

/**
 * An independent reading of the design's truth table, written without the
 * Core's helpers. Rows are evaluated top to bottom; the first match wins.
 */
function referenceStatus(session: Session): DerivedStatus {
  if (session.versions.length === 0) return "waiting";
  let latest = session.versions[0];
  for (const version of session.versions) if (latest === undefined || version.number > latest.number) latest = version;
  if (latest === undefined) return "waiting";
  const latestHash = latest.hash;

  const approvedHashes = session.approvals.map((approval) => approval.hash);
  const covered = (hash: string): boolean => approvedHashes.includes(hash);
  const anyApproval = approvedHashes.length > 0;
  const latestCovered = covered(latestHash);
  // Only gate checks the session recorded after the newest approval count, by
  // their place in the event list, never by their times.
  const approvedAt = session.events.map((event) => event.kind).lastIndexOf("approved");
  const checksAfter = session.events.slice(approvedAt + 1).filter((event) => event.kind === "check_allowed" || event.kind === "check_refused");
  const lastCheck = checksAfter[checksAfter.length - 1];
  const recentCheckUncovered = approvedAt >= 0 && lastCheck !== undefined && lastCheck.hash !== null && !covered(lastCheck.hash);

  // Row 1.
  if (anyApproval && (!latestCovered || recentCheckUncovered)) return "void";
  // Row 2. The most recent gate check after the approval is the one that counts:
  // a refused check followed by an allowed one for covered code is approved again.
  if (latestCovered && !recentCheckUncovered) return "approved";
  // Row 3: a failing run on the latest version with no later pass of the same command there.
  const onLatest = session.runs.filter((run) => run.hash === latestHash);
  const unresolvedFail = onLatest.some(
    (run, index) => !run.pass && !onLatest.slice(index + 1).some((later) => later.command === run.command && later.pass),
  );
  if (unresolvedFail) return "fails";
  // Row 4.
  return "waiting";
}

test("Feature: push-gate, Property 11: derived status follows the precedence order", () => {
  const seen = new Set<DerivedStatus>();
  fc.assert(
    fc.property(scenarioArb, (scenario) => {
      runScenario(scenario, ({ after }) => {
        const status = deriveStatus(after);
        assert.equal(status, referenceStatus(after));
        assert.equal("status" in after, false, "the session stores no status");
        seen.add(status);
      });
    }),
    { numRuns: RUNS },
  );
  // The generator must reach every status, or the comparison above means little.
  assert.deepEqual([...seen].sort(), ["approved", "fails", "void", "waiting"]);
});

const A = "a".repeat(64);
const B = "b".repeat(64);
const C = "c".repeat(64);
const BASE = "1".repeat(40);

function play(steps: Array<[Action, DerivedStatus]>): void {
  let session = emptySession("ABCD2345", 0);
  let now = 0;
  for (const [action, expected] of steps) {
    now += 1000;
    const result = reduce(session, action, now);
    assert.ok(result.ok, `${action.type} was refused: ${result.ok ? "" : result.refusal.reason}`);
    session = result.session;
    assert.equal(deriveStatus(session), expected, `after ${action.type}`);
  }
}

const add = (hash: string): Action => ({ type: "add_version", role: "author", base: BASE, diff: "+x\n", hash, requirement: "r" });
const run = (hash: string, exitCode: number, command = "npm test"): Action => ({
  type: "post_run",
  role: "reviewer",
  hash,
  command,
  exitCode,
  durationMs: 1,
  outputTail: "",
});
const approve = (hash: string): Action => ({ type: "post_approval", role: "reviewer", hash, note: null });
const check = (hash: string): Action => ({ type: "post_gate_check", role: "author", hash });

test("status walks through a full review round", () => {
  play([
    [add(A), "waiting"],
    [check(A), "waiting"],
    [run(A, 1), "fails"],
    [add(B), "waiting"],
    [run(B, 0, "npm run lint"), "waiting"],
    [run(B, 2), "fails"],
    [run(B, 0), "waiting"],
    // The refused check for A came before the approval, so it does not count.
    [approve(B), "approved"],
    [check(B), "approved"],
    [check(C), "void"],
    [check(B), "approved"],
    [add(C), "void"],
    [check(C), "void"],
  ]);
});

test("an approval of old code turns the status void, even before any gate check", () => {
  play([
    [add(A), "waiting"],
    [run(A, 0), "waiting"],
    [approve(A), "approved"],
    [add(B), "void"],
    [run(B, 0), "void"],
    [approve(B), "approved"],
  ]);
});

test("a check refused before anything was approved does not turn a fresh approval void", () => {
  play([
    [add(A), "waiting"],
    [check(A), "waiting"],
    [run(A, 0), "waiting"],
    [approve(A), "approved"],
    [check(A), "approved"],
  ]);
});

test("a refused check after the approval is void until a later check passes", () => {
  play([
    [add(A), "waiting"],
    [run(A, 0), "waiting"],
    [approve(A), "approved"],
    [check(C), "void"],
    [run(A, 0), "void"],
    [check(A), "approved"],
  ]);
});

test("a check and an approval at the same time are ordered by when the session recorded them", () => {
  const steps: Action[] = [add(A), run(A, 0), check(C), approve(A)];
  let session = emptySession("ABCD2345", 0);
  for (const action of steps) {
    const result = reduce(session, action, 5000);
    assert.ok(result.ok);
    session = result.session;
  }
  assert.equal(deriveStatus(session), "approved");
  const refused = reduce(session, check(C), 5000);
  assert.ok(refused.ok);
  assert.equal(deriveStatus(refused.session), "void");
});
