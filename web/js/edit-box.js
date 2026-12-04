// The "edit this diff" box: hash the text in this browser and compare it with the approved hash.
// Nothing typed here is sent anywhere: this module makes no network request.

import { changeHash, shortHash } from "../hash.js";
import { el, replaceChildren } from "./dom.js";

/**
 * @typedef {object} Approved
 * @property {string} base     40-hex base commit of the approved version
 * @property {string} diff     the approved diff text
 * @property {string} hash     the approved change hash
 * @property {string} source   one sentence saying where this diff comes from
 *
 * @typedef {object} Verdict
 * @property {boolean} covered
 * @property {"approved" | "void"} status
 * @property {string} word
 * @property {string} rest
 * @property {string} approvedShort
 * @property {string} currentShort
 */

/**
 * A short built-in sample, used only when the relay has no recorded session to offer.
 * It is labelled as a sample wherever it is shown; its approval is computed in the browser.
 */
export const SAMPLE = {
  base: "4e1d7b0c9a2f63e85d17c0b4a9e2f6318d5c7a04",
  diff: `diff --git a/src/greet.js b/src/greet.js
index 5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f80..0a1b2c3d4e5f60718293a4b5c6d7e8f901a2b3c4 100644
--- a/src/greet.js
+++ b/src/greet.js
@@ -1,3 +1,3 @@
 export function greet(name) {
-  return "Hello " + name;
+  return \`Hello, \${name.trim() || "stranger"}!\`;
 }
`,
};

/**
 * Compare the hash of the current text with the approved hash. Full 64-character comparison.
 * @param {string} approvedHash
 * @param {string} currentHash
 * @returns {Verdict}
 */
export function editVerdict(approvedHash, currentHash) {
  const covered = approvedHash === currentHash;
  return {
    covered,
    status: covered ? "approved" : "void",
    word: covered ? "Approved" : "Void",
    rest: covered ? "" : ": this text is no longer what was approved",
    approvedShort: shortHash(approvedHash),
    currentShort: shortHash(currentHash),
  };
}

/**
 * Build the edit box inside `root` and keep its verdict current as the text changes.
 * @param {HTMLElement} root
 * @param {Approved} approved
 */
export function mountEditBox(root, approved) {
  const encoder = new TextEncoder();
  const textarea = el("textarea", {
    class: "editbox__text",
    attrs: { id: "editbox-text", spellcheck: "false", autocomplete: "off", autocapitalize: "off", rows: "14", wrap: "off" },
  });
  /** What the textarea gives back for the approved text: it turns CRLF and CR into LF. */
  let untouched = "";
  function showApproved() {
    textarea.value = approved.diff;
    untouched = textarea.value;
  }
  showApproved();
  const reset = el("button", { class: "button", attrs: { type: "button" } }, "Reset to the approved text");
  const stampSlot = el("div", { class: "editbox__stamp" });
  const approvedCode = el("code", { class: "hash" }, shortHash(approved.hash));
  const currentCode = el("code", { class: "hash" }, shortHash(approved.hash));
  const live = el("p", { class: "visually-hidden", attrs: { "aria-live": "polite" } });

  replaceChildren(root, [
    el("p", { class: "editbox__source" }, approved.source),
    el("label", { class: "editbox__label", attrs: { for: "editbox-text" } }, "Diff text (edit any character)"),
    textarea,
    el(
      "div",
      { class: "editbox__result" },
      stampSlot,
      el(
        "dl",
        { class: "editbox__hashes" },
        el("div", {}, el("dt", {}, "Approval covers"), el("dd", {}, approvedCode)),
        el("div", {}, el("dt", {}, "This text hashes to"), el("dd", {}, currentCode)),
      ),
    ),
    el("div", { class: "editbox__actions" }, reset),
    el(
      "p",
      { class: "editbox__note" },
      "Nothing you type here is sent anywhere. The hash is computed in this browser with the same module the relay and the command line use.",
    ),
    live,
  ]);

  let sequence = 0;
  /** @type {boolean | null} */
  let lastCovered = null;

  async function update() {
    const mine = ++sequence;
    // Until the reader changes something, the text is the approved diff, byte for byte.
    const text = textarea.value === untouched ? approved.diff : textarea.value;
    const hash = await changeHash(approved.base, encoder.encode(text));
    if (mine !== sequence) return;
    const verdict = editVerdict(approved.hash, hash);
    currentCode.textContent = verdict.currentShort;
    replaceChildren(stampSlot, [
      el(
        "p",
        { class: `stamp stamp--small stamp--${verdict.status}` },
        el("span", { class: "stamp__word" }, verdict.word),
        verdict.rest === "" ? null : el("span", { class: "stamp__rest" }, verdict.rest),
      ),
    ]);
    if (lastCovered !== null && lastCovered !== verdict.covered) {
      live.textContent = verdict.covered
        ? `Approved. The text is the approved text again (${verdict.currentShort}).`
        : `Void. The approval covers ${verdict.approvedShort}; this text hashes to ${verdict.currentShort}.`;
    }
    lastCovered = verdict.covered;
  }

  textarea.addEventListener("input", () => void update());
  reset.addEventListener("click", () => {
    showApproved();
    void update();
    textarea.focus();
  });
  return update();
}
