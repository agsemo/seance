// The landing page: the story, the recorded session rendered with the receipt's component, the
// edit box, and the one-time reveal of sections as they scroll into view.

import { changeHash } from "../hash.js";
import { recordedApproval } from "./approved-version.js";
import { mountEditBox, SAMPLE } from "./edit-box.js";
import { el, replaceChildren } from "./dom.js";
import { renderSession } from "./session-view.js";
import { mountStory } from "./story.js";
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

/** What fades and rises in once. The edit box section is left out: it must not move. */
const REVEAL = [
  ".section:not(.section--feature) .section__title",
  ".section:not(.section--feature) .section__lede",
  ".section__label",
  ".story",
  ".step",
  ".loop",
  ".card",
  ".facts li",
  ".section__more",
  ".commands",
  ".limits",
].join(", ");

/**
 * Mark the elements to reveal and show each one the first time it enters the viewport.
 * With reduced motion, or without IntersectionObserver, nothing is marked and nothing moves.
 * @param {MediaQueryList} reduce
 */
function revealOnScroll(reduce) {
  if (reduce.matches || typeof IntersectionObserver === "undefined") return;
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add("is-in");
        observer.unobserve(entry.target);
      }
    },
    { rootMargin: "0px 0px -8% 0px" },
  );
  for (const node of document.querySelectorAll(REVEAL)) {
    node.classList.add("reveal");
    observer.observe(node);
  }
  document.body.classList.add("motion");
}

const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
mountStory(byId("story"), reduceMotion);
revealOnScroll(reduceMotion);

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
