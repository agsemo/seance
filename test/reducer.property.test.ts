import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import type { Action, RefusalCode, Session, Version } from "../src/core/types.ts";
import { RUNS, runScenario, scenarioArb, type Step } from "./helpers/arbitraries.ts";

// The checks below recompute what they need from the records, without the Core's helpers.

function latestOf(session: Session): Version | undefined {
  return [...session.versions].sort((a, b) => b.number - a.number)[0];
}

/** Glossary Unresolved_Failure: failed on any version, no passing run on the latest version. */
function glossaryUnresolved(session: Session): string[] {
  const latest = latestOf(session);
  if (latest === undefined) return [];
  const failed = new Set(session.runs.filter((run) => !run.pass).map((run) => run.command));
  return [...failed].filter(
    (command) => !session.runs.some((run) => run.hash === latest.hash && run.command === command && run.pass),
  );
}

/** A command whose newest run on the latest version failed (the status "fails" condition). */
function failingOnLatest(session: Session): string[] {
  const latest = latestOf(session);
  if (latest === undefined) return [];
  const newest = new Map<string, boolean>();
  for (const run of session.runs) if (run.hash === latest.hash) newest.set(run.command, run.pass);
  return [...newest].filter(([, pass]) => !pass).map(([command]) => command);
}

const AUTHOR_ACTIONS = new Set<Action["type"]>(["add_version", "post_gate_check"]);

function check(property: (step: Step) => void): void {
  fc.assert(
    fc.property(scenarioArb, (scenario) => {
      runScenario(scenario, property);
    }),
    { numRuns: RUNS },
  );
}

test("Feature: push-gate, Property 7: approvals only for the latest version", () => {
  check(({ before, action, result }) => {
    if (action.type !== "post_approval") return;
    const latest = latestOf(before);
    if (result.ok) assert.equal(action.hash, latest?.hash);
    else if (latest === undefined || action.hash !== latest.hash) {
      if (action.role === "reviewer") assert.equal(result.refusal.code, "not_latest_version");
    }
  });
});

test("Feature: push-gate, Property 8: no approval over an unresolved failure or without a passing run", () => {
  check(({ before, action, result }) => {
    if (action.type !== "post_approval") return;
    const latest = latestOf(before);
    const passingOnLatest = before.runs.some((run) => run.hash === latest?.hash && run.pass);
    const unresolved = glossaryUnresolved(before);
    const failing = failingOnLatest(before);

    if (result.ok) {
      assert.deepEqual(unresolved, [], "accepted over an unresolved failure");
      assert.deepEqual(failing, [], "accepted while the latest version fails");
      assert.ok(passingOnLatest, "accepted without a passing run");
      return;
    }
    if (result.refusal.code === "unresolved_failure") {
      const named = /^Command '(.*)' failed and has no passing run on the latest version\.$/.exec(result.refusal.reason)?.[1];
      assert.ok(named !== undefined, "the refusal names the command");
      assert.ok(before.runs.some((run) => run.command === named && !run.pass), "the named command failed");
    }
    // Nothing else stands in the way: a correct approval must not be refused.
    if (action.role === "reviewer" && action.hash === latest?.hash) {
      if (unresolved.length > 0) assert.equal(result.refusal.code, "unresolved_failure");
      else if (!passingOnLatest) assert.match(result.refusal.code, /^(unresolved_failure|no_passing_run)$/);
      else assert.equal(result.refusal.code, "unresolved_failure", "only a failure re-run after the pass may refuse it");
    }
  });
});

test("Feature: push-gate, Property 9: roles cannot cross", () => {
  check(({ action, result }) => {
    const needed = AUTHOR_ACTIONS.has(action.type) ? "author" : "reviewer";
    if (result.ok) assert.equal(action.role, needed, `${action.type} accepted for the ${action.role}`);
    else if (action.role !== needed) assert.equal(result.refusal.code, "wrong_role");
  });
});

test("Feature: push-gate, Property 12: a run record must name a known version", () => {
  check(({ before, action, result }) => {
    if (action.type !== "post_run") return;
    const known = before.versions.some((version) => version.hash === action.hash);
    if (result.ok) assert.ok(known, "run accepted for a hash no version has");
    else if (action.role === "reviewer") {
      assert.equal(known, false);
      assert.equal(result.refusal.code, "unknown_version");
    }
  });
});

const LISTS = ["versions", "runs", "approvals", "gateChecks"] as const;
const GROWS: Record<Action["type"], (typeof LISTS)[number] | null> = {
  add_version: "versions",
  post_run: "runs",
  post_approval: "approvals",
  post_gate_check: "gateChecks",
  redeem_pairing: null,
};

test("Feature: push-gate, Property 13: invalid actions leave the session unchanged", () => {
  check(({ before, input, action, result, after, now }) => {
    // The input is never mutated, whether the action is accepted or refused.
    assert.deepEqual(input, before);
    if (!result.ok) {
      assert.equal(after, input);
      assert.ok(result.refusal.reason.length > 0 && result.refusal.next.length > 0);
      return;
    }
    const next = result.session;
    assert.notEqual(next, input, "an accepted action returns a new session");
    assert.equal(next.events.length, before.events.length + 1, "exactly one event");
    assert.deepEqual(next.events.at(-1), result.event);
    assert.deepEqual(next.events.slice(0, -1), before.events);
    assert.equal(result.event.at, now);
    assert.equal(next.lastActivityAt, now);
    for (const list of LISTS) {
      const grows = GROWS[action.type] === list;
      assert.equal(next[list].length, before[list].length + (grows ? 1 : 0), list);
      assert.deepEqual(next[list].slice(0, before[list].length), before[list], `${list} is append-only`);
    }
  });
});

test("the generator reaches every refusal and every accepted action", () => {
  const refusals = new Set<RefusalCode>();
  const accepted = new Set<Action["type"]>();
  for (const scenario of fc.sample(scenarioArb, { numRuns: RUNS, seed: 1 })) {
    runScenario(scenario, ({ action, result }) => {
      if (result.ok) accepted.add(action.type);
      else refusals.add(result.refusal.code);
    });
  }
  // "limit" is decided by the relay's store, not the reducer.
  const expected: RefusalCode[] = [
    "wrong_role",
    "not_latest_version",
    "unresolved_failure",
    "no_passing_run",
    "unknown_version",
    "duplicate_version",
    "pairing_mismatch",
    "pairing_reused",
    "pairing_expired",
  ];
  assert.deepEqual([...refusals].sort(), expected.sort());
  assert.deepEqual([...accepted].sort(), ["add_version", "post_approval", "post_gate_check", "post_run", "redeem_pairing"]);
});
