import type { Session } from "./types.ts";

/**
 * True if and only if an Approval names exactly `hash` (full 64-character compare).
 * This is a lookup over records: nothing is ever marked invalid or carried over.
 */
export function isCovered(session: Session, hash: string): boolean {
  return session.approvals.some((approval) => approval.hash === hash);
}
