import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { readFile } from "node:fs/promises";
import test from "node:test";
import fc from "fast-check";
import { changeHash, shortHash } from "../web/hash.js";
import { baseArb, diffBytesArb, RUNS } from "./helpers/arbitraries.ts";

type HashModule = typeof import("../web/hash.js");

const HEX_64 = /^[0-9a-f]{64}$/;
const BASE_ERROR = { message: "base must be 40 lower-case hex characters" };

// A second, separately evaluated copy of the module, as a browser or the relay's
// served copy would have.
const secondCopy = (await import(`../web/hash.js?copy=${process.pid}`)) as HashModule;

test("Feature: push-gate, Property 1: hash determinism and input dependence", async () => {
  await fc.assert(
    fc.asyncProperty(
      baseArb,
      diffBytesArb,
      fc.array(fc.tuple(baseArb, diffBytesArb), { maxLength: 3 }),
      async (base, diff, others) => {
        const first = await changeHash(base, diff);
        assert.match(first, HEX_64);
        // Unrelated calls before and in parallel change nothing.
        for (const [otherBase, otherDiff] of others) await changeHash(otherBase, otherDiff);
        const parallel = await Promise.all([
          changeHash(base, new Uint8Array(diff)),
          ...others.map(([otherBase, otherDiff]) => changeHash(otherBase, otherDiff)),
          secondCopy.changeHash(base, diff),
        ]);
        assert.equal(parallel[0], first);
        assert.equal(parallel.at(-1), first);
        // Node passes git's stdout Buffer straight in; it is a Uint8Array with the same bytes.
        assert.equal(await changeHash(base, Buffer.from(diff)), first);
      },
    ),
    { numRuns: RUNS },
  );
});

function changeByte(diff: Uint8Array, at: number, xor: number): Uint8Array {
  const out = new Uint8Array(diff);
  out[at] = (out[at] ?? 0) ^ xor;
  return out;
}

function insertByte(diff: Uint8Array, at: number, byte: number): Uint8Array {
  const out = new Uint8Array(diff.length + 1);
  out.set(diff.subarray(0, at));
  out[at] = byte;
  out.set(diff.subarray(at), at + 1);
  return out;
}

function deleteByte(diff: Uint8Array, at: number): Uint8Array {
  const out = new Uint8Array(diff.length - 1);
  out.set(diff.subarray(0, at));
  out.set(diff.subarray(at + 1), at);
  return out;
}

test("Feature: push-gate, Property 2: any changed diff byte changes the hash", async () => {
  await fc.assert(
    fc.asyncProperty(
      baseArb,
      fc.uint8Array({ minLength: 1, maxLength: 512 }),
      fc.nat(),
      fc.integer({ min: 1, max: 255 }),
      fc.integer({ min: 0, max: 255 }),
      async (base, diff, position, xor, inserted) => {
        const original = await changeHash(base, diff);
        assert.notEqual(await changeHash(base, changeByte(diff, position % diff.length, xor)), original);
        assert.notEqual(await changeHash(base, insertByte(diff, position % (diff.length + 1), inserted)), original);
        assert.notEqual(await changeHash(base, deleteByte(diff, position % diff.length)), original);
      },
    ),
    { numRuns: RUNS },
  );
});

test("Feature: push-gate, Property 2: CRLF is not normalised", async () => {
  const lineArb = fc.string({ maxLength: 20 }).map((line) => line.replace(/[\r\n]/g, ""));
  await fc.assert(
    fc.asyncProperty(baseArb, fc.array(lineArb, { minLength: 1, maxLength: 10 }), fc.nat(), async (base, lines, pick) => {
      const lf = new TextEncoder().encode(`${lines.join("\n")}\n`);
      const newlines = [...lf.keys()].filter((index) => lf[index] === 0x0a);
      const at = newlines[pick % newlines.length] ?? 0;
      const crlf = insertByte(lf, at, 0x0d);
      assert.notEqual(await changeHash(base, crlf), await changeHash(base, lf));
    }),
    { numRuns: RUNS },
  );
});

