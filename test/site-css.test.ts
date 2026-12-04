// Layout rules that keep long sentences, agent names and the stamp inside a 320 px viewport.
// The widths themselves were measured in a browser; see docs/kiro-runs/13-review-fixes.report.md.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

async function rule(selector: string): Promise<string> {
  const css = await readFile(new URL("../web/css/site.css", import.meta.url), "utf8");
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|\\n|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  assert.ok(match?.[1] !== undefined, `site.css has a rule for ${selector}`);
  return match[1];
}

test("the status sentence and the party names break anywhere instead of widening the page", async () => {
  assert.match(await rule(".status__sentence"), /overflow-wrap:\s*anywhere;/);
  assert.match(await rule(".parties__row dd"), /overflow-wrap:\s*anywhere;/);
});

test("the status grid column has a definite width, so the stamp's max-width binds", async () => {
  const status = await rule(".status");
  assert.match(status, /display:\s*grid;/);
  assert.match(status, /grid-template-columns:\s*minmax\(0,\s*1fr\);/);
});

test("the stamp word scales with the viewport and keeps its 7.5rem size on a wide screen", async () => {
  const size = /font-size:\s*clamp\(([^,]+),\s*([^,]+),\s*([^)]+)\);/.exec(await rule(".stamp__word"));
  assert.ok(size !== null);
  const [, min, middle, max] = size;
  assert.match(middle ?? "", /^[\d.]+vw$/, "the middle term is in vw only, so the word shrinks with a narrow viewport");
  assert.equal(max, "7.5rem");
  // 16 px per rem. "APPROVED" is about 6.4 em wide; at 320 px it must fit 320 - 32 (page) - 32 (padding) - 24 (double border).
  const at = (px: number) => Math.min(Math.max(Number.parseFloat(min ?? "0") * 16, (Number.parseFloat(middle ?? "0") * px) / 100), 120);
  assert.ok(at(320) * 6.4 <= 232, `the word is ${at(320) * 6.4} px at 320 px`);
  assert.equal(at(1280), 120);
});
