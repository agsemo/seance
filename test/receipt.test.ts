// The receipt page's poll loop in a fake DOM: the relay notice and the per-poll time limit.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { afterEach, test } from "node:test";
import { installFakeDom, settle } from "./helpers/fake-dom.ts";
import type { FakeDocument, FakeElement, FakeTimers } from "./helpers/fake-dom.ts";

type FetchStub = (url: string, init: RequestInit) => Promise<Response>;

const RECEIPT = new URL("../web/js/receipt.js", import.meta.url);
let loads = 0;
const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

async function fixtureView(): Promise<string> {
  const parsed = JSON.parse(await readFile(new URL("fixtures/pages-session.json", import.meta.url), "utf8")) as { snapshots: unknown[] };
  return JSON.stringify(parsed.snapshots[1]);
}

/** Loads a fresh copy of receipt.js against a fake page with the given fetch, and lets its first poll run. */
async function openReceipt(fetchStub: FetchStub): Promise<{ document: FakeDocument; timers: FakeTimers; notice: FakeElement }> {
  const dom = installFakeDom("/s/AAAAAAAAAAAAAAAAAAAAAA");
  const savedFetch = globalThis.fetch;
  globalThis.fetch = fetchStub as typeof fetch;
  cleanups.push(() => {
    globalThis.fetch = savedFetch;
    dom.restore();
  });
  const notice = dom.document.createElement("p");
  notice.hidden = true;
  for (const [id, node] of [["notice", notice], ["session", dom.document.createElement("div")], ["announce", dom.document.createElement("p")]] as const) {
    dom.document.byId.set(id, node);
  }
  loads += 1;
  await import(`${RECEIPT.href}?load=${loads}`);
  await settle();
  return { document: dom.document, timers: dom.timers, notice };
}

async function pollAgain(timers: FakeTimers): Promise<void> {
  timers.runNext();
  await settle();
}

const CLOCK_TIME = /\d\d:\d\d:\d\d/;

test("failed polls before any view write the notice once, not every 2 seconds", async () => {
  const { timers, notice } = await openReceipt(() => Promise.reject(new TypeError("fetch failed")));
  for (let i = 0; i < 3; i += 1) await pollAgain(timers);
  assert.equal(notice.hidden, false);
  assert.deepEqual(notice.textWrites, ["Cannot reach the relay (fetch failed). Trying again every 2 seconds."]);
});

test("failed polls after a good view write the notice once and keep the time out of it", async () => {
  const body = await fixtureView();
  let up = true;
  const { timers, notice } = await openReceipt(() =>
    up ? Promise.resolve(new Response(body, { status: 200 })) : Promise.reject(new TypeError("fetch failed")),
  );
  await pollAgain(timers);
  assert.equal(notice.hidden, true);
  assert.deepEqual(notice.textWrites, [], "a good poll leaves a hidden, empty notice untouched");

  up = false;
  for (let i = 0; i < 4; i += 1) await pollAgain(timers);
  assert.equal(notice.hidden, false);
  assert.equal(notice.textWrites.length, 1);
  assert.equal(notice.textContent, "Cannot reach the relay. Showing the last view received; trying again every 2 seconds.");
  assert.doesNotMatch(notice.textContent, CLOCK_TIME);

  up = true;
  await pollAgain(timers);
  assert.equal(notice.hidden, true);
  assert.equal(notice.textWrites.length, 2);
});

test("each poll has an 8-second limit; a stalled request counts as a failed poll and the page polls on", async () => {
  const limits: number[] = [];
  const controllers: AbortController[] = [];
  const savedTimeout = Object.getOwnPropertyDescriptor(AbortSignal, "timeout");
  Object.defineProperty(AbortSignal, "timeout", {
    configurable: true,
    writable: true,
    value: (ms: number) => {
      limits.push(ms);
      const controller = new AbortController();
      controllers.push(controller);
      return controller.signal;
    },
  });
  cleanups.push(() => {
    if (savedTimeout !== undefined) Object.defineProperty(AbortSignal, "timeout", savedTimeout);
  });

  // A relay that accepts the connection and never answers: the request ends only when its signal aborts.
  const { timers, notice } = await openReceipt(
    (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      }),
  );
  assert.deepEqual(limits, [8000]);
  assert.equal(timers.pending.length, 0, "no new poll while the first one waits");
  assert.equal(notice.hidden, true);

  controllers[0]?.abort(new DOMException("The operation timed out.", "TimeoutError"));
  await settle();
  assert.equal(notice.hidden, false);
  assert.equal(notice.textContent, "Cannot reach the relay (no answer in 8 seconds). Trying again every 2 seconds.");
  assert.equal(timers.pending.length, 1);
  assert.equal(timers.pending[0]?.ms, 2000);

  await pollAgain(timers);
  assert.deepEqual(limits, [8000, 8000]);
});
