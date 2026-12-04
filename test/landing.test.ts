// The landing page: an approved recording with one refused push, the edit box's starting text,
// the ghost-approval sentence and the "Start a relay" lead.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { changeHash } from "../web/hash.js";
import { recordedApproval } from "../web/js/approved-version.js";
import { editVerdict } from "../web/js/edit-box.js";
import { parseSessionView, toSessionModel } from "../web/js/view-model.js";
import { checkRecordedSession } from "../src/relay/recorded.ts";

const root = new URL("../", import.meta.url);
const FIXTURE = new URL("test/fixtures/recorded-approved.json", root);

test("an approved recording with one refused push: the relay accepts it and the page shows Approved", async () => {
  const text = await readFile(FIXTURE, "utf8");
  await checkRecordedSession(text, "recorded-approved.json");
  const view = parseSessionView(JSON.parse(text));
  const model = toSessionModel(view);
  assert.equal(model.status, "approved");
  assert.equal(model.stampWord, "Approved");
  assert.equal(model.voidPair, null);
  const kinds = model.timeline.map((row) => row.kind);
  assert.equal(kinds.filter((kind) => kind === "check_refused").length, 1, "one refused push");
  assert.equal(kinds.at(-1), "check_allowed", "the push after the edit was undone was allowed");
});

test("the edit box starts from the diff of the version the approval covers, and that text is Approved", async () => {
  const view = parseSessionView(JSON.parse(await readFile(FIXTURE, "utf8")));
  const covered = view.versions.find((version) => version.number === view.coveredVersion?.number);
  assert.ok(covered);
  assert.notEqual(covered.number, view.versions[0]?.number, "the covered version is not the first one");
  const approved = recordedApproval(view);
  assert.ok(approved);
  assert.deepEqual({ base: approved.base, diff: approved.diff, hash: approved.hash }, { base: covered.base, diff: covered.diff, hash: covered.hash });
  assert.match(approved.source, new RegExp(`version ${covered.number} of the recorded session`));
  const verdict = editVerdict(approved.hash, await changeHash(approved.base, new TextEncoder().encode(approved.diff)));
  assert.equal(verdict.covered, true);
  assert.equal(recordedApproval({ ...view, coveredVersion: null }), null);
});

async function files(dir: URL): Promise<URL[]> {
  const out: URL[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const url = new URL(entry.name + (entry.isDirectory() ? "/" : ""), dir);
    out.push(...(entry.isDirectory() ? await files(url) : [url]));
  }
  return out;
}

test('"ghost approval" appears once, on the landing page under the claim, and nowhere else in the interface', async () => {
  const html = await readFile(new URL("web/index.html", root), "utf8");
  assert.equal(html.split(/ghost approval/i).length - 1, 1);
  const claimEnd = html.indexOf("</h1>");
  const ghost = html.search(/ghost approval/i);
  assert.ok(claimEnd >= 0 && ghost > claimEnd && ghost < html.indexOf('id="recorded-heading"'), "the sentence sits under the claim");
  for (const url of [...(await files(new URL("web/", root))), ...(await files(new URL("src/", root)))]) {
    if (url.pathname.endsWith("/web/index.html")) continue;
    assert.doesNotMatch(await readFile(url, "utf8"), /ghost approval/i, url.pathname);
  }
});

test('"Start a relay" sends the reader to the README quick start first, then gives the three commands', async () => {
  const html = await readFile(new URL("web/index.html", root), "utf8");
  const section = html.slice(html.indexOf('id="start-heading"'), html.indexOf('id="limits-heading"'));
  const link = section.indexOf('href="https://github.com/agsemo/seance#try-it-in-five-minutes"');
  const commands = section.indexOf("<pre");
  assert.ok(link >= 0 && commands > link);
  const readme = await readFile(new URL("README.md", root), "utf8");
  assert.match(readme, /^## Try it in five minutes$/m, "the anchor names a README heading");
  assert.match(section, /npm ci &amp;&amp; npm run build\nnpm start<\/code>/);
});

test("the hero shows the recorded refusal verbatim: the recording's hashes and the command line's own words", async () => {
  const html = await readFile(new URL("web/index.html", root), "utf8");
  const hero = html.slice(html.indexOf('class="hero"'), html.indexOf('id="how"'));
  assert.ok(hero.indexOf('id="claim"') >= 0, "the claim is in the hero");
  const view = parseSessionView(JSON.parse(await readFile(new URL("data/recorded-session.json", root), "utf8")));
  const approved = view.coveredVersion?.shortHash;
  const refused = view.timeline.find((row) => row.kind === "check_refused")?.shortHash;
  assert.ok(approved && refused);
  const actions = await readFile(new URL("src/local/actions.ts", root), "utf8");
  assert.match(actions, /`Push blocked\. Approval covers \$\{covered\}; you are pushing \$\{pushing\}\.`/);
  const next = /const BLOCKED_NEXT = "([^"]+)";/.exec(actions)?.[1];
  assert.ok(next);
  for (const line of ["$ git push -u origin HEAD", `Push blocked. Approval covers ${approved}; you are pushing ${refused}.`, next]) {
    assert.ok(hero.includes(line), `the hero shows "${line}"`);
  }
  assert.match(hero, new RegExp(`class="stamp stamp--void hero-stamp"[\\s\\S]*approved </span><code>${approved}</code>[\\s\\S]*pushing </span><code>${refused}</code>`));
  assert.equal(html.match(/<h1[\s>]/g)?.length, 1, "one h1");
});
