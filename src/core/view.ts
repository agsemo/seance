import { shortHash } from "../../web/hash.js";
import { isCovered } from "./coverage.ts";
import { checkAfterNewestApproval, deriveStatus, failingCommandOnLatest, latestVersion } from "./status.ts";
import type { DerivedStatus, Session, SessionView } from "./types.ts";

const HUNK_HEADER = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/;

/**
 * Counts files and added and removed lines in a unified diff. Hunk headers
 * give the line counts, so a content line such as "+++x" or "---" inside a
 * hunk is counted as a line, never mistaken for a file header.
 */
function summariseDiff(diff: string): SessionView["shared"] {
  let fileCount = 0;
  let addedLines = 0;
  let removedLines = 0;
  let oldLeft = 0;
  let newLeft = 0;

  for (const line of diff.split("\n")) {
    if (oldLeft > 0 || newLeft > 0) {
      if (line.startsWith("+")) {
        addedLines += 1;
        newLeft -= 1;
      } else if (line.startsWith("-")) {
        removedLines += 1;
        oldLeft -= 1;
      } else if (line.startsWith(" ") || line === "") {
        oldLeft -= 1;
        newLeft -= 1;
      }
      continue;
    }
    if (line.startsWith("diff --git ")) {
      fileCount += 1;
      continue;
    }
    const hunk = HUNK_HEADER.exec(line);
    if (hunk !== null) {
      oldLeft = Number(hunk[1] ?? "1");
      newLeft = Number(hunk[2] ?? "1");
    }
  }
  return { fileCount, addedLines, removedLines };
}

function coveredVersion(session: Session): SessionView["coveredVersion"] {
  const approval = session.approvals.at(-1);
  if (approval === undefined) return null;
  const version = session.versions.find((candidate) => candidate.hash === approval.hash);
  return version === undefined ? null : { number: version.number, shortHash: shortHash(version.hash) };
}

/**
 * The hash the author is pushing when the status is void: an uncovered gate check
 * recorded after the newest approval first, else the latest version.
 */
function pushingHash(session: Session): string | null {
  const check = checkAfterNewestApproval(session);
  if (check !== null && !isCovered(session, check)) return check;
  return latestVersion(session)?.hash ?? null;
}

/**
 * Short hashes for two different hashes shown side by side. Normally 8
 * characters each; if they share those 8, both grow until they differ, so the
 * page never shows two equal short hashes for different code.
 */
function distinctShortHashes(left: string, right: string): [string, string] {
  let length = shortHash(left).length;
  while (length < Math.max(left.length, right.length) && left.slice(0, length) === right.slice(0, length)) length += 1;
  return [left.slice(0, length), right.slice(0, length)];
}

/** Longest command, in characters, that the Fails sentence quotes before cutting it. */
const SENTENCE_COMMAND_LIMIT = 60;

/**
 * The command as the Fails sentence quotes it: in full up to 60 characters,
 * else the first 60 and "…". Counts code points, so a surrogate pair is never
 * split. The timeline row keeps the full command.
 */
function quotedCommand(command: string): string {
  const characters = Array.from(command);
  if (characters.length <= SENTENCE_COMMAND_LIMIT) return command;
  return `${characters.slice(0, SENTENCE_COMMAND_LIMIT).join("")}…`;
}

function statusSentence(session: Session, status: DerivedStatus): string {
  const latest = latestVersion(session);
  if (latest === undefined) return "Waiting. Nothing has been shared yet.";
  const latestLabel = `version ${latest.number} (${shortHash(latest.hash)})`;

  switch (status) {
    case "void": {
      const approved = session.approvals.at(-1);
      const pushing = pushingHash(session);
      if (approved === undefined || pushing === null) return "Void. The code changed after approval.";
      const [approvedShort, pushingShort] = distinctShortHashes(approved.hash, pushing);
      return `Void. The code changed after approval: approval covers ${approvedShort}, the author is pushing ${pushingShort}.`;
    }
    case "approved":
      return `Approved. Covers version ${latest.number} (${shortHash(latest.hash)}).`;
    case "fails":
      return `Fails. The command '${quotedCommand(failingCommandOnLatest(session) ?? "")}' failed on ${latestLabel}.`;
    case "waiting": {
      const runs = session.runs.filter((run) => run.hash === latest.hash);
      if (runs.length === 0) return `Waiting. ${capitalise(latestLabel)} has no run yet.`;
      return `Waiting. ${capitalise(latestLabel)} has passing runs and no approval yet.`;
    }
  }
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function timeline(session: Session): SessionView["timeline"] {
  // Runs and run events are appended together by the reducer, so the n-th run
  // event belongs to the n-th run record.
  let runIndex = 0;
  return session.events.map((event) => {
    const row = {
      kind: event.kind,
      versionNumber: event.versionNumber,
      shortHash: event.hash === null ? null : shortHash(event.hash),
      at: event.at,
      detail: event.detail,
    };
    if (event.kind !== "run_failed" && event.kind !== "run_passed") return row;
    const run = session.runs[runIndex];
    runIndex += 1;
    if (run === undefined) return row;
    return { ...row, command: run.command, exitCode: run.exitCode, outputTail: run.outputTail };
  });
}

/**
 * The view of a session that may leave the relay. It is built field by field,
 * so tokens and the pairing code can never be in it.
 */
export function toPublicView(session: Session, packageVersion: string): SessionView {
  const status = deriveStatus(session);
  const latest = latestVersion(session);
  return {
    id: session.id,
    ...(session.messages ? { messages: session.messages.map(message => ({ ...message })) } : {}),
    status,
    statusSentence: statusSentence(session, status),
    authorAgent: session.authorAgent,
    reviewerAgent: session.reviewerAgent,
    shared: summariseDiff(latest?.diff ?? ""),
    versions: session.versions.map((version) => ({
      number: version.number,
      base: version.base,
      shortHash: shortHash(version.hash),
      hash: version.hash,
      requirement: version.requirement,
      diff: version.diff,
      createdAt: version.createdAt,
    })),
    coveredVersion: coveredVersion(session),
    timeline: timeline(session),
    version: packageVersion,
  };
}
