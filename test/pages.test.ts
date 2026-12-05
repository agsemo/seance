// Pages: the pure view model, the edit-box verdict, and static rules for everything under web/.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";

import { changeHash, shortHash } from "../web/hash.js";
import { editVerdict, SAMPLE } from "../web/js/edit-box.js";
import {
  announcement,
  changeSummary,
  diffLines,
  NOTHING_ELSE,
  parseSessionView,
  recordingLabel,
  REPORTED_BY,
  toSessionModel,
  versionColour,
  VERSION_COLOURS,
} from "../web/js/view-model.js";
import type { SessionView } from "../web/js/view-model.js";

const root = new URL("../", import.meta.url);
const web = new URL("web/", root);

interface Fixture {
  snapshots: unknown[];
}

async function fixture(): Promise<SessionView[]> {
  const text = await readFile(new URL("test/fixtures/pages-session.json", root), "utf8");
  const parsed = JSON.parse(text) as Fixture;
  return parsed.snapshots.map((s) => parseSessionView(s));
}

async function last(): Promise<SessionView> {
  const views = await fixture();
  const view = views.at(-1);
  assert.ok(view);
  return view;
}

test("the fixture shows all four statuses and every timeline row type", async () => {
  const views = await fixture();
  assert.deepEqual(
    views.map((v) => v.status),
    ["waiting", "fails", "approved", "void"],
  );
  const kinds = new Set((await last()).timeline.map((r) => r.kind));
  for (const kind of ["version_shared", "reviewer_joined", "run_failed", "run_passed", "approved", "check_allowed", "check_refused", "refusal"]) {
    assert.ok(kinds.has(kind as never), `fixture has a ${kind} row`);
  }
});

test("every fixture version hash recomputes from its base and diff", async () => {
  for (const view of await fixture()) {
    for (const v of view.versions) {
      const hash = await changeHash(v.base, new TextEncoder().encode(v.diff));
      assert.equal(hash, v.hash);
      assert.equal(shortHash(hash), v.shortHash);
    }
  }
});

test("parseSessionView refuses a malformed view and names the field", () => {
  assert.throws(() => parseSessionView(null), /cannot read/);
  assert.throws(() => parseSessionView({ status: "maybe" }), /field "status"/);
  const view = {
    id: "x", status: "waiting", statusSentence: "s", authorAgent: "a", reviewerAgent: null,
    shared: { fileCount: 1, addedLines: 1, removedLines: 0 }, versions: [], coveredVersion: null,
    timeline: [{ kind: "version_shared", versionNumber: 1, shortHash: "abcdef01", at: "soon", detail: "" }],
  };
  assert.throws(() => parseSessionView(view), /timeline\[0\]\.at/);
});

test("a row kind this page does not know still renders, with the relay's detail", () => {
  const view = parseSessionView({
    id: "x", status: "waiting", statusSentence: "Waiting.", authorAgent: "a", reviewerAgent: null,
    shared: { fileCount: 0, addedLines: 0, removedLines: 0 }, versions: [], coveredVersion: null,
    timeline: [{ kind: "something_new", versionNumber: null, shortHash: null, at: 0, detail: "New kind of record." }],
  });
  const row = toSessionModel(view).timeline[0];
  assert.equal(row?.kind, "other");
  assert.equal(row?.title, "Recorded");
  assert.equal(row?.detail, "New kind of record.");
});

test("the stamp word and sentence come from the relay's status as sent", async () => {
  const words = (await fixture()).map((v) => {
    const m = toSessionModel(v);
    assert.equal(m.sentence, v.statusSentence);
    return m.stampWord;
  });
  assert.deepEqual(words, ["Waiting", "Fails", "Approved", "Void"]);
});

test("a void session shows the approved and the pushed short hash side by side", async () => {
  const view = await last();
  const model = toSessionModel(view);
  const refused = view.timeline.filter((r) => r.kind === "check_refused").at(-1);
  assert.ok(refused?.shortHash);
  assert.deepEqual(model.voidPair, { covered: view.coveredVersion?.shortHash, pushing: refused.shortHash });
  assert.ok(model.sentence.includes(refused.shortHash));
  const approved = toSessionModel((await fixture())[2] as SessionView);
  assert.equal(approved.voidPair, null);
});

test("parties show the agent each side reported, and a reviewer who has not joined", async () => {
  const [waiting] = await fixture();
  assert.ok(waiting);
  assert.deepEqual(toSessionModel(waiting).parties, [
    { role: "Author", agent: "Kiro" },
    { role: "Reviewer", agent: "Not joined yet" },
  ]);
  assert.equal(toSessionModel(await last()).parties[1]?.agent, "Claude Code");
});

test("the shared summary counts files and lines", async () => {
  assert.equal(changeSummary(1, 9, 2), "1 file, 11 lines (+9 −2)");
  assert.equal(changeSummary(2, 1, 0), "2 files, 1 line (+1 −0)");
  const view = await last();
  assert.equal(
    toSessionModel(view).sharedSummary,
    changeSummary(view.shared.fileCount, view.shared.addedLines, view.shared.removedLines),
  );
  assert.equal(NOTHING_ELSE, "Only the selected diff and requirement are shared as code.");
});

