// The session component: renders a SessionModel into elements. Used by the receipt page
// and by the landing page for the recorded session. Text goes in through textContent only.

import { el } from "./dom.js";
import { NOTHING_ELSE } from "./view-model.js";

/**
 * @typedef {import("./view-model.js").SessionModel} SessionModel
 * @typedef {import("./view-model.js").VersionModel} VersionModel
 * @typedef {import("./view-model.js").RowModel} RowModel
 * @typedef {import("./view-model.js").DiffLine} DiffLine
 */

/** @typedef {"h2" | "h3"} StampTag */
/** @typedef {"h3" | "h4"} BlockTag */

/**
 * The status stamp. Each status has its own shape; the word carries the state.
 * @param {SessionModel} model
 * @param {string} headingId
 * @param {StampTag} tag
 */
function stamp(model, headingId, tag) {
  const word = el("span", { class: "stamp__word" }, model.stampWord);
  const pair =
    model.voidPair === null
      ? null
      : el(
          "span",
          { class: "stamp__pair" },
          el("span", { class: "stamp__hash" }, el("span", { class: "stamp__label" }, "approved "), el("code", {}, model.voidPair.covered)),
          el("span", { class: "stamp__hash" }, el("span", { class: "stamp__label" }, "pushing "), el("code", {}, model.voidPair.pushing)),
        );
  return el(
    "div",
    { class: "status" },
    el(tag, { class: `stamp stamp--${model.status}`, attrs: { id: headingId } }, word, pair),
    el("p", { class: "status__sentence" }, model.sentence),
  );
}

/**
 * @param {SessionModel} model
 */
function parties(model) {
  return el(
    "dl",
    { class: "parties" },
    ...model.parties.map((p) => el("div", { class: "parties__row" }, el("dt", {}, p.role), el("dd", {}, p.agent))),
  );
}

/**
 * @param {DiffLine[]} lines
 * @param {string} label
 */
function diffBlock(lines, label) {
  return el(
    "pre",
    { class: "diff", attrs: { tabindex: "0", "aria-label": label } },
    el("code", {}, ...lines.map((line) => el("span", { class: `diff__line diff__line--${line.kind}` }, line.text, "\n"))),
  );
}

/**
 * @param {number | null} colour
 * @param {string} label
 * @param {string} shortHash
 */
function versionTag(colour, label, shortHash) {
  return el(
    "span",
    { class: colour === null ? "vtag vtag--none" : `vtag v-${colour}` },
    el("span", { class: "vtag__label" }, label),
    el("code", { class: "vtag__hash" }, shortHash),
  );
}

/**
 * @param {VersionModel} version
 * @param {string} keyPrefix
 */
function versionBlock(version, keyPrefix) {
  const notes = [version.latest ? "latest" : null, version.covered ? "covered by the approval" : null].filter(
    (n) => n !== null,
  );
  const summary = el(
    "summary",
    { class: "version__summary" },
    versionTag(version.colour, version.heading, version.shortHash),
    el("span", { class: "version__counts" }, version.summary),
    notes.length === 0 ? null : el("span", { class: "version__notes" }, notes.join(", ")),
  );
  const details = el(
    "details",
    { class: `version v-${version.colour}`, attrs: { "data-key": `${keyPrefix}version-${version.number}` } },
    summary,
    el(
      "dl",
      { class: "version__facts" },
      el("div", {}, el("dt", {}, "Requirement, as the author wrote it"), el("dd", { class: "version__requirement" }, version.requirement)),
      el("div", {}, el("dt", {}, "Base commit"), el("dd", {}, el("code", { class: "hash" }, version.base))),
    ),
    diffBlock(version.lines, `Diff of ${version.heading.toLowerCase()}`),
  );
  if (version.latest) details.open = true;
  return details;
}

/**
 * @param {SessionModel} model
 * @param {string} keyPrefix
 * @param {BlockTag} tag
 */
function shared(model, keyPrefix, tag) {
  return el(
    "section",
    { class: "block", attrs: { "aria-labelledby": `${keyPrefix}shared` } },
    el(tag, { class: "block__title", attrs: { id: `${keyPrefix}shared` } }, "What was shared"),
    el("p", { class: "shared__summary" }, `Latest version: ${model.sharedSummary}. ${NOTHING_ELSE}`),
    el("div", { class: "versions" }, ...[...model.versions].reverse().map((v) => versionBlock(v, keyPrefix))),
  );
}

/**
 * Whether a run row's output tail starts open: a failed run shows the input that broke the change,
 * a passing run stays closed. Applies only to rows the reader has not seen yet (see swapSession).
 * @param {RowModel} row
 * @returns {boolean}
 */
export function outputOpenByDefault(row) {
  return row.kind === "run_failed";
}

/**
 * @param {RowModel} row
 * @param {string} key
 */
