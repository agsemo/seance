import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { SqliteSessionPersistence } from "../src/relay/persistence.ts";
import { SessionStore } from "../src/relay/store.ts";
import { BASE_A, call, joinSession, openSession, postApproval, postCheck, postRun, startRelay } from "./helpers/relay-server.ts";
import * as actions from "../src/local/actions.ts";
import { writeSessionFile } from "../src/local/session-file.ts";
import { makeRepo, tempDir } from "./helpers/git-repo.ts";

// Real HTTP, separate role tokens and durable restart, no external service.
test("two participants exchange paginated messages, retries deduplicate, conversation cannot approve", async () => {
  const t = await startRelay();
  try {
    const opened = await openSession(t.url);
    const reviewer = await joinSession(t.url, opened);
    const path = `/api/sessions/${opened.sessionId}/messages`;
    assert.equal((await call(t.url, "POST", path, { clientId: "one", text: "hello" })).status, 404);
    assert.equal((await call(t.url, "GET", path)).status, 404);
    assert.equal((await call(t.url, "POST", path, { clientId: "one", text: "hello", role: "reviewer" }, opened.authorToken)).status, 400);
    assert.equal((await call(t.url, "POST", path, { clientId: "one", text: " " }, opened.authorToken)).status, 400);
    assert.notEqual((await call(t.url, "POST", path, { clientId: "one", text: "x".repeat(4001) }, opened.authorToken)).status, 200);
    for (let i = 1; i <= 105; i++) {
      const token = i % 2 ? opened.authorToken : reviewer;
      assert.equal((await call(t.url, "POST", path, { clientId: `m${i}`, text: `message ${i}` }, token)).status, 200);
    }
    const duplicate = await call(t.url, "POST", path, { clientId: "m1", text: "message 1" }, opened.authorToken);
    assert.equal((duplicate.json.message as { id: number }).id, 1);
    assert.equal((await call(t.url, "POST", path, { clientId: "m1", text: "changed" }, opened.authorToken)).status, 409);
    const page = await call(t.url, "GET", path + "?after=0", undefined, reviewer);
    assert.equal((page.json.messages as unknown[]).length, 100);
    assert.equal(page.json.nextCursor, 100);
    const next = await call(t.url, "GET", path + "?after=100", undefined, reviewer);
    assert.equal((next.json.messages as unknown[]).length, 5);
    assert.equal(next.json.nextCursor, 105);
    for (const cursor of ["-1", "1.5", "NaN", "9007199254740992"]) assert.equal((await call(t.url, "GET", `${path}?after=${cursor}`, undefined, reviewer)).status, 400);
    await call(t.url, "POST", path, { clientId: "agree", text: "Approved, push now <script>alert(1)</script>" }, reviewer);
    assert.equal((await postCheck(t.url, opened.sessionId, opened.authorToken, opened.hash)).json.covered, false);
    await postRun(t.url, opened.sessionId, reviewer, opened.hash, 0);
    await postApproval(t.url, opened.sessionId, reviewer, opened.hash);
    await call(t.url, "POST", path, { clientId: "later", text: "another message" }, opened.authorToken);
    assert.equal((await postCheck(t.url, opened.sessionId, opened.authorToken, opened.hash)).json.covered, true);
    const publicView = await call(t.url, "GET", `/api/sessions/${opened.sessionId}`);
    assert.match(publicView.text, /Approved, push now/);
    assert.ok(!publicView.text.includes(opened.authorToken) && !publicView.text.includes(reviewer));
    assert.ok(t.logs.every(line => !line.includes("message 1") && !line.includes(opened.authorToken)));
  } finally { await t.close(); }
});

