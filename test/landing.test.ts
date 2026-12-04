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

test("the story plays four beats with the recording's own hashes, diff lines, edit and refusal", async () => {
  const html = await readFile(new URL("web/index.html", root), "utf8");
  const story = html.slice(html.indexOf('id="story-heading"'), html.indexOf('id="how"'));
  assert.ok(story.length > 0 && html.indexOf('id="story-heading"') < html.indexOf('id="how"'), "the story comes right after the hero");
  const view = parseSessionView(JSON.parse(await readFile(new URL("data/recorded-session.json", root), "utf8")));
  const covered = view.versions.find((version) => version.number === view.coveredVersion?.number);
  const refused = view.timeline.find((row) => row.kind === "check_refused")?.shortHash;
  assert.ok(covered && refused);

  const beats = story.split('<li class="beat"').slice(1);
  assert.equal(beats.length, 4);
  const captions = [
    "Kiro shares a change.",
    "Another agent runs it and approves exactly this hash.",
    "Kiro edits one word after the approval.",
    "Kiro tries to push. Its own hook refuses.",
  ];
  beats.forEach((beat, i) => assert.ok(beat.includes(`<span class="beat__num">${i + 1}</span> ${captions[i]}</p>`), `beat ${i + 1} caption`));
  for (const [i, caption] of captions.entries()) {
    assert.ok(story.includes(`aria-controls="beat-${i + 1}"><span class="beat__num">${i + 1}</span> ${caption}</button>`), `step button ${i + 1}`);
  }

  // Every diff line on the card is a line of the approved version, except the one edited word.
  const decode = (text: string) => text.replace(/<[^>]+>/g, "").replaceAll("&quot;", '"').replaceAll("&amp;", "&");
  const diffLines = covered.diff.split("\n");
  for (const [i, beat] of beats.entries()) {
    for (const m of beat.matchAll(/<span class="scard__line[^"]*">(.*?)<\/span>\n?/g)) {
      const line = decode(m[1] ?? "");
      const original = i >= 2 ? line.replace("letters uppercase.", "letters upper case.") : line;
      assert.ok(diffLines.includes(original), `beat ${i + 1}: "${line}" is a line of version ${covered.number}`);
    }
  }
  assert.match(beats[0] ?? "", new RegExp(`hash <code>${covered.shortHash}</code>`));
  assert.match(beats[1] ?? "", new RegExp(`stamp stamp--approved story-stamp[\\s\\S]*${covered.shortHash}`));
  assert.match(beats[2] ?? "", new RegExp(`hash <code class="is-new">${refused}</code>`));
  assert.match(beats[2] ?? "", /<mark class="scard__edit is-new">uppercase<\/mark>/);
  for (const beat of beats.slice(2)) {
    assert.match(beat, new RegExp(`stamp stamp--void story-stamp[\\s\\S]*approved </span><code>${covered.shortHash}</code>[\\s\\S]*now </span><code>${refused}</code>`));
  }
  assert.ok(beats[3]?.includes(`<span class="term__line term__line--blocked story-type">Push blocked. Approval covers ${covered.shortHash}; you are pushing ${refused}.</span>`));
  assert.doesNotMatch(story, /diff --git/, "the served page holds no diff header");
  // The controls exist only for the live story; without JavaScript the panel stays hidden.
  assert.match(story, /<div class="story__panel" hidden>/);
  assert.match(story, /<button type="button" class="story__toggle">Pause<\/button>/);
});

test("the headline is followed by plain words, and the section titles are plain", async () => {
  const html = await readFile(new URL("web/index.html", root), "utf8");
  const afterClaim = html.slice(html.indexOf("</h1>"), html.indexOf('class="hero__actions"'));
  assert.match(afterClaim, /<p class="hero__plain">Your coding agent got its change approved, then kept editing\./);
  const titles = [...html.matchAll(/<h2 id="([a-z-]+)"[^>]*>([^<]+)<\/h2>/g)].map((m) => m[2]);
  assert.deepEqual(titles, [
    "Watch it happen",
    "What happens",
    "The whole session, as recorded",
    "Try it yourself",
    "How Kiro built it",
    "Run it yourself",
    "What this does not prove",
  ]);
});

test("the stylesheet hides nothing unless a script added a class first, and reduced motion stops the story", async () => {
  const css = await readFile(new URL("web/css/site.css", root), "utf8");
  const landing = css.slice(css.indexOf("/* Landing page only."));
  for (const block of landing.split("}")) {
    const [selector = "", body = ""] = block.split("{").slice(-2);
    if (/opacity:\s*0;|visibility:\s*hidden;/.test(body) && !/story__untyped|^\s*(from|to)\s*$/.test(selector)) {
      assert.match(selector, /body\.motion|\.story--live/, `"${selector.trim()}" hides content without a script class`);
    }
  }
  const motion = landing.slice(landing.indexOf("@media (prefers-reduced-motion: no-preference)"));
  assert.ok(motion.length > 0, "the animations sit in a no-preference block");
  for (const m of landing.matchAll(/animation:\s*[a-z-]+\s+(\d+)ms[^;]*;|transition:[^;]*;/g)) {
    for (const ms of m[0].matchAll(/(\d+)ms/g)) {
      const value = Number(ms[1]);
      assert.ok(value === 0 || (value >= 150 && value <= 600), `${m[0]}: ${value} ms`);
    }
    assert.doesNotMatch(m[0], /cubic-bezier|linear|ease-in(?!-)/, "ease-out only");
  }
  const story = await readFile(new URL("web/js/story.js", root), "utf8");
  assert.match(story, /if \(!reduce\.matches\) enable\(\);/, "the story starts only without a reduced-motion preference");
  const landingJs = await readFile(new URL("web/js/landing.js", root), "utf8");
  assert.match(landingJs, /if \(reduce\.matches \|\| typeof IntersectionObserver === "undefined"\) return;/);
});