test("timeline rows are oldest first and every row names the short hash it concerns", async () => {
  const view = await last();
  const model = toSessionModel(view);
  const times = model.timeline.map((r) => r.iso);
  assert.deepEqual(times, [...times].sort());
  model.timeline.forEach((row, i) => {
    const source = view.timeline[i];
    assert.ok(source);
    if (source.shortHash === null) {
      assert.equal(row.shortHash, "no hash");
      assert.equal(row.versionLabel, "No version");
      assert.equal(row.colour, null);
    } else {
      assert.equal(row.shortHash, source.shortHash);
    }
  });
});

test("a version keeps one colour on its block and on every row about it", async () => {
  const view = await last();
  const model = toSessionModel(view);
  for (const version of model.versions) {
    const rows = model.timeline.filter((r) => r.versionLabel === version.heading);
    assert.ok(rows.length > 0);
    for (const row of rows) assert.equal(row.colour, version.colour);
  }
  const unshared = model.timeline.find((r) => r.kind === "check_refused");
  assert.equal(unshared?.colour, null);
  assert.equal(unshared?.versionLabel, "Not shared");
});

test("version colours cycle through the stylesheet's slots", () => {
  for (let n = 1; n <= 40; n += 1) {
    const c = versionColour(n);
    assert.ok(c >= 1 && c <= VERSION_COLOURS);
    assert.equal(c, versionColour(n + VERSION_COLOURS));
    if (n > 1 && n <= VERSION_COLOURS) assert.notEqual(c, versionColour(n - 1));
  }
});

test("run rows carry command, exit code, tail and the reported-by label; other rows do not", async () => {
  const view = await last();
  const model = toSessionModel(view);
  model.timeline.forEach((row, i) => {
    const source = [...view.timeline].sort((a, b) => a.at - b.at)[i];
    assert.ok(source);
    if (row.kind === "run_failed" || row.kind === "run_passed") {
      assert.ok(row.run);
      assert.equal(row.run.reportedBy, REPORTED_BY);
      assert.equal(row.run.command, source.command);
      assert.equal(row.run.exitCode, source.exitCode);
      assert.equal(row.run.outputTail, source.outputTail);
    } else {
      assert.equal(row.run, null);
    }
  });
  assert.equal(REPORTED_BY, "reported by the reviewer's machine");
});

test("diff lines keep the exact text and mark added and removed lines", async () => {
  const view = await last();
  for (const v of view.versions) {
    const lines = diffLines(v.diff);
    assert.equal(lines.map((l) => l.text + "\n").join(""), v.diff);
    for (const l of lines) {
      if (l.kind === "add") assert.ok(l.text.startsWith("+") && !l.text.startsWith("+++"));
      if (l.kind === "del") assert.ok(l.text.startsWith("-") && !l.text.startsWith("---"));
    }
  }
  const headerOnly = diffLines("diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n\\ No newline at end of file\n");
  assert.deepEqual(
    headerOnly.map((l) => l.kind),
    ["file", "file", "file", "hunk", "del", "add", "meta"],
  );
});

test("the live region speaks on first view, on a status change and on a new row, and not otherwise", async () => {
  const [waiting, fails, approved] = (await fixture()).map(toSessionModel);
  assert.ok(waiting && fails && approved);
  assert.equal(announcement(null, waiting), waiting.sentence);
  assert.equal(announcement(waiting, fails), `Status changed. ${fails.sentence}`);
  assert.equal(announcement(approved, approved), null);
  const grown = { ...approved, timeline: [...approved.timeline, ...approved.timeline.slice(0, 1)] };
  assert.match(announcement(approved, grown) ?? "", /^New entry: /);
});

test("the recording label names the date of the first record", async () => {
  assert.equal(
    recordingLabel(await last()),
    "Recorded on 3 December 2026 by one developer: two clones, two different agents",
  );
});

test("the edit box verdict: one changed character turns Approved into Void with both short hashes", async () => {
  const bytes = (s: string) => new TextEncoder().encode(s);
  const approvedHash = await changeHash(SAMPLE.base, bytes(SAMPLE.diff));
  const same = editVerdict(approvedHash, await changeHash(SAMPLE.base, bytes(SAMPLE.diff)));
  assert.equal(same.covered, true);
  assert.equal(same.word + same.rest, "Approved");

  const edited = SAMPLE.diff.replace("stranger", "Stranger");
  const editedHash = await changeHash(SAMPLE.base, bytes(edited));
  const changed = editVerdict(approvedHash, editedHash);
  assert.equal(changed.covered, false);
  assert.equal(changed.word + changed.rest, "Void: this text is no longer what was approved");
  assert.equal(changed.approvedShort, shortHash(approvedHash));
  assert.equal(changed.currentShort, shortHash(editedHash));
  assert.notEqual(changed.approvedShort, changed.currentShort);

  const crlf = editVerdict(approvedHash, await changeHash(SAMPLE.base, bytes(SAMPLE.diff.replace("\n", "\r\n"))));
  assert.equal(crlf.covered, false);
});