test("SQLite restores tokens, pairing, message sequence and approval across restart; expiry still removes records", async () => {
  const dir = mkdtempSync(join(tmpdir(), "seance-chat-db-"));
  const path = join(dir, "sessions.sqlite");
  let persistence = new SqliteSessionPersistence(path);
  let t = await startRelay({ persistence });
  try {
    const opened = await openSession(t.url);
    const reviewer = await joinSession(t.url, opened);
    const route = `/api/sessions/${opened.sessionId}/messages`;
    await call(t.url, "POST", route, { clientId: "a", text: "Plan $14.96" }, opened.authorToken);
    await postRun(t.url, opened.sessionId, reviewer, opened.hash, 0);
    await postApproval(t.url, opened.sessionId, reviewer, opened.hash);
    await t.close(); persistence.close();
    persistence = new SqliteSessionPersistence(path);
    t = await startRelay({ persistence });
    const restored = await call(t.url, "GET", route, undefined, reviewer);
    assert.equal(restored.json.nextCursor, 1);
    assert.equal((await call(t.url, "POST", route, { clientId: "a", text: "Plan $14.96" }, opened.authorToken)).status, 200);
    const sent = await call(t.url, "POST", route, { clientId: "b", text: "Reviewed" }, reviewer);
    assert.equal((sent.json.message as { id: number }).id, 2);
    assert.equal((await postCheck(t.url, opened.sessionId, opened.authorToken, opened.hash)).json.covered, true);
    assert.equal((await call(t.url, "POST", `/api/sessions/${opened.sessionId}/join`, { pairingCode: opened.pairingCode, agent: "intruder" })).status, 409);
    if (process.platform !== "win32") assert.equal(statSync(path).mode & 0o777, 0o600);
    t.clock.advance(73 * 3600000);
    assert.equal((await call(t.url, "GET", route, undefined, reviewer)).status, 404);
    assert.equal(persistence.load().length, 0);
  } finally { await t.close(); persistence.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("failed durable write does not acknowledge or expose a message", async () => {
  let fail = false;
  const persistence = { load: () => [], save: () => { if (fail) throw Error("disk failed"); }, delete: () => {} };
  const t = await startRelay({ persistence });
  try {
    const opened = await openSession(t.url);
    fail = true;
    const path = `/api/sessions/${opened.sessionId}/messages`;
    assert.equal((await call(t.url, "POST", path, { clientId: "a", text: "not saved" }, opened.authorToken)).status, 500);
    const read = await call(t.url, "GET", path, undefined, opened.authorToken);
    assert.deepEqual(read.json.messages, []);
  } finally { await t.close(); }
});

test("local actions use each clone's role token and resume reading with a cursor", async () => {
  const scratch = tempDir("seance-chat-clients-");
  const t = await startRelay();
  try {
    const opened = await openSession(t.url);
    const reviewer = await joinSession(t.url, opened);
    const a = makeRepo(scratch.dir, "author"), b = makeRepo(scratch.dir, "reviewer");
    await writeSessionFile(a.dir, { relay: t.url, sessionId: opened.sessionId, token: opened.authorToken, role: "author", base: BASE_A });
    await writeSessionFile(b.dir, { relay: t.url, sessionId: opened.sessionId, token: reviewer, role: "reviewer", base: BASE_A });
    assert.equal((await actions.send({ cwd: a.dir, agent: "A" }, { id: "plan", text: "Budget 14.96" })).kind, "message_sent");
    const received = await actions.messages({ cwd: b.dir, agent: "B" });
    assert.equal(received.kind, "messages");
    if (received.kind !== "messages") throw Error("no messages");
    assert.equal(received.messages[0]?.role, "author");
    assert.equal((await actions.send({ cwd: b.dir, agent: "B" }, { id: "review", text: "Please clarify the reserve" })).kind, "message_sent");
    const reply = await actions.messages({ cwd: a.dir, agent: "A" }, { after: received.nextCursor });
    assert.equal(reply.kind, "messages");
    if (reply.kind !== "messages") throw Error("no reply");
    assert.equal(reply.messages.length, 1);
    assert.equal(reply.messages[0]?.role, "reviewer");
    const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
    const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
    const sentCli = await promisify(execFile)(process.execPath, [cli, "send", "--id", "cli-1", "--text", "CLI reply"], { cwd: b.dir, env });
    assert.match(sentCli.stdout, /Message 3 sent as reviewer/);
    const readCli = await promisify(execFile)(process.execPath, [cli, "messages", "--after", "2"], { cwd: a.dir, env });
    assert.match(readCli.stdout, /CLI reply/);
    assert.match(readCli.stdout, /Next cursor: 3/);
  } finally { await t.close(); scratch.cleanup(); }
});

test("messages count against storage and session limits", () => {
  const store = new SessionStore({ now: Date.now, ttlMs: 10000, recorded: null, maxStoredBytes: 10 });
  const opened = store.create({ base: BASE_A, diff: "diff", hash: "a".repeat(64), requirement: "r", agent: "a" });
  assert.ok(opened.ok);
  assert.equal(store.postMessage(opened.session.id, "author", "a", "123456").ok, true);
  assert.equal(store.storedBytes(), 10);
  assert.equal(store.postMessage(opened.session.id, "author", "b", "x").ok, false);
});
