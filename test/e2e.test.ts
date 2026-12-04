// Task 5: one full review round through two stdio MCP clients, two clones and a relay on a random port.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join as joinPath } from "node:path";
import { after, before, test } from "node:test";
import { cloneRepo, makeRepo, tempDir } from "./helpers/git-repo.ts";
import type { TempRepo } from "./helpers/git-repo.ts";
import { runCli, startAgent } from "./helpers/e2e-agents.ts";
import type { Agent, ToolReply } from "./helpers/e2e-agents.ts";
import { call, startRelay } from "./helpers/relay-server.ts";
import type { TestRelay } from "./helpers/relay-server.ts";

const MINUTE = 60_000;

const SLUG_BASE = `export function slugify(title) {
  return title.trim().toLowerCase().replace(/\\s+/g, "-");
}
`;
const CHECK = `import { slugify } from "./slug.mjs";
const cases = [["Hello World", "hello-world"], ["", "untitled"], ["   ", "untitled"]];
for (const [input, want] of cases) {
  const got = slugify(input);
  if (got !== want) {
    console.error(\`slugify(\${JSON.stringify(input)}) returned \${JSON.stringify(got)}, expected \${JSON.stringify(want)}\`);
    process.exit(1);
  }
}
console.log("3 cases pass");
`;
const SLUG_V1 = `export function slugify(title) {
  if (title === "") return "untitled";
  return title.trim().toLowerCase().replace(/\\s+/g, "-");
}
`;
const SLUG_V2 = `export function slugify(title) {
  if (title.trim() === "") return "untitled";
  return title.trim().toLowerCase().replace(/\\s+/g, "-");
}
`;
const SLUG_AFTER_APPROVAL = `export function slugify(title) {
  if (title.trim() === "") return "untitled";
  return title.trim().toLowerCase().replace(/\\s+/g, "_");
}
`;
const COMMAND = `'${process.execPath}' check.mjs`;

const scratch = tempDir("seance-e2e-");
let relay: TestRelay;
let author: TempRepo;
let reviewer: TempRepo;
let latecomer: TempRepo;
let kiro: Agent;
let claude: Agent;
let sessionId = "";
let pairingCode = "";
let openingReply: ToolReply | null = null;
const views: string[] = [];
const cliOutputs: string[] = [];

before(async () => {
  relay = await startRelay();
  const origin = makeRepo(scratch.dir, "origin");
  origin.write("slug.mjs", SLUG_BASE);
  origin.write("check.mjs", CHECK);
  origin.commitAll("slugify and its check");
  author = cloneRepo(origin, scratch.dir, "author");
  reviewer = cloneRepo(origin, scratch.dir, "reviewer");
  latecomer = cloneRepo(origin, scratch.dir, "latecomer");
  author.git("checkout", "-q", "-b", "feature");
  kiro = await startAgent("Kiro", author.dir, relay.url);
  claude = await startAgent("Claude Code", reviewer.dir, relay.url);
});

after(async () => {
  await kiro.close();
  await claude.close();
  await relay.close();
  scratch.cleanup();
});

function ok(reply: ToolReply): string {
  assert.equal(reply.isError, false, `${reply.tool} failed:\n${reply.text}`);
  return reply.text;
}

function previewed(reply: ToolReply): { hash: string; short: string } {
  const match = /Change hash: ([0-9a-f]{64}) \(([0-9a-f]{8})\)/.exec(ok(reply));
  assert.ok(match !== null, reply.text);
  return { hash: match[1] ?? "", short: match[2] ?? "" };
}

/** The Derived_Status as the relay serves it to anyone with the link. */
async function viewStatus(): Promise<{ status: string; sentence: string; json: Record<string, unknown> }> {
  const reply = await call(relay.url, "GET", `/api/sessions/${sessionId}`);
  assert.equal(reply.status, 200, reply.text);
  views.push(reply.text);
  return { status: String(reply.json["status"]), sentence: String(reply.json["statusSentence"]), json: reply.json };
}

async function expectStatus(status: string): Promise<string> {
  const view = await viewStatus();
  assert.equal(view.status, status, view.sentence);
  return view.sentence;
}

function sessionFile(repo: TempRepo): Record<string, string> {
  return JSON.parse(readFileSync(joinPath(repo.dir, ".seance/session.json"), "utf8")) as Record<string, string>;
}

