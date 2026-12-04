import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { normalisePairingCode } from "../src/core/pairing.ts";
import { reduce } from "../src/core/reducer.ts";
import type { Action, Session } from "../src/core/types.ts";
import {
  emptySession,
  pairingCodeArb,
  present,
  presentationArb,
  RUNS,
  runScenario,
  scenarioArb,
} from "./helpers/arbitraries.ts";

const THIRTY_MINUTES = 30 * 60 * 1000;

function redeem(pairingCode: string, role: Action["role"] = "reviewer"): Action {
  return { type: "redeem_pairing", role, pairingCode, reviewerToken: "reviewer-token", reviewerAgent: "reviewer-agent" };
}

function opened(code: string, createdAt: number): Session {
  const result = reduce(
    emptySession(code, createdAt),
    { type: "add_version", role: "author", base: "1".repeat(40), diff: "+x\n", hash: "a".repeat(64), requirement: "r" },
    createdAt,
  );
  assert.ok(result.ok);
  return result.session;
}

test("Feature: push-gate, Property 10: normalisation removes dashes and upper-cases letters", () => {
  fc.assert(
    fc.property(fc.string({ maxLength: 20 }), (text) => {
      const normal = normalisePairingCode(text);
      assert.equal(normal.includes("-"), false);
      assert.equal(normal, text.split("-").join("").toUpperCase());
      assert.equal(normalisePairingCode(normal), normal, "idempotent");
    }),
    { numRuns: RUNS },
  );
  fc.assert(
    fc.property(pairingCodeArb, presentationArb, (code, presentation) => {
      assert.equal(normalisePairingCode(present(code, presentation)), code);
    }),
    { numRuns: RUNS },
  );
});

test("Feature: push-gate, Property 10: a pairing code redeems once, in any case, with or without the dash", () => {
  fc.assert(
    fc.property(
      pairingCodeArb,
      presentationArb,
      fc.array(fc.tuple(presentationArb, fc.integer({ min: 0, max: THIRTY_MINUTES })), { minLength: 1, maxLength: 10 }),
      fc.integer({ min: 0, max: THIRTY_MINUTES }),
      (code, first, later, firstDelay) => {
        const createdAt = 1_000_000;
        const result = reduce(opened(code, createdAt), redeem(present(code, first)), createdAt + firstDelay);
        assert.ok(result.ok, "the first presentation within 30 minutes redeems");
        assert.equal(result.session.pairingRedeemed, true);
        assert.equal(result.event.kind, "reviewer_joined");
        for (const [presentation, delay] of later) {
          const again = reduce(result.session, redeem(present(code, presentation)), createdAt + delay);
          assert.equal(again.ok, false);
          if (!again.ok) assert.equal(again.refusal.code, "pairing_reused");
        }
      },
    ),
    { numRuns: RUNS },
  );
});

test("Feature: push-gate, Property 10: in random sequences a code never redeems twice", () => {
  fc.assert(
    fc.property(scenarioArb, (scenario) => {
      let redemptions = 0;
      runScenario(scenario, ({ before, action, result, now }) => {
        if (action.type !== "redeem_pairing" || !result.ok) return;
        redemptions += 1;
        assert.equal(before.pairingRedeemed, false);
        assert.equal(normalisePairingCode(action.pairingCode), before.pairingCode);
        assert.ok(now - before.pairingCreatedAt <= THIRTY_MINUTES);
      });
      assert.ok(redemptions <= 1);
    }),
    { numRuns: RUNS },
  );
});

test("a code redeems up to exactly 30 minutes after creation and not one millisecond later", () => {
  const code = "ABCD2345";
  assert.equal(reduce(opened(code, 0), redeem("abcd-2345"), THIRTY_MINUTES).ok, true);
  const late = reduce(opened(code, 0), redeem("ABCD2345"), THIRTY_MINUTES + 1);
  assert.equal(late.ok, false);
  if (!late.ok) assert.equal(late.refusal.code, "pairing_expired");
});

test("a wrong code and a wrong role are refused without redeeming", () => {
  const session = opened("ABCD2345", 0);
  const wrong = reduce(session, redeem("ABCD2346"), 1);
  assert.equal(wrong.ok, false);
  if (!wrong.ok) assert.equal(wrong.refusal.code, "pairing_mismatch");
  const author = reduce(session, redeem("ABCD2345", "author"), 1);
  assert.equal(author.ok, false);
  if (!author.ok) assert.equal(author.refusal.code, "wrong_role");
  assert.equal(session.pairingRedeemed, false);
});
