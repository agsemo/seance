import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { isCovered } from "../src/core/coverage.ts";
import type { Session } from "../src/core/types.ts";
import { hashArb, RUNS, runScenario, scenarioArb } from "./helpers/arbitraries.ts";

/** Every hash the session mentions, plus look-alikes that share an 8-character prefix. */
function probes(session: Session, extra: string): string[] {
  const named = [
    ...session.versions.map((version) => version.hash),
    ...session.approvals.map((approval) => approval.hash),
    ...session.gateChecks.map((check) => check.hash),
    ...session.runs.map((run) => run.hash),
    extra,
  ];
  const lookAlikes = named.flatMap((hash) => [
    `${hash.slice(0, 8)}${extra.slice(8)}`,
    `${hash.slice(0, 63)}${hash.endsWith("0") ? "1" : "0"}`,
    hash.slice(0, 8),
    hash.toUpperCase(),
    `${hash} `,
  ]);
  return [...named, ...lookAlikes];
}

test("Feature: push-gate, Property 5: coverage is exact-match only", () => {
  fc.assert(
    fc.property(scenarioArb, hashArb, (scenario, extra) => {
      runScenario(scenario, ({ after }) => {
        const approved = new Set(after.approvals.map((approval) => approval.hash));
        for (const hash of probes(after, extra)) {
          assert.equal(isCovered(after, hash), approved.has(hash), `hash ${hash}`);
        }
      });
    }),
    { numRuns: RUNS },
  );
});

test("Feature: push-gate, Property 6: a new version is not covered until approved", () => {
  fc.assert(
    fc.property(scenarioArb, (scenario) => {
      // Hashes of versions added while no approval named them, and not yet approved since.
      const pending = new Set<string>();
      runScenario(scenario, ({ before, action, result, after }) => {
        if (result.ok && action.type === "add_version" && !before.approvals.some((a) => a.hash === action.hash)) {
          pending.add(action.hash);
        }
        if (result.ok && action.type === "post_approval") pending.delete(action.hash);
        for (const hash of pending) assert.equal(isCovered(after, hash), false, `pending ${hash}`);
      });
    }),
    { numRuns: RUNS },
  );
});

const ALLOWED_KEYS = {
  session: [
    "id",
    "authorToken",
    "reviewerToken",
    "pairingCode",
    "pairingCreatedAt",
    "pairingRedeemed",
    "authorAgent",
    "reviewerAgent",
    "createdAt",
    "lastActivityAt",
    "versions",
    "runs",
    "approvals",
    "gateChecks",
    "events",
    "recorded",
  ],
  version: ["number", "base", "diff", "hash", "createdAt", "requirement"],
  run: ["hash", "command", "exitCode", "pass", "durationMs", "outputTail", "createdAt"],
  approval: ["hash", "note", "createdAt"],
  gateCheck: ["hash", "covered", "createdAt"],
  event: ["kind", "versionNumber", "hash", "at", "detail"],
};

function assertKeys(record: object, allowed: string[], label: string): void {
  assert.deepEqual(Object.keys(record).sort(), [...allowed].sort(), label);
}

test("Feature: push-gate, Property 14: no stored approved or invalid state", () => {
  fc.assert(
    fc.property(scenarioArb, (scenario) => {
      runScenario(scenario, ({ after }) => {
        assertKeys(after, ALLOWED_KEYS.session, "session");
        for (const version of after.versions) assertKeys(version, ALLOWED_KEYS.version, "version");
        for (const run of after.runs) assertKeys(run, ALLOWED_KEYS.run, "run");
        for (const approval of after.approvals) assertKeys(approval, ALLOWED_KEYS.approval, "approval");
        for (const check of after.gateChecks) assertKeys(check, ALLOWED_KEYS.gateCheck, "gate check");
        for (const event of after.events) assertKeys(event, ALLOWED_KEYS.event, "event");
      });
    }),
    { numRuns: RUNS },
  );
});
