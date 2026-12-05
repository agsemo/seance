// The receipt page at /s/<id>: poll the session view every 2 seconds while the tab is visible.

import { renderSession, swapSession } from "./session-view.js";
import { announcement, parseSessionView, toSessionModel } from "./view-model.js";

const POLL_MS = 2000;
/** A poll that has no answer after this long counts as a failed poll. */
const POLL_TIMEOUT_MS = 8000;

/** @typedef {import("./view-model.js").SessionModel} SessionModel */

/**
 * @param {string} id
 * @returns {HTMLElement}
 */
function byId(id) {
  const node = document.getElementById(id);
  if (node === null) throw new Error(`The page is missing #${id}. Reload the page.`);
  return node;
}

const container = byId("session");
const notice = byId("notice");
const live = byId("announce");

const match = /^\/s\/([A-Za-z0-9_-]{1,64})$/.exec(location.pathname);
const sessionId = match === null ? null : (match[1] ?? null);

/** @type {SessionModel | null} */
let current = null;
let lastBody = "";
/** @type {number | undefined} */
let timer;
let stopped = false;
let inFlight = false;

/**
 * The notice is a status region: write it only when its wording changes, so it is not re-announced.
 * @param {string | null} text
 */
function showNotice(text) {
  const wording = text ?? "";
  if (notice.textContent !== wording) notice.textContent = wording;
  if (notice.hidden !== (text === null)) notice.hidden = text === null;
}

/** @param {string} text */
function announce(text) {
  live.textContent = text;
}

/** @param {string} text */
function fatal(text) {
  stopped = true;
  container.setAttribute("aria-busy", "false");
  container.replaceChildren();
  showNotice(text);
  announce(text);
}

async function poll() {
  timer = undefined;
  if (stopped || inFlight || sessionId === null) return;
  inFlight = true;
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(POLL_TIMEOUT_MS),
    });
    if (response.status === 404) {
      fatal(
        "No session at this link. The link may be mistyped, or the session expired: the relay deletes a session 72 hours after its last write, and on restart when persistent storage is not configured.",
      );
      return;
    }
    if (!response.ok) throw new Error(`status ${response.status}`);
    const body = await response.text();
    if (body !== lastBody) {
      const model = toSessionModel(parseSessionView(JSON.parse(body)));
      swapSession(container, renderSession(model));
      container.setAttribute("aria-busy", "false");
      const said = announcement(current, model);
      if (said !== null) announce(said);
      if (current === null || current.status !== model.status) document.title = `${model.stampWord} · Séance session`;
      current = model;
      lastBody = body;
    }
    showNotice(null);
  } catch (error) {
    const reason = error instanceof Error && error.name === "TimeoutError" ? "no answer in 8 seconds" : error instanceof Error ? error.message : "no answer";
    showNotice(
      current === null
        ? `Cannot reach the relay (${reason}). Trying again every 2 seconds.`
        : "Cannot reach the relay. Showing the last view received; trying again every 2 seconds.",
    );
  } finally {
    inFlight = false;
  }
  schedule();
}

function schedule() {
  if (stopped || document.hidden || timer !== undefined) return;
  timer = window.setTimeout(poll, POLL_MS);
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (timer !== undefined) window.clearTimeout(timer);
    timer = undefined;
  } else if (timer === undefined && !inFlight) {
    void poll();
  }
});

if (sessionId === null) {
  fatal("This is not a session link. A session link looks like /s/ followed by the id the author was given.");
} else {
  void poll();
}