async function webFiles(dir: URL = web): Promise<URL[]> {
  const out: URL[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const url = new URL(entry.name + (entry.isDirectory() ? "/" : ""), dir);
    if (entry.isDirectory()) out.push(...(await webFiles(url)));
    else out.push(url);
  }
  return out;
}

test("no page script parses HTML, evaluates code or loads from another host", async () => {
  const scripts = (await webFiles()).filter((u) => u.pathname.endsWith(".js"));
  assert.ok(scripts.length >= 6);
  for (const url of scripts) {
    const text = await readFile(url, "utf8");
    for (const banned of [/innerHTML/, /outerHTML/, /insertAdjacentHTML/, /document\.write/, /\beval\(/, /new Function/, /https?:\/\//]) {
      assert.doesNotMatch(text, banned, `${url.pathname} contains ${banned}`);
    }
  }
  const editBox = await readFile(new URL("js/edit-box.js", web), "utf8");
  assert.doesNotMatch(editBox, /fetch|XMLHttpRequest|sendBeacon|WebSocket|EventSource/, "the edit box makes no request");
});

test("the HTML has no inline scripts, styles or handlers and only links out to the repository", async () => {
  for (const name of ["index.html", "session.html"]) {
    const html = await readFile(new URL(name, web), "utf8");
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/, `${name}: inline script`);
    assert.doesNotMatch(html, /<style|\sstyle=/, `${name}: inline style`);
    assert.doesNotMatch(html, /\son[a-z]+=/i, `${name}: inline handler`);
    for (const m of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
      const target = m[1] ?? "";
      assert.ok(target.startsWith("/") || target.startsWith("#") || target.startsWith("https://github.com/agsemo/seance"), `${name}: ${target}`);
    }
    for (const limit of ["not a determined author", "cannot prove", "whoever the author gave it to", "A leaked link leaks the diff."]) {
      assert.ok(html.includes(limit), `${name} states the limit "${limit}"`);
    }
  }
});

test("the landing page keeps the order: claim, recording, edit box, commands, limits, repository", async () => {
  const html = await readFile(new URL("index.html", web), "utf8");
  const order = ['id="claim"', 'id="recorded"', 'id="editbox"', 'id="start-heading"', 'id="limits-heading"', "github.com/agsemo/seance\">"];
  const positions = order.map((s) => html.indexOf(s));
  for (const p of positions) assert.ok(p >= 0);
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b));
});

test("the stylesheet uses system fonts and no gradients, shadows or remote resources", async () => {
  const css = await readFile(new URL("css/site.css", web), "utf8");
  for (const banned of [/gradient\(/, /box-shadow/, /text-shadow/, /@import/, /@font-face/, /url\(/, /filter:/]) {
    assert.doesNotMatch(css, banned);
  }
  assert.match(css, /prefers-color-scheme: dark/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /:focus-visible/);
  for (const status of ["approved", "void", "fails", "waiting"]) assert.match(css, new RegExp(`\\.stamp--${status}`));
  // The stamp ink is used only by stamp rules.
  for (const rule of css.split("}")) {
    if (rule.includes("var(--stamp)")) assert.match(rule, /\.stamp/, rule.trim().slice(0, 80));
  }
});

// WCAG relative luminance contrast.
function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

test("both colour schemes meet WCAG 2.2 AA contrast", async () => {
  const css = await readFile(new URL("css/site.css", web), "utf8");
  const darkStart = css.indexOf("@media (prefers-color-scheme: dark)");
  const scheme = (text: string) => Object.fromEntries([...text.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
  const light = scheme(css.slice(0, darkStart));
  const dark = { ...light, ...scheme(css.slice(darkStart, css.indexOf("*,", darkStart))) };
  for (const [name, c] of [["light", light], ["dark", dark]] as const) {
    const get = (k: string) => {
      const v = c[k];
      assert.ok(v, `${name} --${k}`);
      return v;
    };
    for (const bg of ["paper", "paper-sunk", "add-bg", "del-bg"]) {
      assert.ok(contrast(get("ink"), get(bg)) >= 4.5, `${name}: ink on ${bg}`);
      assert.ok(contrast(get("ink-muted"), get(bg)) >= 4.5, `${name}: muted on ${bg}`);
    }
    assert.ok(contrast(get("stamp"), get("paper")) >= 4.5, `${name}: stamp on paper`);
    assert.ok(contrast(get("stamp-on"), get("stamp")) >= 4.5, `${name}: text on solid stamp`);
    assert.ok(contrast(get("paper"), get("ink")) >= 4.5, `${name}: button text`);
    for (const k of ["rule", "add-bar", "del-bar", "v1", "v2", "v3", "v4", "v5", "v6"]) {
      assert.ok(contrast(get(k), get("paper")) >= 3, `${name}: --${k} is a non-text mark at 3:1`);
    }
  }
});
