import { isCovered } from "./coverage.ts";
import { normalisePairingCode } from "./pairing.ts";
import { latestVersion, unresolvedFailure } from "./status.ts";
import type { Action, Event, ReduceResult, Refusal, RefusalCode, Role, Session } from "./types.ts";

/** A pairing code redeems only within 30 minutes of its creation. */
const PAIRING_LIFETIME_MS = 30 * 60 * 1000;

function refuse(code: RefusalCode, reason: string, next: string): ReduceResult {
  const refusal: Refusal = { reason, next, code };
  return { ok: false, refusal };
}

function wrongRole(needed: Role): ReduceResult {
  return refuse(
    "wrong_role",
    `Only the ${needed}'s token can do this.`,
    `Run this from the ${needed}'s clone.`,
  );
}

/** Appends the one Event of an accepted action and stamps the write time. */
function accept(session: Session, event: Event): ReduceResult {
  return {
    ok: true,
    session: { ...session, lastActivityAt: event.at, events: [...session.events, event] },
    event,
  };
}

function versionNumberOf(session: Session, hash: string): number | null {
  return session.versions.find((version) => version.hash === hash)?.number ?? null;
}

/** Compares two strings without stopping at the first difference. */
function sameCode(presented: string, stored: string): boolean {
  let difference = presented.length ^ stored.length;
  const length = Math.max(presented.length, stored.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (presented.charCodeAt(index) | 0) ^ (stored.charCodeAt(index) | 0);
  }
  return difference === 0;
}

/**
 * Applies one action. On success returns a new Session and the one Event it
 * appended; on refusal returns the Refusal and the input is left as it was.
 * The input Session is never mutated. `now` is the current time in milliseconds.
 */
export function reduce(session: Session, action: Action, now: number): ReduceResult {
  switch (action.type) {
    case "add_version": {
      if (action.role !== "author") return wrongRole("author");
      const existing = session.versions.find((version) => version.hash === action.hash);
      if (existing !== undefined) {
        return refuse(
          "duplicate_version",
          `That change is already version ${existing.number}; nothing changed.`,
          "Make a change, then share again.",
        );
      }
      const number = (latestVersion(session)?.number ?? 0) + 1;
      const version = {
        number,
        base: action.base,
        diff: action.diff,
        hash: action.hash,
        createdAt: now,
        requirement: action.requirement,
      };
      return accept(
        { ...session, versions: [...session.versions, version] },
        { kind: "version_shared", versionNumber: number, hash: action.hash, at: now, detail: `Version ${number} shared by the author.` },
      );
    }

    case "redeem_pairing": {
      if (action.role !== "reviewer") return wrongRole("reviewer");
      if (!sameCode(normalisePairingCode(action.pairingCode), normalisePairingCode(session.pairingCode))) {
        return refuse(
          "pairing_mismatch",
          "That pairing code does not match this session.",
          "Check the code with the author and try again.",
        );
      }
      if (session.pairingRedeemed) {
        return refuse("pairing_reused", "Pairing code already used.", "Ask the author for a new session.");
      }
      if (now - session.pairingCreatedAt > PAIRING_LIFETIME_MS) {
        return refuse("pairing_expired", "Pairing code expired.", "Ask the author for a new session.");
      }
      const latest = latestVersion(session);
      return accept(
        {
          ...session,
          pairingRedeemed: true,
          reviewerToken: action.reviewerToken,
          reviewerAgent: action.reviewerAgent,
        },
        {
          kind: "reviewer_joined",
          versionNumber: latest?.number ?? null,
          hash: latest?.hash ?? null,
          at: now,
          detail: "The reviewer joined.",
        },
      );
    }

    case "post_run": {
      if (action.role !== "reviewer") return wrongRole("reviewer");
      const number = versionNumberOf(session, action.hash);
      if (number === null) {
        return refuse("unknown_version", "No version has that hash.", "Fetch the latest version, then run again.");
      }
      const pass = action.exitCode === 0;
      const run = {
        hash: action.hash,
        command: action.command,
        exitCode: action.exitCode,
        pass,
        durationMs: action.durationMs,
        outputTail: action.outputTail,
        createdAt: now,
      };
      return accept(
        { ...session, runs: [...session.runs, run] },
        {
          kind: pass ? "run_passed" : "run_failed",
          versionNumber: number,
          hash: action.hash,
          at: now,
          detail: pass
            ? `The command passed on version ${number}.`
            : `The command failed on version ${number} with exit code ${action.exitCode}.`,
        },
      );
    }

    case "post_approval": {
      if (action.role !== "reviewer") return wrongRole("reviewer");
      const latest = latestVersion(session);
      if (latest === undefined || action.hash !== latest.hash) {
        return refuse(
          "not_latest_version",
          "That hash is not the latest version.",
          "Fetch the latest version before approving.",
        );
      }
      const failing = unresolvedFailure(session);
      if (failing !== null) {
        return refuse(
          "unresolved_failure",
          `Command '${failing}' failed and has no passing run on the latest version.`,
          "Wait for a fix and a passing run.",
        );
      }
      if (!session.runs.some((run) => run.hash === latest.hash && run.pass)) {
        return refuse("no_passing_run", "The latest version has no passing run.", "Run the command, then approve.");
      }
      const approval = { hash: action.hash, note: action.note, createdAt: now };
      return accept(
        { ...session, approvals: [...session.approvals, approval] },
        {
          kind: "approved",
          versionNumber: latest.number,
          hash: action.hash,
          at: now,
          detail: `Version ${latest.number} approved by the reviewer.`,
        },
      );
    }

    case "post_gate_check": {
      if (action.role !== "author") return wrongRole("author");
      const covered = isCovered(session, action.hash);
      const check = { hash: action.hash, covered, createdAt: now };
      return accept(
        { ...session, gateChecks: [...session.gateChecks, check] },
        {
          kind: covered ? "check_allowed" : "check_refused",
          versionNumber: versionNumberOf(session, action.hash),
          hash: action.hash,
          at: now,
          detail: covered
            ? "Push check allowed: an approval covers this code."
            : "Push check refused: no approval covers this code.",
        },
      );
    }
  }
}
