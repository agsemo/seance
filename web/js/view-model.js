// Pure functions: session JSON from the relay in, a view model for the renderer out.
// No DOM, no network, no approval rules. The status and its sentence come from the relay as sent.

/**
 * @typedef {"waiting" | "fails" | "approved" | "void"} Status
 * @typedef {"version_shared" | "reviewer_joined" | "run_failed" | "run_passed" | "approved" | "check_allowed" | "check_refused" | "refusal" | "other"} EventKind
 *   "other" stands for a kind this page does not know; the row still shows the relay's detail.
 *
 * @typedef {object} ViewVersion
 * @property {number} number
 * @property {string} base
 * @property {string} shortHash
 * @property {string} hash
 * @property {string} requirement
 * @property {string} diff
 * @property {number} createdAt
 *
 * @typedef {object} ViewRow
 * @property {EventKind} kind
 * @property {number | null} versionNumber
 * @property {string | null} shortHash
 * @property {number} at
 * @property {string} detail
 * @property {string} [command]
 * @property {number} [exitCode]
 * @property {string} [outputTail]
 *
 * @typedef {{id: number, role: string, text: string, createdAt: number}} ChatMessage
 *
 * @typedef {object} SessionView  The design's SessionView, as GET /api/sessions/:id returns it.
 * @property {ChatMessage[]} [messages]
 * @property {string} id
 * @property {Status} status
 * @property {string} statusSentence
 * @property {string} authorAgent
 * @property {string | null} reviewerAgent
 * @property {{ fileCount: number, addedLines: number, removedLines: number }} shared
 * @property {ViewVersion[]} versions
 * @property {{ number: number, shortHash: string } | null} coveredVersion
 * @property {ViewRow[]} timeline
 *
 * @typedef {"file" | "hunk" | "add" | "del" | "ctx" | "meta"} DiffLineKind
 * @typedef {{ kind: DiffLineKind, text: string }} DiffLine
 *
 * @typedef {object} VersionModel
 * @property {number} number
 * @property {string} heading
 * @property {string} shortHash
 * @property {string} base
 * @property {string} requirement
 * @property {number} colour
 * @property {boolean} latest
 * @property {boolean} covered
 * @property {string} summary
 * @property {DiffLine[]} lines
 *
 * @typedef {object} RowModel
 * @property {EventKind} kind
 * @property {string} title
 * @property {string} detail
 * @property {string} iso
 * @property {string} time
 * @property {string} versionLabel
 * @property {number | null} colour
 * @property {string} shortHash
 * @property {{ command: string, exitCode: number | null, outputTail: string, reportedBy: string } | null} run
 *
 * @typedef {object} SessionModel
 * @property {ChatMessage[]} messages
 * @property {Status} status
 * @property {string} stampWord
 * @property {string} sentence
 * @property {{ covered: string, pushing: string } | null} voidPair
 * @property {{ role: string, agent: string }[]} parties
 * @property {string} sharedSummary
 * @property {VersionModel[]} versions
 * @property {RowModel[]} timeline
 */

/** Number of distinct version colours in the stylesheet (classes v-1 to v-6). */
export const VERSION_COLOURS = 6;

export const NOTHING_ELSE = "Only the selected diff and requirement are shared as code.";
export const REPORTED_BY = "reported by the reviewer's machine";

/** @type {Record<Status, string>} */
const STAMP_WORDS = { waiting: "Waiting", fails: "Fails", approved: "Approved", void: "Void" };

const EVENT_KINDS = [
  "version_shared",
  "reviewer_joined",
  "run_failed",
  "run_passed",
  "approved",
  "check_allowed",
  "check_refused",
  "refusal",
];

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * @param {string} field
 * @returns {Error}
 */
function shapeError(field) {
  return new Error(
    `The relay sent a session this page cannot read (field "${field}"). Reload the page; if it stays, the relay and the page are different versions.`,
  );
}

