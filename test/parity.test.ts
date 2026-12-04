import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import * as source from "../web/hash.js";
import { startRelay } from "./helpers/relay-server.ts";
import type { TestRelay } from "./helpers/relay-server.ts";

interface Vector {
  name: string;
  base: string;
  diff: string;
  hash: string;
  shortHash: string;
}

type HashModule = typeof source;

let t: TestRelay;
before(async () => {
  t = await startRelay();
});
after(async () => {
  await t.close();
});

async function servedModule(): Promise<{ bytes: Buffer; module: HashModule; contentType: string | null }> {
  const res = await fetch(`${t.url}/hash.js`);
  assert.equal(res.status, 200);
  const bytes = Buffer.from(await res.arrayBuffer());
  const module = (await import(`data:text/javascript;base64,${bytes.toString("base64")}`)) as HashModule;
  return { bytes, module, contentType: res.headers.get("content-type") };
}

test("the relay serves web/hash.js byte for byte, as JavaScript", async () => {
  const { bytes, contentType } = await servedModule();
  const file = await readFile(new URL("../web/hash.js", import.meta.url));
  assert.ok(bytes.equals(file), "served /hash.js differs from web/hash.js");
  assert.equal(contentType, "text/javascript; charset=utf-8");
});

test("the served copy gives the golden-vector hashes, the same as the source module", async () => {
  const { module: served } = await servedModule();
  const vectors = JSON.parse(await readFile(new URL("vectors/hash.json", import.meta.url), "utf8")) as Vector[];
  assert.ok(vectors.length > 0);
  for (const vector of vectors) {
    const bytes = new TextEncoder().encode(vector.diff);
    const fromServed = await served.changeHash(vector.base, bytes);
    const fromSource = await source.changeHash(vector.base, bytes);
    assert.equal(fromServed, vector.hash, vector.name);
    assert.equal(fromSource, vector.hash, vector.name);
    assert.equal(served.shortHash(fromServed), vector.shortHash, vector.name);
  }
});