function timelineRow(row, key) {
  const output =
    row.run === null || row.run.outputTail === ""
      ? null
      : el(
          "details",
          { class: "row__output", attrs: { "data-key": key } },
          el("summary", {}, "Output tail"),
          el("pre", { class: "output", attrs: { tabindex: "0", "aria-label": "Output tail" } }, el("code", {}, row.run.outputTail)),
        );
  if (output !== null) output.open = outputOpenByDefault(row);
  const run =
    row.run === null
      ? null
      : el(
          "div",
          { class: "row__run" },
          el("p", { class: "row__reported" }, `Run ${row.run.reportedBy}.`),
          el(
            "dl",
            { class: "row__facts" },
            el("div", {}, el("dt", {}, "Command"), el("dd", {}, el("code", {}, row.run.command))),
            el("div", {}, el("dt", {}, "Exit code"), el("dd", {}, el("code", {}, row.run.exitCode === null ? "not reported" : String(row.run.exitCode)))),
          ),
          output,
        );
  return el(
    "li",
    { class: `row row--${row.kind} ${row.colour === null ? "v-none" : `v-${row.colour}`}` },
    el("time", { class: "row__time", attrs: { datetime: row.iso } }, row.time),
    el("div", { class: "row__version" }, versionTag(row.colour, row.versionLabel, row.shortHash)),
    el("div", { class: "row__body" }, el("p", { class: "row__title" }, row.title), el("p", { class: "row__detail" }, row.detail), run),
  );
}

/**
 * @param {SessionModel} model
 * @param {string} keyPrefix
 * @param {BlockTag} tag
 */
function timeline(model, keyPrefix, tag) {
  return el(
    "section",
    { class: "block", attrs: { "aria-labelledby": `${keyPrefix}timeline` } },
    el(tag, { class: "block__title", attrs: { id: `${keyPrefix}timeline` } }, "Timeline"),
    el("p", { class: "block__note" }, "Oldest first. Times in UTC. Every row names the short hash it concerns."),
    el("ol", { class: "timeline" }, ...model.timeline.map((row, i) => timelineRow(row, `${keyPrefix}row-${i}`))),
  );
}

/**
 * Render one session. `keyPrefix` keeps element ids unique when a page shows more than one;
 * `nested` moves the headings one level down when the session sits under a section heading.
 * @param {SessionModel} model
 * @param {{ keyPrefix?: string, nested?: boolean }} [options]
 * @returns {HTMLElement}
 */
export function renderSession(model, options = {}) {
  const keyPrefix = options.keyPrefix ?? "";
  const nested = options.nested === true;
  /** @type {StampTag} */
  const stampTag = nested ? "h3" : "h2";
  /** @type {BlockTag} */
  const blockTag = nested ? "h4" : "h3";
  const headingId = `${keyPrefix}status`;
  return el(
    "article",
    { class: "session", attrs: { "aria-labelledby": headingId } },
    stamp(model, headingId, stampTag),
    el(
      "section",
      { class: "block", attrs: { "aria-labelledby": `${keyPrefix}parties` } },
      el(blockTag, { class: "block__title", attrs: { id: `${keyPrefix}parties` } }, "Parties"),
      parties(model),
    ),
    shared(model, keyPrefix, blockTag),
    timeline(model, keyPrefix, blockTag),
    el("section", { class: "block", attrs: { "aria-labelledby": `${keyPrefix}chat` } },
      el(blockTag, { class: "block__title", attrs: { id: `${keyPrefix}chat` } }, "Conversation"),
      el("p", { class: "block__note" }, "Anyone with this link can read messages · Conversation does not approve code"),
      el("p", { class: "block__note" }, "Send through seance send or the MCP send tool"),
      model.messages.length === 0 ? el("p", {}, "No messages yet") :
        el("ol", { class: "chat-messages" }, ...model.messages.map(message =>
          el("li", {}, el("p", { class: "chat-meta" }, `#${message.id} · ${message.role} · ${new Date(message.createdAt).toISOString()}`),
            el("p", { class: "chat-text" }, message.text)))),
    ),
  );
}

/**
 * Swap an old rendering for a new one, keeping which <details> were open and where focus was,
 * so a poll that brings new rows does not close what the reader opened.
 * @param {Element} container
 * @param {HTMLElement} next
 */
export function swapSession(container, next) {
  /** @type {Map<string, boolean>} */
  const open = new Map();
  for (const d of container.querySelectorAll("details[data-key]")) {
    const key = d.getAttribute("data-key");
    if (key !== null && d instanceof HTMLDetailsElement) open.set(key, d.open);
  }
  const active = document.activeElement;
  const focusKey =
    active instanceof HTMLElement && container.contains(active) ? active.closest("details[data-key]")?.getAttribute("data-key") : null;

  for (const d of next.querySelectorAll("details[data-key]")) {
    const key = d.getAttribute("data-key");
    const was = key === null ? undefined : open.get(key);
    if (was !== undefined && d instanceof HTMLDetailsElement) d.open = was;
  }
  container.replaceChildren(next);

  if (focusKey !== null && focusKey !== undefined) {
    const summary = container.querySelector(`details[data-key="${CSS.escape(focusKey)}"] > summary`);
    if (summary instanceof HTMLElement) summary.focus();
  }
}
