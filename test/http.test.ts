import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { pathToFileURL } from "node:url";
import fc from "fast-check";
import { Buffer } from "node:buffer";
import type { SessionView } from "../src/core/types.ts";
import { checkRecordedSession } from "../src/relay/recorded.ts";
import { PAIRING_ALPHABET } from "../src/relay/ids.ts";
import { RECORD_LIMIT, SESSION_LIMIT, VERSION_LIMIT } from "../src/relay/store.ts";
import {
  BASE_A,
  PACKAGE_VERSION,
  addVersion,
  call,
  hashOf,
  joinSession,
  openSession,
  postApproval,
  postCheck,
  postRun,
  sampleDiff,
  startRelay,
} from "./helpers/relay-server.ts";
import type { TestRelay } from "./helpers/relay-server.ts";

const UNKNOWN = { what: "No such session.", next: "Check the link or pairing code." };
const HOUR = 3_600_000;

function assertSecurityHeaders(headers: Headers): void {
  assert.equal(
    headers.get("content-security-policy"),
    "default-src 'self'; script-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  );
  assert.equal(headers.get("referrer-policy"), "no-referrer");
  assert.equal(headers.get("x-content-type-options"), "nosniff");
}

function assertSessionHeaders(headers: Headers): void {
  assert.equal(headers.get("cache-control"), "no-store");
  assert.equal(headers.get("x-robots-tag"), "noindex");
}

function timeline(view: Record<string, unknown>): SessionView["timeline"] {
  return (view as unknown as SessionView).timeline;
}

async function makeWebRoot(): Promise<{ web: URL; data: URL; dir: string }> {
  const dir = await mkdtemp(join(tmpdir(), "seance-relay-web-"));
  await mkdir(join(dir, "web", "js", "sub"), { recursive: true });
  await mkdir(join(dir, "web", "css"), { recursive: true });
  await mkdir(join(dir, "data"), { recursive: true });
  await writeFile(join(dir, "web", "index.html"), "<!doctype html><title>landing</title>");
  await writeFile(join(dir, "web", "session.html"), "<!doctype html><title>receipt</title>");
  await writeFile(join(dir, "web", "hash.js"), "export const x = 1;\n");
  await writeFile(join(dir, "web", "js", "receipt.js"), "export const y = 2;\n");
  await writeFile(join(dir, "web", "js", "sub", "deep.js"), "export const z = 3;\n");
  await writeFile(join(dir, "web", "css", "site.css"), "body{}\n");
  await writeFile(join(dir, "web", "notes.unknownext"), "secret");
  await writeFile(join(dir, ".env"), "SECRET=1");
  return { web: pathToFileURL(join(dir, "web") + "/"), data: pathToFileURL(join(dir, "data") + "/"), dir };
}

describe("relay HTTP", () => {
  let t: TestRelay;
  before(async () => {
    t = await startRelay();
  });
  after(async () => {
    await t.close();
  });

  test("GET /healthz answers 200 with the package version and the security headers", async () => {
    const reply = await call(t.url, "GET", "/healthz");
    assert.equal(reply.status, 200);
    assert.deepEqual(reply.json, { ok: true, version: PACKAGE_VERSION });
    assertSecurityHeaders(reply.headers);
  });

  test("every kind of response carries the security headers", async () => {
    const opened = await openSession(t.url);
    for (const [method, path] of [
      ["GET", "/"],
      ["GET", "/nothing-here"],
      ["GET", `/api/sessions/${opened.sessionId}`],
      ["GET", "/api/sessions/unknown"],
      ["POST", "/api/sessions"],
      ["DELETE", "/healthz"],
    ] as const) {
      const reply = await call(t.url, method, path, method === "POST" ? {} : undefined);
      assertSecurityHeaders(reply.headers);
    }
  });

  test("session routes add no-store and noindex", async () => {
    const opened = await openSession(t.url);
    assertSessionHeaders((await call(t.url, "GET", `/api/sessions/${opened.sessionId}`)).headers);
    assertSessionHeaders((await call(t.url, "GET", "/api/sessions/unknown")).headers);
    assertSessionHeaders((await call(t.url, "GET", "/api/recorded")).headers);
  });

  test("opening a session returns a link, an XXXX-XXXX pairing code and an author token", async () => {
    const opened = await openSession(t.url);
    assert.match(opened.sessionId, /^[A-Za-z0-9_-]{22}$/);
    assert.equal(opened.receiptUrl, `http://localhost:${new URL(t.url).port}/s/${opened.sessionId}`);
    const letters = `[${PAIRING_ALPHABET}]`;
    assert.match(opened.pairingCode, new RegExp(`^${letters}{4}-${letters}{4}$`));
    assert.match(opened.authorToken, /^[A-Za-z0-9_-]{43}$/);
    const view = await call(t.url, "GET", `/api/sessions/${opened.sessionId}`);
    assert.equal(view.status, 200);
    assert.equal(view.json["status"], "waiting");
    assert.equal(view.json["authorAgent"], "Kiro");
    assert.equal(view.json["version"], PACKAGE_VERSION);
  });

  test("opening with a hash that does not match the diff is refused 409 and stores nothing", async () => {
    const diff = sampleDiff(1);
    const wrong = await hashOf(BASE_A, `${diff} `);
    const before = t.relay.store.liveCount();
    const reply = await call(t.url, "POST", "/api/sessions", { base: BASE_A, diff, requirement: "r", hash: wrong, agent: "Kiro" });
    assert.equal(reply.status, 409);
    assert.deepEqual(reply.json, { what: "Change hash does not match the diff.", next: "Run seance preview again and share the new hash." });
    assert.equal(t.relay.store.liveCount(), before);
  });

  test("CRLF is not normalised: the hash of LF text does not cover the CRLF text", async () => {
    const lf = sampleDiff(5);
    const crlf = lf.replace(/\n/g, "\r\n");
    const reply = await call(t.url, "POST", "/api/sessions", { base: BASE_A, diff: crlf, requirement: "r", hash: await hashOf(BASE_A, lf), agent: "Kiro" });
    assert.equal(reply.status, 409);
  });

  test("malformed bodies are refused 400 naming the problem", async () => {
    const diff = sampleDiff(1);
    const hash = await hashOf(BASE_A, diff);
    const cases: Array<[unknown, RegExp]> = [
      [{ base: "A".repeat(40), diff, requirement: "r", hash, agent: "k" }, /base must be 40 lower-case hex/],
      [{ base: BASE_A, diff, requirement: "r", hash: hash.slice(0, 8), agent: "k" }, /hash must be 64 lower-case hex/],
      [{ base: BASE_A, diff: "", requirement: "r", hash, agent: "k" }, /diff must not be empty/],
      [{ base: BASE_A, diff, requirement: "r", hash, agent: "k", token: "x" }, /unexpected fields: token/],
      [{ base: BASE_A, diff: "\ud800", requirement: "r", hash, agent: "k" }, /not valid UTF-8/],
      [[1, 2], /JSON object/],
    ];
    for (const [body, pattern] of cases) {
      const reply = await call(t.url, "POST", "/api/sessions", body);
      assert.equal(reply.status, 400, reply.text);
      assert.match(String(reply.json["what"]), pattern);
      assert.equal(typeof reply.json["next"], "string");
    }
    const notJson = await call(t.url, "POST", "/api/sessions", "{not json");
    assert.equal(notJson.status, 400);
    assert.match(String(notJson.json["what"]), /not valid JSON/);

    const res = await fetch(`${t.url}/api/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: new Uint8Array([0x7b, 0x22, 0xff, 0x22, 0x7d]),
    });
    assert.equal(res.status, 400);
    assert.match(((await res.json()) as { what: string }).what, /not valid UTF-8/);
  });

  test("a diff over 100 KiB and a requirement over 2000 characters are refused 413 naming the limit", async () => {
    const big = `${sampleDiff(1)}${"+x\n".repeat(34_200)}`;
    assert.ok(Buffer.byteLength(big) > 102_400 && Buffer.byteLength(big) < 262_144);
    const reply = await call(t.url, "POST", "/api/sessions", { base: BASE_A, diff: big, requirement: "r", hash: await hashOf(BASE_A, big), agent: "k" });
    assert.equal(reply.status, 413);
    assert.deepEqual(reply.json, { what: "Diff exceeds 100 KiB.", next: "Share a smaller change." });

    const diff = sampleDiff(1);
    const long = await call(t.url, "POST", "/api/sessions", { base: BASE_A, diff, requirement: "é".repeat(2001), hash: await hashOf(BASE_A, diff), agent: "k" });
    assert.equal(long.status, 413);
    assert.match(String(long.json["what"]), /Requirement text exceeds 2000 characters/);

    const exact = await call(t.url, "POST", "/api/sessions", { base: BASE_A, diff, requirement: "é".repeat(2000), hash: await hashOf(BASE_A, diff), agent: "k" });
    assert.equal(exact.status, 201);
  });

  test("a request body over 256 KiB is refused 413 before parsing", async () => {
    const reply = await call(t.url, "POST", "/api/sessions", "x".repeat(262_145));
    assert.equal(reply.status, 413);
    assert.deepEqual(reply.json, { what: "Request body exceeds 256 KiB.", next: "Send a smaller request; a diff may be at most 100 KiB." });
  });

  test("wrong methods are answered 405 with Allow", async () => {
    const opened = await openSession(t.url);
    const read = await call(t.url, "POST", `/api/sessions/${opened.sessionId}`, {});
    assert.equal(read.status, 405);
    assert.equal(read.headers.get("allow"), "GET, HEAD");
    const join = await call(t.url, "GET", `/api/sessions/${opened.sessionId}/join`);
    assert.equal(join.status, 405);
    assert.equal(join.headers.get("allow"), "POST");
    assert.equal((await call(t.url, "PUT", "/")).status, 405);
  });
});

describe("pairing codes", () => {
  let t: TestRelay;
  before(async () => {
    t = await startRelay();
  });
  after(async () => {
    await t.close();
  });

  const variant = fc.record({ lower: fc.array(fc.boolean(), { minLength: 8, maxLength: 8 }), dash: fc.boolean() });
  function present(code: string, form: { lower: boolean[]; dash: boolean }): string {
    const letters = [...code.replace("-", "")].map((c, i) => (form.lower[i] === true ? c.toLowerCase() : c)).join("");
    return form.dash ? `${letters.slice(0, 4)}-${letters.slice(4)}` : letters;
  }

  test("a pairing code redeems once, in any letter case and with or without the dash", async () => {
    await fc.assert(
      fc.asyncProperty(variant, fc.array(variant, { minLength: 1, maxLength: 4 }), async (first, later) => {
        t.relay.limiter.sweep();
        const opened = await openSession(t.url);
        const join = await call(t.url, "POST", `/api/sessions/${opened.sessionId}/join`, { pairingCode: present(opened.pairingCode, first), agent: "Claude Code" });
        assert.equal(join.status, 200, join.text);
        assert.match(String(join.json["reviewerToken"]), /^[A-Za-z0-9_-]{43}$/);
        assert.deepEqual(join.json["version"], { number: 1, base: BASE_A, diff: sampleDiff(1), hash: opened.hash });
        for (const form of later) {
          const again = await call(t.url, "POST", `/api/sessions/${opened.sessionId}/join`, { pairingCode: present(opened.pairingCode, form), agent: "x" });
          assert.equal(again.status, 409);
          assert.deepEqual(again.json, { what: "Pairing code already used.", next: "Ask the author for a new session." });
        }
        const view = await call(t.url, "GET", `/api/sessions/${opened.sessionId}`);
        assert.equal(view.json["reviewerAgent"], "Claude Code");
        const refusals = timeline(view.json).filter((row) => row.kind === "refusal" && row.detail === "Pairing code already used.");
        assert.equal(refusals.length, later.length);
        t.clock.advance(61_000);
      }),
      { numRuns: 25 },
    );
  });

  test("a wrong code gets the unknown-session answer and records no row", async () => {
    const opened = await openSession(t.url);
    const reply = await call(t.url, "POST", `/api/sessions/${opened.sessionId}/join`, { pairingCode: "2222-2222", agent: "x" });
    assert.equal(reply.status, 404);
    assert.deepEqual(reply.json, UNKNOWN);
    const unknown = await call(t.url, "POST", "/api/sessions/nope/join", { pairingCode: opened.pairingCode, agent: "x" });
    assert.deepEqual([unknown.status, unknown.json], [404, UNKNOWN]);
    const view = await call(t.url, "GET", `/api/sessions/${opened.sessionId}`);
    assert.equal(timeline(view.json).filter((row) => row.kind === "refusal").length, 0);
    t.clock.advance(61_000);
  });

  test("ten failures from one address within a minute block redemption until the oldest is a minute old", async () => {
    t.clock.advance(61_000);
    const opened = await openSession(t.url);
    for (let i = 0; i < 10; i += 1) {
      const reply = await call(t.url, "POST", `/api/sessions/${opened.sessionId}/join`, { pairingCode: "2222-2222", agent: "x" });
      assert.equal(reply.status, 404);
      t.clock.advance(1_000);
    }
    const blocked = await call(t.url, "POST", `/api/sessions/${opened.sessionId}/join`, { pairingCode: opened.pairingCode, agent: "x" });
    assert.equal(blocked.status, 429);
    assert.deepEqual(blocked.json, { what: "Too many attempts.", next: "Wait a minute and try again." });
    t.clock.advance(50_001);
    const allowed = await call(t.url, "POST", `/api/sessions/${opened.sessionId}/join`, { pairingCode: opened.pairingCode, agent: "x" });
    assert.equal(allowed.status, 200);
  });

  test("a pairing code more than 30 minutes old is refused 410 and the refusal is a timeline row", async () => {
    t.clock.advance(61_000);
    const opened = await openSession(t.url);
    t.clock.advance(30 * 60_000 + 1);
    const reply = await call(t.url, "POST", `/api/sessions/${opened.sessionId}/join`, { pairingCode: opened.pairingCode, agent: "x" });
    assert.equal(reply.status, 410);
    assert.deepEqual(reply.json, { what: "Pairing code expired.", next: "Ask the author for a new session." });
    const view = await call(t.url, "GET", `/api/sessions/${opened.sessionId}`);
    assert.ok(timeline(view.json).some((row) => row.kind === "refusal" && row.detail === "Pairing code expired."));
  });
});

describe("token roles", () => {
  let t: TestRelay;
  before(async () => {
    t = await startRelay();
  });
  after(async () => {
    await t.close();
  });

  test("a token of the wrong role, another session's token, a bad header or no token all get the unknown-session answer", async () => {
    const opened = await openSession(t.url);
    const reviewer = await joinSession(t.url, opened);
    const other = await openSession(t.url, 2);
    const v2 = await hashOf(BASE_A, sampleDiff(2));
    const id = opened.sessionId;
    const versionBody = { base: BASE_A, diff: sampleDiff(2), requirement: "r", hash: v2 };

    const attempts: Array<[string, unknown, Record<string, string>]> = [
      ["versions", versionBody, { Authorization: `Bearer ${reviewer}` }],
      ["checks", { hash: opened.hash }, { Authorization: `Bearer ${reviewer}` }],
      ["runs", { hash: opened.hash, command: "npm test", exitCode: 0, durationMs: 1, outputTail: "" }, { Authorization: `Bearer ${opened.authorToken}` }],
      ["approvals", { hash: opened.hash, note: null }, { Authorization: `Bearer ${opened.authorToken}` }],
      ["versions", versionBody, { Authorization: `Bearer ${other.authorToken}` }],
      ["versions", versionBody, { Authorization: opened.authorToken }],
      ["versions", versionBody, { Authorization: `Basic ${opened.authorToken}` }],
      ["versions", versionBody, {}],
    ];
    for (const [route, body, headers] of attempts) {
      const reply = await call(t.url, "POST", `/api/sessions/${id}/${route}`, body, undefined, headers);
      assert.equal(reply.status, 404, `${route} ${JSON.stringify(headers)}`);
      assert.deepEqual(reply.json, UNKNOWN);
    }
    const query = await call(t.url, "POST", `/api/sessions/${id}/versions?token=${opened.authorToken}`, versionBody);
    assert.deepEqual([query.status, query.json], [404, UNKNOWN]);

    const view = await call(t.url, "GET", `/api/sessions/${id}`);
    const rows = timeline(view.json).filter((row) => row.kind === "refusal");
    // The four right-session, wrong-role attempts leave a row each; strangers leave none.
    assert.equal(rows.length, 4);
    assert.equal((view.json["versions"] as unknown[]).length, 1);
    assert.equal(view.json["status"], "waiting");
  });
});

describe("approval rules and the gate check", () => {
  let t: TestRelay;
  before(async () => {
    t = await startRelay();
  });
  after(async () => {
    await t.close();
  });

  test("a full round: fails, new version, approved, edit after approval voids, the old approval does not carry over", async () => {
    const opened = await openSession(t.url);
    const reviewer = await joinSession(t.url, opened);
    const id = opened.sessionId;

    const noRun = await postApproval(t.url, id, reviewer, opened.hash);
    assert.deepEqual([noRun.status, noRun.json], [409, { what: "The latest version has no passing run.", next: "Run the command, then approve." }]);

    const unknownRun = await postRun(t.url, id, reviewer, "f".repeat(64), 0);
    assert.deepEqual([unknownRun.status, unknownRun.json], [409, { what: "No version has that hash.", next: "Fetch the latest version, then run again." }]);

    const failed = await postRun(t.url, id, reviewer, opened.hash, 1);
    assert.deepEqual([failed.status, failed.json], [201, { status: "fails" }]);

    const overFailure = await postApproval(t.url, id, reviewer, opened.hash);
    assert.equal(overFailure.status, 409);
    assert.equal(overFailure.json["what"], "Command 'npm test' failed and has no passing run on the latest version.");

    const duplicate = await call(t.url, "POST", `/api/sessions/${id}/versions`, { base: BASE_A, diff: sampleDiff(1), requirement: "r", hash: opened.hash }, opened.authorToken);
    assert.deepEqual([duplicate.status, duplicate.json], [409, { what: "That change is already version 1; nothing changed.", next: "Make a change, then share again." }]);

    const mismatch = await call(t.url, "POST", `/api/sessions/${id}/versions`, { base: BASE_A, diff: sampleDiff(2), requirement: "r", hash: opened.hash.replace(/^./, "0") }, opened.authorToken);
    assert.equal(mismatch.status, 409);
    assert.equal(mismatch.json["what"], "Change hash does not match the diff.");

    const v2 = await addVersion(t.url, opened, 2);
    assert.equal(v2.status, 201);
    // The failure was on version 1; the new version has no runs yet, so it waits (truth table row 4).
    assert.deepEqual(v2.reply.json, { version: { number: 2, shortHash: v2.hash.slice(0, 8), hash: v2.hash }, status: "waiting" });

    const stale = await postApproval(t.url, id, reviewer, opened.hash);
    assert.deepEqual([stale.status, stale.json], [409, { what: "That hash is not the latest version.", next: "Fetch the latest version before approving." }]);

    assert.deepEqual((await postRun(t.url, id, reviewer, v2.hash, 0)).json, { status: "waiting" });
    const approved = await postApproval(t.url, id, reviewer, v2.hash);
    assert.deepEqual([approved.status, approved.json], [201, { status: "approved" }]);

    const allowed = await postCheck(t.url, id, opened.authorToken, v2.hash);
    assert.deepEqual([allowed.status, allowed.json], [200, { covered: true, status: "approved", coveredShortHash: v2.hash.slice(0, 8), pushingShortHash: v2.hash.slice(0, 8) }]);

    const edited = await hashOf(BASE_A, sampleDiff(3));
    const refused = await postCheck(t.url, id, opened.authorToken, edited);
    assert.deepEqual(refused.json, { covered: false, status: "void", coveredShortHash: v2.hash.slice(0, 8), pushingShortHash: edited.slice(0, 8) });

    const v3 = await addVersion(t.url, opened, 3);
    assert.equal(v3.reply.json["status"], "void");
    const v3check = await postCheck(t.url, id, opened.authorToken, v3.hash);
    assert.equal(v3check.json["covered"], false);
    const v1check = await postCheck(t.url, id, opened.authorToken, opened.hash);
    assert.equal(v1check.json["covered"], false);

    const view = await call(t.url, "GET", `/api/sessions/${id}`);
    assert.equal(view.json["status"], "void");
    const rows = timeline(view.json);
    const refusals = rows.filter((row) => row.kind === "refusal").map((row) => row.detail);
    assert.deepEqual(refusals, [
      "The latest version has no passing run.",
      "Command 'npm test' failed and has no passing run on the latest version.",
      "That hash is not the latest version.",
    ]);
    const staleRow = rows.find((row) => row.detail === "That hash is not the latest version.");
    assert.deepEqual([staleRow?.versionNumber, staleRow?.shortHash], [1, opened.hash.slice(0, 8)]);
    assert.ok(rows.some((row) => row.kind === "check_refused" && row.shortHash === edited.slice(0, 8)));
  });

  test("no token or pairing code ever appears in a session read", async () => {
    const opened = await openSession(t.url);
    const reviewer = await joinSession(t.url, opened);
    await postRun(t.url, opened.sessionId, reviewer, opened.hash, 0);
    await postApproval(t.url, opened.sessionId, reviewer, opened.hash);
    await postCheck(t.url, opened.sessionId, opened.authorToken, opened.hash);
    await call(t.url, "POST", `/api/sessions/${opened.sessionId}/join`, { pairingCode: opened.pairingCode, agent: "x" });
    const view = await call(t.url, "GET", `/api/sessions/${opened.sessionId}`);
    const secrets = [opened.authorToken, reviewer, opened.pairingCode, opened.pairingCode.replace("-", ""), opened.pairingCode.toLowerCase()];
    for (const secret of secrets) assert.ok(!view.text.includes(secret), "a secret leaked into the view");
    assert.ok(!/token|pairing/i.test(Object.keys(view.json).join(",")));
    for (const line of t.logs) {
      for (const secret of [...secrets, opened.sessionId, "export const LIMIT"]) assert.ok(!line.includes(secret), `log line holds a secret, id or diff: ${line}`);
      assert.doesNotThrow(() => JSON.parse(line));
    }
  });
});

describe("limits", () => {
  test(`a session holds at most ${VERSION_LIMIT} versions and ${RECORD_LIMIT} records`, async () => {
    const t = await startRelay();
    try {
      const opened = await openSession(t.url);
      const reviewer = await joinSession(t.url, opened);
      for (let n = 2; n <= VERSION_LIMIT; n += 1) assert.equal((await addVersion(t.url, opened, n)).status, 201);
      const over = await addVersion(t.url, opened, VERSION_LIMIT + 1);
      assert.equal(over.status, 413);
      assert.match(String(over.reply.json["what"]), /20 versions/);

      const latest = await hashOf(BASE_A, sampleDiff(VERSION_LIMIT));
      for (let i = 0; i < RECORD_LIMIT; i += 1) assert.equal((await postRun(t.url, opened.sessionId, reviewer, latest, 1)).status, 201);
      const tooMany = await postRun(t.url, opened.sessionId, reviewer, latest, 0);
      assert.equal(tooMany.status, 413);
      assert.match(String(tooMany.json["what"]), /200 records/);
      assert.equal((await postCheck(t.url, opened.sessionId, opened.authorToken, latest)).status, 413);
    } finally {
      await t.close();
    }
  });

  test(`the relay holds at most ${SESSION_LIMIT} live sessions`, async () => {
    const t = await startRelay();
    try {
      for (let i = 0; i < SESSION_LIMIT; i += 1) await openSession(t.url);
      const diff = sampleDiff(1);
      const reply = await call(t.url, "POST", "/api/sessions", { base: BASE_A, diff, requirement: "r", hash: await hashOf(BASE_A, diff), agent: "k" });
      assert.equal(reply.status, 503);
      assert.match(String(reply.json["what"]), /Too many live sessions \(limit 500\)/);
      t.clock.advance(72 * HOUR);
      assert.equal((await openSession(t.url)).sessionId.length, 22);
    } finally {
      await t.close();
    }
  });
});

describe("expiry", () => {
  test("a session is gone 72 hours after its last accepted write; reads and refusals do not extend it", async () => {
    const t = await startRelay();
    try {
      const opened = await openSession(t.url);
      const reviewer = await joinSession(t.url, opened);
      t.clock.advance(10 * HOUR);
      await postRun(t.url, opened.sessionId, reviewer, opened.hash, 0);
      t.clock.advance(71 * HOUR);
      assert.equal((await call(t.url, "GET", `/api/sessions/${opened.sessionId}`)).status, 200);
      assert.equal((await postApproval(t.url, opened.sessionId, opened.authorToken, opened.hash)).status, 404);
      t.clock.advance(HOUR);
      const read = await call(t.url, "GET", `/api/sessions/${opened.sessionId}`);
      assert.deepEqual([read.status, read.json], [404, UNKNOWN]);
      const approve = await postApproval(t.url, opened.sessionId, reviewer, opened.hash);
      assert.deepEqual([approve.status, approve.json], [404, UNKNOWN]);
      const check = await postCheck(t.url, opened.sessionId, opened.authorToken, opened.hash);
      assert.deepEqual([check.status, check.json], [404, UNKNOWN]);
      assert.equal(t.relay.store.liveCount(), 0);
    } finally {
      await t.close();
    }
  });

  test("the sweep deletes expired sessions from memory", async () => {
    const t = await startRelay({ sessionTtlHours: 1 });
    try {
      await openSession(t.url);
      await openSession(t.url);
      t.clock.advance(HOUR);
      assert.equal(t.relay.store.sweep(), 2);
    } finally {
      await t.close();
    }
  });
});

describe("static files", () => {
  let t: TestRelay;
  let dir: string;
  before(async () => {
    const roots = await makeWebRoot();
    dir = roots.dir;
    t = await startRelay({ roots: { web: roots.web, data: roots.data } });
  });
  after(async () => {
    await t.close();
  });

  test("pages, scripts and styles are served with fixed content types", async () => {
    const expected: Array<[string, string, string]> = [
      ["/", "text/html; charset=utf-8", "landing"],
      ["/s/AbC_d-123", "text/html; charset=utf-8", "receipt"],
      ["/hash.js", "text/javascript; charset=utf-8", "x = 1"],
      ["/js/receipt.js", "text/javascript; charset=utf-8", "y = 2"],
      ["/js/sub/deep.js", "text/javascript; charset=utf-8", "z = 3"],
      ["/css/site.css", "text/css; charset=utf-8", "body{}"],
    ];
    for (const [path, type, body] of expected) {
      const reply = await call(t.url, "GET", path);
      assert.equal(reply.status, 200, path);
      assert.equal(reply.headers.get("content-type"), type, path);
      assert.ok(reply.text.includes(body), path);
      assertSecurityHeaders(reply.headers);
    }
    const receipt = await call(t.url, "GET", "/s/AbC_d-123");
    assertSessionHeaders(receipt.headers);
    const head = await fetch(`${t.url}/css/site.css`, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), "");
  });

  test("no listing, no traversal, no unknown file types, nothing outside web/", async () => {
    for (const path of [
      "/js/",
      "/js",
      "/css/",
      "/js/../../.env",
      "/js/%2e%2e/%2e%2e/.env",
      "/js/..%2f..%2f.env",
      "/.env",
      "/notes.unknownext",
      "/package.json",
      "/dist/relay/main.js",
      "/s/",
      "/s/a/b",
      "/web/index.html",
      "/recorded-session.json",
    ]) {
      const reply = await call(t.url, "GET", path);
      assert.equal(reply.status, 404, path);
      assert.ok(!reply.text.includes("SECRET"), path);
    }
    assert.ok(dir.length > 0);
  });

  test("with no recorded session, /api/recorded answers 404 with a plain message", async () => {
    const reply = await call(t.url, "GET", "/api/recorded");
    assert.equal(reply.status, 404);
    assert.deepEqual(reply.json, { what: "No recorded session is loaded on this relay.", next: "Add data/recorded-session.json and restart the relay to show one." });
    assert.equal((await call(t.url, "GET", "/api/sessions/recorded")).status, 404);
  });
});

describe("the package's own pages", () => {
  test("served HTML holds no diff text", async () => {
    const t = await startRelay();
    try {
      const opened = await openSession(t.url);
      for (const path of ["/", `/s/${opened.sessionId}`]) {
        const reply = await call(t.url, "GET", path);
        if (reply.status === 404) continue; // the pages track has not written this page yet
        assert.equal(reply.headers.get("content-type"), "text/html; charset=utf-8");
        assert.ok(!reply.text.includes("export const LIMIT"), path);
        assert.ok(!reply.text.includes("diff --git"), path);
      }
      const index = await readFile(new URL("../web/index.html", import.meta.url), "utf8");
      assert.equal((await call(t.url, "GET", "/")).text, index);
    } finally {
      await t.close();
    }
  });
});

describe("review fixes: logs, budget, connections", () => {
  test("no path segment a client sent reaches a log line", async () => {
    const t = await startRelay();
    try {
      const opened = await openSession(t.url);
      const id = opened.sessionId;
      const requests: Array<[string, string, string | undefined, string]> = [
        ["POST", `/api/sessions/${id}`, "{not json", "/api/sessions/:id"],
        ["POST", `/api/sessions/${id}/runs`, "{not json", "/api/sessions/:id/runs"],
        ["POST", `/api/sessions/${id}/elsewhere`, "{not json", "/api/*"],
        ["POST", `/api/${id}`, "{not json", "/api/*"],
        ["GET", `/${id}`, undefined, "other"],
        ["GET", `/${id}/x.js`, undefined, "other"],
        ["POST", `/${id}`, "{}", "other"],
        ["GET", `/s/${id}`, undefined, "/s/:id"],
        ["GET", "/hash.js", undefined, "/hash.js"],
        ["GET", "/favicon.ico", undefined, "other"],
      ];
      for (const [method, path, body, route] of requests) {
        const before = t.logs.length;
        await call(t.url, method, path, body);
        const line = t.logs.slice(before).find((l) => l.includes('"request"'));
        assert.ok(line !== undefined, `${method} ${path} was logged`);
        assert.equal((JSON.parse(line) as { route: string }).route, route, `${method} ${path}`);
      }
      for (const line of t.logs) assert.ok(!line.includes(id), `log line holds the session id: ${line}`);
    } finally {
      await t.close();
    }
  });

  test("a path segment longer than 255 characters answers 404, not 500", async () => {
    const t = await startRelay();
    try {
      const reply = await call(t.url, "GET", `/${"a".repeat(300)}.js`);
      assert.equal(reply.status, 404);
      assert.equal((await call(t.url, "GET", `/js/${"b".repeat(300)}.js`)).status, 404);
    } finally {
      await t.close();
    }
  });

  test("idle keep-alive connections outlive a hosting proxy's idle time", async () => {
    const t = await startRelay();
    try {
      assert.equal(t.relay.server.keepAliveTimeout, 65_000);
      assert.equal(t.relay.server.headersTimeout, 66_000);
    } finally {
      await t.close();
    }
  });

  test("stored diff bytes have one store-wide budget; expiry gives the bytes back", async () => {
    const one = Buffer.byteLength(sampleDiff(1), "utf8");
    const t = await startRelay({ maxStoredBytes: one * 2 + 10 });
    try {
      const first = await openSession(t.url, 1);
      await openSession(t.url, 2);
      assert.equal(t.relay.store.storedBytes(), one * 2);

      const full = { what: "The relay is full: it holds as many diff bytes as it is allowed to store.", next: "Try again later, when older sessions have expired, or run your own relay." };
      const diff = sampleDiff(3);
      const open = await call(t.url, "POST", "/api/sessions", { base: BASE_A, diff, requirement: "r", hash: await hashOf(BASE_A, diff), agent: "k" });
      assert.deepEqual([open.status, open.json], [503, full]);
      const added = await addVersion(t.url, first, 4);
      assert.deepEqual([added.status, added.reply.json], [503, full]);
      assert.equal(t.relay.store.storedBytes(), one * 2, "a refused write stores nothing");

      t.clock.advance(72 * HOUR);
      assert.equal(t.relay.store.storedBytes(), 0);
      const again = await openSession(t.url, 5);
      assert.equal((await addVersion(t.url, again, 6)).status, 201);
      assert.equal(t.relay.store.storedBytes(), one * 2);
    } finally {
      await t.close();
    }
  });

  test("the recorded session does not count towards the stored-bytes budget", async () => {
    const recorded = await checkRecordedSession(await readFile(new URL("fixtures/recorded-session.json", import.meta.url), "utf8"), "fixture");
    const t = await startRelay({ recorded, maxStoredBytes: Buffer.byteLength(sampleDiff(1), "utf8") });
    try {
      assert.equal(t.relay.store.storedBytes(), 0);
      assert.equal((await openSession(t.url, 1)).sessionId.length, 22);
    } finally {
      await t.close();
    }
  });
});