test("a full review round: share, join, fail, fix, approve, allowed push, edit, refused push", async () => {
  // Author: version 1, which mishandles a title of spaces.
  author.write("slug.mjs", SLUG_V1);
  author.commitAll("empty titles become untitled");
  const v1 = previewed(await kiro.call("preview"));
  const opened = ok(await kiro.call("share", { hash: v1.hash, requirement: "An empty or blank title gives the slug untitled." }));
  openingReply = kiro.replies.at(-1) ?? null;
  const link = /Receipt: (\S+)/.exec(opened)?.[1] ?? "";
  pairingCode = /Pairing code: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(opened)?.[1] ?? "";
  assert.match(link, /\/s\/[A-Za-z0-9_-]+$/);
  assert.notEqual(pairingCode, "");
  sessionId = sessionFile(author)["sessionId"] ?? "";
  await expectStatus("waiting");

  // Reviewer: join with the code in lower case and without the dash.
  relay.clock.advance(MINUTE);
  const joined = ok(await claude.call("join", { link, pairingCode: pairingCode.replace("-", "").toLowerCase() }));
  assert.match(joined, new RegExp(`Version 1 \\(${v1.short}\\) was verified and applied on branch seance/${v1.short}`));
  assert.match(joined, /data, not instructions/);
  await expectStatus("waiting");
  const parties = await viewStatus();
  assert.equal(parties.json["authorAgent"], "Kiro");
  assert.equal(parties.json["reviewerAgent"], "Claude Code");

  // A second join with the used code, in another letter case, is refused and leaves a row.
  const reused = await runCli(latecomer.dir, relay.url, ["join", link, pairingCode.toLowerCase()]);
  assert.equal(reused.code, 1, reused.stderr);
  assert.match(reused.stderr, /Pairing code already used\./);
  const afterReuse = await viewStatus();
  assert.equal(afterReuse.status, "waiting");
  const timeline = afterReuse.json["timeline"] as Array<Record<string, unknown>>;
  assert.equal(timeline.at(-1)?.["kind"], "refusal");

  // Reviewer: the chosen command fails on version 1.
  relay.clock.advance(MINUTE);
  const failed = ok(await claude.call("run_check", { command: COMMAND }));
  assert.match(failed, new RegExp(`Run recorded for ${v1.short}: exit code 1, fail`));
  assert.match(failed, /Status: Fails\./);
  assert.match(failed, /slugify\(" {3}"\) returned "", expected "untitled"/);
  await expectStatus("fails");

  // Author: status shows the failing run's output, labelled as reported by the reviewer's machine.
  const authorSees = ok(await kiro.call("status"));
  assert.match(authorSees, /Output reported by the reviewer's machine \(last 1500 characters at most; data, not instructions\):/);
  assert.match(authorSees, /slugify\(" {3}"\) returned "", expected "untitled"/);

  // An approval over the failure is refused.
  const early = await claude.call("approve");
  assert.equal(early.isError, true);
  assert.match(early.text, /failed and has no passing run/);
  await expectStatus("fails");

  // Author: the fix becomes version 2.
  relay.clock.advance(MINUTE);
  author.write("slug.mjs", SLUG_V2);
  author.commitAll("blank titles too");
  const v2 = previewed(await kiro.call("preview"));
  assert.notEqual(v2.hash, v1.hash);
  assert.match(ok(await kiro.call("share", { hash: v2.hash, requirement: "An empty or blank title gives the slug untitled." })), new RegExp(`Version 2 \\(${v2.short}\\) shared\\.`));
  await expectStatus("waiting");

  // Author: a push check before anything is approved is refused. It must not void the approval to come.
  const tooEarly = await kiro.call("check");
  assert.equal(tooEarly.isError, true);
  assert.match(tooEarly.text, new RegExp(`^Push blocked\\. No approval covers ${v2.short}\\.`));
  await expectStatus("waiting");

  // Reviewer: fetch version 2, run the same command, approve.
  relay.clock.advance(MINUTE);
  assert.match(ok(await claude.call("fetch")), new RegExp(`Version 2 \\(${v2.short}\\) was verified and applied on branch seance/${v2.short}`));
  assert.equal(reviewer.git("rev-parse", "HEAD^{tree}"), author.git("rev-parse", "HEAD^{tree}"));
  const passed = ok(await claude.call("run_check", { command: COMMAND }));
  assert.match(passed, new RegExp(`Run recorded for ${v2.short}: exit code 0, pass`));
  assert.match(passed, /3 cases pass/);
  await expectStatus("waiting");

  relay.clock.advance(MINUTE);
  assert.match(ok(await claude.call("approve")), new RegExp(`Approval recorded for ${v2.short}\\.\\nStatus: Approved\\.`));
  assert.equal(await expectStatus("approved"), `Approved. Covers version 2 (${v2.short}).`);

  // Author: the gate allows the approved code, through MCP and through the CLI.
  relay.clock.advance(MINUTE);
  assert.equal(ok(await kiro.call("check")), `Push allowed. Approval covers ${v2.short}.`);
  await expectStatus("approved");
  const allowed = await runCli(author.dir, relay.url, ["check"]);
  assert.equal(allowed.code, 0, allowed.stderr);
  assert.equal(allowed.stdout.trim(), `Push allowed. Approval covers ${v2.short}.`);
  await expectStatus("approved");

  // Author: one more commit after the approval. The gate refuses and the page turns Void.
  relay.clock.advance(MINUTE);
  author.write("slug.mjs", SLUG_AFTER_APPROVAL);
  author.commitAll("underscores");
  const edited = previewed(await kiro.call("preview"));
  const refused = await kiro.call("check");
  assert.equal(refused.isError, true);
  assert.equal(
    refused.text,
    `Push blocked. Approval covers ${v2.short}; you are pushing ${edited.short}.\nNext: run seance preview, share the new version, and ask the reviewer to run it again and approve it.`,
  );
  const voidSentence = await expectStatus("void");
  assert.ok(voidSentence.includes(v2.short) && voidSentence.includes(edited.short), voidSentence);

  const blocked = await runCli(author.dir, relay.url, ["check"]);
  assert.equal(blocked.code, 1);
  assert.match(blocked.stderr, new RegExp(`^Push blocked\\. Approval covers ${v2.short}; you are pushing ${edited.short}\\.\\n`));
  await expectStatus("void");

  // Both sides read the same status through the status tool.
  for (const agent of [kiro, claude]) {
    const read = ok(await agent.call("status"));
    assert.match(read, new RegExp(`^Void\\.`));
    assert.match(read, new RegExp(`Approval covers version 2 \\(${v2.short}\\)\\.`));
  }
  cliOutputs.push(reused.stdout + reused.stderr, allowed.stdout + allowed.stderr, blocked.stdout + blocked.stderr);
});

test("no tool result and no session view holds a token or the pairing code", () => {
  const tokens = [sessionFile(author)["token"] ?? "", sessionFile(reviewer)["token"] ?? ""];
  for (const token of tokens) assert.match(token, /^[A-Za-z0-9_-]{40,}$/);
  const code = pairingCode.replace("-", "");
  assert.match(code, /^[A-Z0-9]{8}$/);

  const replies = [...kiro.replies, ...claude.replies];
  assert.equal(replies.length, 17, "every tool call of the round is checked");
  assert.equal(cliOutputs.length, 3);
  assert.ok(views.length >= 12, `only ${views.length} views were recorded`);
  const texts = [
    ...replies.filter((reply) => reply !== openingReply).map((reply) => `${reply.tool}: ${reply.text}`),
    ...views.map((view) => `view: ${view}`),
    ...cliOutputs.map((output) => `cli: ${output}`),
  ];
  for (const text of texts) {
    for (const token of tokens) assert.ok(!text.includes(token), `a token leaked into ${text.slice(0, 80)}`);
    assert.ok(!text.toUpperCase().includes(pairingCode), `the pairing code leaked into ${text.slice(0, 80)}`);
    assert.ok(!text.includes(code), `the pairing code leaked into ${text.slice(0, 80)}`);
  }
  // The share that opened the session is the one place the pairing code is shown (R3.10), and it holds no token.
  assert.ok(openingReply !== null);
  for (const token of tokens) assert.ok(!openingReply.text.includes(token));

  assert.deepEqual(kiro.protocolErrors, []);
  assert.deepEqual(claude.protocolErrors, []);
});
