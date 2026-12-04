// The "edit this diff" box in a fake DOM whose textarea turns CRLF into LF, as a browser's does.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { changeHash, shortHash } from "../web/hash.js";
import { mountEditBox, SAMPLE } from "../web/js/edit-box.js";
import { installFakeDom } from "./helpers/fake-dom.ts";
import type { FakeElement } from "./helpers/fake-dom.ts";

let restore: () => void;
before(() => {
  restore = installFakeDom().restore;
});
after(() => restore());

function stampWord(root: FakeElement): string {
  return root.byClass("stamp__word")?.textContent ?? "";
}

function hashes(root: FakeElement): string[] {
  return root.descendants().filter((node) => node.tagName === "CODE").map((node) => node.textContent);
}

test("an approved diff with CR and CRLF line ends shows Approved until the reader edits it, and again after Reset", async (t) => {
  const diff = SAMPLE.diff.replace("\n", "\r\n").replace("stranger", "stranger\r");
  assert.ok(diff.includes("\r\n") && diff.includes("\r\""));
  const hash = await changeHash(SAMPLE.base, new TextEncoder().encode(diff));
  const root = document.createElement("div") as unknown as FakeElement;
  await mountEditBox(root as unknown as HTMLElement, { base: SAMPLE.base, diff, hash, source: "Test diff." });

  const textarea = root.byTag("textarea");
  assert.ok(textarea !== undefined);
  assert.ok(!textarea.value.includes("\r"), "the fake textarea normalises line ends like a browser");
  assert.equal(stampWord(root), "Approved");
  assert.deepEqual(hashes(root), [shortHash(hash), shortHash(hash)]);

  textarea.value = textarea.value.replace("stranger", "Stranger");
  textarea.dispatch("input");
  await t.waitFor(() => assert.equal(stampWord(root), "Void"));
  const [covered, current] = hashes(root);
  assert.equal(covered, shortHash(hash));
  assert.notEqual(current, shortHash(hash));

  const reset = root.byTag("button");
  assert.ok(reset !== undefined);
  reset.dispatch("click");
  await t.waitFor(() => assert.equal(stampWord(root), "Approved"));
  assert.deepEqual(hashes(root), [shortHash(hash), shortHash(hash)]);
});

test("text typed back to what the textarea showed at first counts as the approved text", async (t) => {
  const diff = SAMPLE.diff.replaceAll("\n", "\r\n");
  const hash = await changeHash(SAMPLE.base, new TextEncoder().encode(diff));
  const root = document.createElement("div") as unknown as FakeElement;
  await mountEditBox(root as unknown as HTMLElement, { base: SAMPLE.base, diff, hash, source: "Test diff." });
  const textarea = root.byTag("textarea");
  assert.ok(textarea !== undefined);
  const shown = textarea.value;
  textarea.value = `${shown}x`;
  textarea.dispatch("input");
  await t.waitFor(() => assert.equal(stampWord(root), "Void"));
  textarea.value = shown;
  textarea.dispatch("input");
  await t.waitFor(() => assert.equal(stampWord(root), "Approved"));
});