/**
 * @param {Record<string, unknown>} obj
 * @param {string} key
 * @param {string} path
 */
function str(obj, key, path) {
  const value = obj[key];
  if (typeof value !== "string") throw shapeError(path + key);
  return value;
}

/**
 * @param {Record<string, unknown>} obj
 * @param {string} key
 * @param {string} path
 */
function num(obj, key, path) {
  const value = obj[key];
  if (typeof value !== "number" || !Number.isFinite(value)) throw shapeError(path + key);
  return value;
}

/**
 * @param {Record<string, unknown>} obj
 * @param {string} key
 * @param {string} path
 */
function strOrNull(obj, key, path) {
  const value = obj[key];
  if (value === null) return null;
  if (typeof value !== "string") throw shapeError(path + key);
  return value;
}

/**
 * @param {Record<string, unknown>} obj
 * @param {string} key
 * @param {string} path
 */
function numOrNull(obj, key, path) {
  const value = obj[key];
  if (value === null) return null;
  return num(obj, key, path);
}

/**
 * Check the shape of a session view received from the relay and return it typed.
 * Throws an error that says what is wrong and what to do next.
 * @param {unknown} input
 * @returns {SessionView}
 */
export function parseSessionView(input) {
  if (!isRecord(input)) throw shapeError("(root)");
  const status = str(input, "status", "");
  if (!(status in STAMP_WORDS)) throw shapeError("status");
  const shared = input["shared"];
  if (!isRecord(shared)) throw shapeError("shared");
  const versions = input["versions"];
  if (!Array.isArray(versions)) throw shapeError("versions");
  const timeline = input["timeline"];
  if (!Array.isArray(timeline)) throw shapeError("timeline");
  const covered = input["coveredVersion"];
  if (covered !== null && !isRecord(covered)) throw shapeError("coveredVersion");

  return {
    messages: (Array.isArray(input["messages"]) ? input["messages"] : []).map((message, index) => {
      if (!isRecord(message)) throw shapeError("messages");
      const p = `messages[${index}].`;
      return { id: num(message, "id", p), role: str(message, "role", p), text: str(message, "text", p), createdAt: num(message, "createdAt", p) };
    }),
    id: str(input, "id", ""),
    status: /** @type {Status} */ (status),
    statusSentence: str(input, "statusSentence", ""),
    authorAgent: str(input, "authorAgent", ""),
    reviewerAgent: strOrNull(input, "reviewerAgent", ""),
    shared: {
      fileCount: num(shared, "fileCount", "shared."),
      addedLines: num(shared, "addedLines", "shared."),
      removedLines: num(shared, "removedLines", "shared."),
    },
    versions: versions.map((v, i) => {
      const p = `versions[${i}].`;
      if (!isRecord(v)) throw shapeError(`versions[${i}]`);
      return {
        number: num(v, "number", p),
        base: str(v, "base", p),
        shortHash: str(v, "shortHash", p),
        hash: str(v, "hash", p),
        requirement: str(v, "requirement", p),
        diff: str(v, "diff", p),
        createdAt: num(v, "createdAt", p),
      };
    }),
    coveredVersion:
      covered === null
        ? null
        : { number: num(covered, "number", "coveredVersion."), shortHash: str(covered, "shortHash", "coveredVersion.") },
    timeline: timeline.map((r, i) => {
      const p = `timeline[${i}].`;
      if (!isRecord(r)) throw shapeError(`timeline[${i}]`);
      const kind = str(r, "kind", p);
      /** @type {ViewRow} */
      const row = {
        kind: EVENT_KINDS.includes(kind) ? /** @type {EventKind} */ (kind) : "other",
        versionNumber: numOrNull(r, "versionNumber", p),
        shortHash: strOrNull(r, "shortHash", p),
        at: num(r, "at", p),
        detail: str(r, "detail", p),
      };
      if (r["command"] !== undefined) row.command = str(r, "command", p);
      if (r["exitCode"] !== undefined) row.exitCode = num(r, "exitCode", p);
      if (r["outputTail"] !== undefined) row.outputTail = str(r, "outputTail", p);
      return row;
    }),
  };
}

