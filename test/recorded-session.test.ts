import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { describe, test } from "node:test";
import { RECORDED_SESSION_ID } from "../src/relay/config.ts";
import { RecordedSessionError, checkRecordedSession, loadRecordedSession } from "../src/relay/recorded.ts";
import { call, startRelay } from "./helpers/relay-server.ts";

const DATA_FILE = new URL("../data/recorded-session.json", import.meta.url);
const FIXTURE_FILE = new URL("fixtures/recorded-session.json", import.meta.url);

async function exists(file: URL): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

async function assertServedReadOnly(text: string): Promise<void> {
  const recorded = await checkRecordedSession(text, "recording");
  const t = await startRelay({ recorded });
  try {
    const viaRecorded = await call(t.url, "GET", "/api/recorded");
    assert.equal(viaRecorded.status, 200);
    assert.equal(viaRecorded.json["id"], RECORDED_SESSION_ID);
    assert.equal(viaRecorded.headers.get("cache-control"), "no-store");
    const viaId = await call(t.url, "GET", `/api/sessions/${RECORDED_SESSION_ID}`);
    assert.equal(viaId.status, 200);
    assert.equal(viaId.text, viaRecorded.text);
    assert.deepEqual({ ...viaId.json, id: recorded.id }, JSON.parse(text));

    const latest = recorded.versions.at(-1);
    assert.ok(latest !== undefined);
    const readOnly = { what: "The recorded session is read-only.", next: "Open your own session with seance share." };
    const writes: Array<[string, unknown]> = [
      ["versions", { base: latest.base, diff: `${latest.diff}+\n`, requirement: "r", hash: "0".repeat(64) }],
      ["runs", { hash: latest.hash, command: "npm test", exitCode: 0, durationMs: 1, outputTail: "" }],
      ["approvals", { hash: latest.hash, note: null }],
      ["checks", { hash: latest.hash }],
      ["join", { pairingCode: "2222-2222", agent: "x" }],
    ];
    for (const [route, body] of writes) {
      const reply = await call(t.url, "POST", `/api/sessions/${RECORDED_SESSION_ID}/${route}`, body, "x".repeat(43));
      assert.equal(reply.status, 403, route);
      assert.deepEqual(reply.json, readOnly, route);
    }
    assert.equal((await call(t.url, "GET", "/api/recorded")).text, viaRecorded.text, "a write changed the recorded session");
  } finally {
    await t.close();
  }
}

describe("data/recorded-session.json", () => {
  test("validates, recomputes its hashes, holds no secrets and is served read-only at the fixed id", async (t) => {
    if (!(await exists(DATA_FILE))) {
      t.skip("data/recorded-session.json is not in the repository yet; it is added from a real session. The relay starts without it.");
      return;
    }
    const text = await readFile(DATA_FILE, "utf8");
    await checkRecordedSession(text, "data/recorded-session.json");
    await assertServedReadOnly(text);
  });

  test("a missing file loads as no recorded session", async () => {
    assert.equal(await loadRecordedSession(new URL("fixtures/does-not-exist.json", import.meta.url)), null);
  });
});

describe("the recorded-session checks, on the test fixture", () => {
  test("the fixture validates and is served read-only at the fixed id", async () => {
    const text = await readFile(FIXTURE_FILE, "utf8");
    const view = await loadRecordedSession(FIXTURE_FILE);
    assert.ok(view !== null);
    assert.equal(view.status, "void");
    await assertServedReadOnly(text);
  });

  test("a version whose hash does not recompute is refused", async () => {
    const view = JSON.parse(await readFile(FIXTURE_FILE, "utf8")) as { versions: Array<{ diff: string }> };
    const first = view.versions[0];
    assert.ok(first !== undefined);
    first.diff = first.diff.replace("LIMIT = 1", "LIMIT = 7");
    await assert.rejects(checkRecordedSession(JSON.stringify(view), "tampered"), (error: unknown) => {
      assert.ok(error instanceof RecordedSessionError);
      assert.match(error.message, /version 1 has hash .* but its base and diff give/);
      return true;
    });
  });

  test("a token field, a token-shaped string or a pairing-code-shaped string is refused", async () => {
    const view = JSON.parse(await readFile(FIXTURE_FILE, "utf8")) as Record<string, unknown> & { timeline: Array<{ detail: string }> };
    const cases: Array<Record<string, unknown>> = [
      { ...view, authorToken: "x" },
      { ...view, pairingCode: "ABCD-EF23" },
      { ...view, statusSentence: `Leaked ${"A".repeat(43)}` },
      { ...view, statusSentence: "Code ABCD-EF23 here" },
    ];
    for (const value of cases) {
      await assert.rejects(checkRecordedSession(JSON.stringify(value), "bad"), RecordedSessionError);
    }
    await assert.rejects(checkRecordedSession("{", "bad"), /not valid JSON/);
  });

  test("the scan reads parsed string values: a token after a newline inside a string is refused, naming the field", async () => {
    const view = JSON.parse(await readFile(FIXTURE_FILE, "utf8")) as Record<string, unknown> & { timeline: Array<Record<string, unknown>> };
    const row = view.timeline.findIndex((r) => typeof r["outputTail"] === "string");
    assert.ok(row >= 0, "the fixture has a run row with an output tail");
    const target = view.timeline[row];
    assert.ok(target !== undefined);
    target["outputTail"] = `line one\n${"Q".repeat(43)}\nline three`;
    await assert.rejects(checkRecordedSession(JSON.stringify(view), "bad"), (error: unknown) => {
      assert.ok(error instanceof RecordedSessionError);
      assert.match(error.message, new RegExp(`shaped like a token at timeline\\[${row}\\]\\.outputTail`));
      return true;
    });
    const nested = { ...view, statusSentence: `Tab\t${"Z".repeat(43)}` };
    await assert.rejects(checkRecordedSession(JSON.stringify(nested), "bad"), /shaped like a token at statusSentence/);
  });

  test("the pairing-code placeholder in help text is allowed; a real pairing-shaped string is still refused", async () => {
    const view = JSON.parse(await readFile(FIXTURE_FILE, "utf8")) as Record<string, unknown> & { timeline: Array<Record<string, unknown>> };
    const row = view.timeline.findIndex((r) => typeof r["outputTail"] === "string");
    const target = view.timeline[row];
    assert.ok(target !== undefined);
    target["outputTail"] = "usage: seance join <link> XXXX-XXXX\n";
    const loaded = await checkRecordedSession(JSON.stringify(view), "help text");
    assert.equal(loaded.timeline[row]?.outputTail, "usage: seance join <link> XXXX-XXXX\n");

    target["outputTail"] = "usage: seance join <link> XXXX-XXXX\njoined with K7QM-2RTV\n";
    await assert.rejects(checkRecordedSession(JSON.stringify(view), "bad"), (error: unknown) => {
      assert.ok(error instanceof RecordedSessionError);
      assert.match(error.message, new RegExp(`shaped like a pairing code at timeline\\[${row}\\]\\.outputTail`));
      return true;
    });
  });
});
