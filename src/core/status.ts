import { isCovered } from "./coverage.ts";
import type { DerivedStatus, RunRecord, Session, Version } from "./types.ts";

/** The Version with the highest number, or undefined while the session has none. */
export function latestVersion(session: Session): Version | undefined {
  let latest: Version | undefined;
  for (const version of session.versions) {
    if (latest === undefined || version.number > latest.number) latest = version;
  }
  return latest;
}

/** The newest run of each command on one hash, in order of each command's first run. */
function newestRunPerCommand(session: Session, hash: string): Map<string, RunRecord> {
  const newest = new Map<string, RunRecord>();
  for (const run of session.runs) {
    if (run.hash === hash) newest.set(run.command, run);
  }
  return newest;
}

/**
 * A command whose newest run on the Latest_Version fails, or null.
 * This is the `unresolvedFail` condition of the status truth table.
 */
export function failingCommandOnLatest(session: Session): string | null {
  const latest = latestVersion(session);
  if (latest === undefined) return null;
  for (const [command, run] of newestRunPerCommand(session, latest.hash)) {
    if (!run.pass) return command;
  }
  return null;
}

/**
 * The Unresolved_Failure the reducer checks before an Approval: a command that
 * failed on any Version and whose newest run on the Latest_Version is not a pass
 * (no run there at all, or a run that failed again). Returns that command, or null.
 */
export function unresolvedFailure(session: Session): string | null {
  const latest = latestVersion(session);
  if (latest === undefined) return null;
  const onLatest = newestRunPerCommand(session, latest.hash);
  for (const run of session.runs) {
    if (!run.pass && onLatest.get(run.command)?.pass !== true) return run.command;
  }
  return null;
}

/**
 * The hash of the most recent Gate_Check recorded after the newest Approval, or
 * null when there is no Approval or no check after it. "After" is the order in
 * which the session recorded the two (its event list), never their clock times.
 */
export function checkAfterNewestApproval(session: Session): string | null {
  let hash: string | null = null;
  for (const event of session.events) {
    if (event.kind === "approved") hash = null;
    else if (event.kind === "check_allowed" || event.kind === "check_refused") hash = event.hash;
  }
  return session.approvals.length === 0 ? null : hash;
}

/**
 * The Derived_Status, computed from the records on every read. First match wins:
 * 1. void: an Approval exists and either the Latest_Version is not covered or
 *    the most recent Gate_Check recorded after the newest Approval names a hash
 *    that is not covered;
 * 2. approved: the Latest_Version is covered;
 * 3. fails: a command's newest run on the Latest_Version failed;
 * 4. waiting: anything else.
 */
export function deriveStatus(session: Session): DerivedStatus {
  const latest = latestVersion(session);
  const latestCovered = latest !== undefined && isCovered(session, latest.hash);
  const lastCheck = checkAfterNewestApproval(session);
  const recentCheckUncovered = lastCheck !== null && !isCovered(session, lastCheck);

  if (session.approvals.length > 0 && (!latestCovered || recentCheckUncovered)) return "void";
  if (latestCovered) return "approved";
  if (failingCommandOnLatest(session) !== null) return "fails";
  return "waiting";
}