/**
 * The colour slot (1 to VERSION_COLOURS) for a version number.
 * @param {number} versionNumber
 */
export function versionColour(versionNumber) {
  return ((Math.max(1, Math.trunc(versionNumber)) - 1) % VERSION_COLOURS) + 1;
}

/**
 * @param {number} n
 * @param {string} one
 * @param {string} many
 */
function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * "1 file, 11 lines (+9 −2)".
 * @param {number} files
 * @param {number} added
 * @param {number} removed
 */
export function changeSummary(files, added, removed) {
  return `${plural(files, "file", "files")}, ${plural(added + removed, "line", "lines")} (+${added} −${removed})`;
}

/**
 * Split a unified diff into lines and mark each one. The text of each line is kept exactly.
 * @param {string} diff
 * @returns {DiffLine[]}
 */
export function diffLines(diff) {
  const raw = diff.split("\n");
  if (raw.length > 0 && raw[raw.length - 1] === "") raw.pop();
  /** @type {DiffLine[]} */
  const lines = [];
  let inHunk = false;
  for (const text of raw) {
    /** @type {DiffLineKind} */
    let kind;
    if (text.startsWith("diff --git ")) {
      inHunk = false;
      kind = "file";
    } else if (text.startsWith("@@")) {
      inHunk = true;
      kind = "hunk";
    } else if (!inHunk) {
      kind = "file";
    } else if (text.startsWith("+")) {
      kind = "add";
    } else if (text.startsWith("-")) {
      kind = "del";
    } else if (text.startsWith("\\")) {
      kind = "meta";
    } else {
      kind = "ctx";
    }
    lines.push({ kind, text });
  }
  return lines;
}

/**
 * Count changed files and lines in a diff, for the per-version summary.
 * @param {DiffLine[]} lines
 */
function countLines(lines) {
  let files = 0;
  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.kind === "file" && line.text.startsWith("diff --git ")) files += 1;
    else if (line.kind === "add") added += 1;
    else if (line.kind === "del") removed += 1;
  }
  return changeSummary(files, added, removed);
}

/**
 * @param {ViewRow} row
 * @param {number | null} n
 */
function rowTitle(row, n) {
  const of = n === null ? "" : ` version ${n}`;
  switch (row.kind) {
    case "version_shared":
      return n === null ? "Version shared" : `Version ${n} shared`;
    case "reviewer_joined":
      return "Reviewer joined";
    case "run_failed":
      return row.exitCode === undefined ? `Run failed on${of}` : `Run failed on${of}, exit code ${row.exitCode}`;
    case "run_passed":
      return `Run passed on${of}, exit code 0`;
    case "approved":
      return `Approved${of}`;
    case "check_allowed":
      return "Push check allowed";
    case "check_refused":
      return "Push check refused";
    case "refusal":
      return "Refused";
    case "other":
      return "Recorded";
  }
}

/**
 * "14:02:11 UTC" style clock time, the same in every time zone.
 * @param {number} at
 */
function utcTime(at) {
  return new Date(at).toISOString().slice(11, 19);
}

/**
 * Turn a session view into what the renderer shows.
 * @param {SessionView} view
 * @returns {SessionModel}
 */
