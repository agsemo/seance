// The landing page: the recorded session, rendered with the receipt's component, and the edit box.

import { changeHash } from "../hash.js";
import { mountEditBox, SAMPLE } from "./edit-box.js";
import { el, replaceChildren } from "./dom.js";
import { renderSession } from "./session-view.js";
import { parseSessionView, recordingLabel, toSessionModel } from "./view-model.js";

/** @typedef {import("./view-model.js").SessionView} SessionView */
/** @typedef {import("./edit-box.js").Approved} Approved */

/**
 * @param {string} id
 * @returns {HTMLElement}
 */
function byId(id) {
  const node = document.getElementById(id);
  if (node === null) throw new Error(`The page is missing #${id}. Reload the page.`);
  return node;
}

const recordedRoot = byId("recorded");
const recordedLabel = byId("recorded-label");
const editRoot = byId("editbox");

/**
 * @returns {Promise<{ view: SessionView } | { missing: string }>}
 */
async function loadRecorded() {
  try {
    const response = await fetch("/api/recorded", { headers: { Accept: "application/json" } });
    if (response.status === 404) {
      return { missing: "No recorded session is loaded on this relay, so there is nothing to replay here." };
    }
    if (!response.ok) {
      return { missing: `The relay answered ${response.status} when asked for the recorded session. Reload the page to try again.` };
    }
    return { view: parseSessionView(await response.json()) };
  } catch (error) {
    const reason = error instanceof Error ? error.message : "no answer";
    return { missing: `The recorded session could not be loaded (${reason}). Reload the page to try again.` };
  }
}

/** @returns {Promise<Approved>} */
async function sampleApproval() {
  const hash = await changeHash(SAMPLE.base, new TextEncoder().encode(SAMPLE.diff));
  return {
    ...SAMPLE,
    hash,
    source:
      "Sample: this short diff was written for this box and is not from a recording. Its approval is a sample, computed in this browser when the page loaded.",
  };
}

/**
 * The approved version of a recorded session, or null if none is covered.
 * @param {SessionView} view
 * @returns {Approved | null}
 */
function recordedApproval(view) {
  const covered = view.coveredVersion;
  if (covered === null) return null;
  const version = view.versions.find((v) => v.number === covered.number);
  if (version === undefined) return null;
  return {
    base: version.base,
    diff: version.diff,
    hash: version.hash,
    source: `The diff of version ${version.number} of the recorded session above, which the reviewer approved.`,
  };
}

async function main() {
  const result = await loadRecorded();
  /** @type {Approved | null} */
  let approved = null;

  if ("view" in result) {
    recordedLabel.textContent = recordingLabel(result.view);
    replaceChildren(recordedRoot, [renderSession(toSessionModel(result.view), { keyPrefix: "rec-", nested: true })]);
    approved = recordedApproval(result.view);
  } else {
    recordedLabel.textContent = "No recording";
    replaceChildren(recordedRoot, [el("p", { class: "notice" }, result.missing)]);
  }
  recordedRoot.setAttribute("aria-busy", "false");

  if (approved === null) approved = await sampleApproval();
  await mountEditBox(editRoot, approved);
}

main().catch((error) => {
  const reason = error instanceof Error ? error.message : String(error);
  replaceChildren(editRoot, [el("p", { class: "notice" }, `The edit box could not start: ${reason}`)]);
});