test("Feature: push-gate, Property 3: distinct bases give distinct hashes", async () => {
  await fc.assert(
    fc.asyncProperty(baseArb, baseArb, diffBytesArb, async (first, second, diff) => {
      fc.pre(first !== second);
      assert.notEqual(await changeHash(first, diff), await changeHash(second, diff));
    }),
    { numRuns: RUNS },
  );
});

test("Feature: push-gate, Property 3: bases differing in one character give distinct hashes", async () => {
  await fc.assert(
    fc.asyncProperty(baseArb, fc.nat({ max: 39 }), fc.integer({ min: 1, max: 15 }), diffBytesArb, async (base, at, shift, diff) => {
      const hex = "0123456789abcdef";
      const swapped = hex[(hex.indexOf(base[at] ?? "0") + shift) % 16] ?? "0";
      const other = `${base.slice(0, at)}${swapped}${base.slice(at + 1)}`;
      assert.notEqual(await changeHash(other, diff), await changeHash(base, diff));
    }),
    { numRuns: RUNS },
  );
});

const malformedBaseArb = fc
  .oneof(
    fc.string({ maxLength: 80 }),
    // One upper-case hex letter in an otherwise valid base.
    fc
      .tuple(baseArb, fc.nat({ max: 39 }), fc.constantFrom(..."ABCDEF"))
      .map(([base, at, letter]) => `${base.slice(0, at)}${letter}${base.slice(at + 1)}`),
    // One non-hex character.
    fc
      .tuple(baseArb, fc.nat({ max: 39 }), fc.constantFrom(..."gGxz -\n"))
      .map(([base, at, char]) => `${base.slice(0, at)}${char}${base.slice(at + 1)}`),
    // Wrong length: too short, too long, a 64-character (SHA-256 repository) id.
    baseArb.map((base) => base.slice(0, 39)),
    baseArb.map((base) => `${base}0`),
    fc.tuple(baseArb, baseArb).map(([a, b]) => `${a}${b}`.slice(0, 64)),
    // Surrounding whitespace is not trimmed.
    baseArb.map((base) => `${base}\n`),
    baseArb.map((base) => ` ${base}`),
  )
  .filter((base) => !/^[0-9a-f]{40}$/.test(base));

test("Feature: push-gate, Property 4: malformed base is rejected", async () => {
  await fc.assert(
    fc.asyncProperty(malformedBaseArb, diffBytesArb, async (base, diff) => {
      await assert.rejects(changeHash(base, diff), BASE_ERROR);
    }),
    { numRuns: RUNS },
  );
});

test("a diff that is not a Uint8Array is rejected, not silently hashed", async () => {
  const base = "0".repeat(40);
  const notBytes: unknown[] = ["diff --git a/x b/x\n", [100, 105], null, new Uint16Array(2)];
  for (const value of notBytes) {
    await assert.rejects(changeHash(base, value as Uint8Array), TypeError);
  }
});

test("shortHash is the first 8 characters", async () => {
  const hash = await changeHash("0".repeat(40), new Uint8Array());
  assert.equal(shortHash(hash), hash.slice(0, 8));
  assert.equal(shortHash(hash).length, 8);
});

interface HashVector {
  name: string;
  base: string;
  diff: string;
  hash: string;
  shortHash: string;
}

test("golden vectors pin the hash algorithm and the short hash", async () => {
  const vectors = JSON.parse(await readFile(new URL("./vectors/hash.json", import.meta.url), "utf8")) as HashVector[];
  assert.ok(vectors.length >= 4);
  for (const vector of vectors) {
    const actual = await changeHash(vector.base, new TextEncoder().encode(vector.diff));
    assert.equal(actual, vector.hash, vector.name);
    assert.equal(shortHash(actual), vector.shortHash, vector.name);
    assert.equal(await secondCopy.changeHash(vector.base, new TextEncoder().encode(vector.diff)), vector.hash, vector.name);
  }
});