export function toSessionModel(view) {
  const latestNumber = view.versions.reduce((max, v) => Math.max(max, v.number), 0);
  const coveredNumber = view.coveredVersion === null ? null : view.coveredVersion.number;

  /** @param {string | null} shortHash */
  const numberForHash = (shortHash) => {
    const match = view.versions.find((v) => v.shortHash === shortHash);
    return match === undefined ? null : match.number;
  };

  const versions = [...view.versions]
    .sort((a, b) => a.number - b.number)
    .map((v) => {
      const lines = diffLines(v.diff);
      return {
        number: v.number,
        heading: `Version ${v.number}`,
        shortHash: v.shortHash,
        base: v.base,
        requirement: v.requirement,
        colour: versionColour(v.number),
        latest: v.number === latestNumber,
        covered: v.number === coveredNumber,
        summary: countLines(lines),
        lines,
      };
    });

  const timeline = [...view.timeline]
    .map((row, index) => ({ row, index }))
    .sort((a, b) => a.row.at - b.row.at || a.index - b.index)
    .map(({ row }) => {
      const n = row.versionNumber ?? numberForHash(row.shortHash);
      const isRun = row.kind === "run_failed" || row.kind === "run_passed";
      return {
        kind: row.kind,
        title: rowTitle(row, n),
        detail: row.detail,
        iso: new Date(row.at).toISOString(),
        time: utcTime(row.at),
        versionLabel: n !== null ? `Version ${n}` : row.shortHash !== null ? "Not shared" : "No version",
        colour: n === null ? null : versionColour(n),
        shortHash: row.shortHash ?? "no hash",
        run: isRun
          ? {
              command: row.command ?? "",
              exitCode: row.exitCode ?? null,
              outputTail: row.outputTail ?? "",
              reportedBy: REPORTED_BY,
            }
          : null,
      };
    });

  /** @type {{ covered: string, pushing: string } | null} */
  let voidPair = null;
  if (view.status === "void" && view.coveredVersion !== null) {
    // A refused gate check names the pushed hash only when it is the newest check and came after
    // the newest approval; an older refusal says nothing about the code pushed now.
    const lastApproved = timeline.findLastIndex((r) => r.kind === "approved");
    const lastCheck = timeline.findLastIndex((r) => r.kind === "check_allowed" || r.kind === "check_refused");
    const check = timeline[lastCheck];
    const latest = versions[versions.length - 1];
    const pushing =
      check !== undefined && check.kind === "check_refused" && lastCheck > lastApproved && check.shortHash !== "no hash"
        ? check.shortHash
        : latest === undefined
          ? null
          : latest.shortHash;
    if (pushing !== null && pushing !== view.coveredVersion.shortHash) voidPair = { covered: view.coveredVersion.shortHash, pushing };
  }

  return {
    messages: view.messages ?? [],
    status: view.status,
    stampWord: STAMP_WORDS[view.status],
    sentence: view.statusSentence,
    voidPair,
    parties: [
      { role: "Author", agent: view.authorAgent },
      { role: "Reviewer", agent: view.reviewerAgent ?? "Not joined yet" },
    ],
    sharedSummary: changeSummary(view.shared.fileCount, view.shared.addedLines, view.shared.removedLines),
    versions,
    timeline,
  };
}

/**
 * What the live region should say when the page moves from one view to the next,
 * or null when nothing a reader cares about changed.
 * @param {SessionModel | null} before
 * @param {SessionModel} after
 * @returns {string | null}
 */
export function announcement(before, after) {
  if (before === null) return after.sentence;
  if (after.messages.length > before.messages.length) return "New session message";
  if (before.status !== after.status) return `Status changed. ${after.sentence}`;
  if (after.timeline.length > before.timeline.length) {
    const last = after.timeline[after.timeline.length - 1];
    if (last !== undefined) return `New entry: ${last.title}, ${last.shortHash}.`;
  }
  return null;
}

/**
 * The label above a recorded session on the landing page. The date is the first
 * record in the session, in UTC so it reads the same everywhere.
 * @param {SessionView} view
 * @returns {string}
 */
export function recordingLabel(view) {
  const times = [...view.versions.map((v) => v.createdAt), ...view.timeline.map((r) => r.at)];
  const first = times.length === 0 ? null : Math.min(...times);
  const date =
    first === null
      ? "an unknown date"
      : new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(
          new Date(first),
        );
  return `Recorded on ${date} by one developer: two clones, two different agents`;
}
