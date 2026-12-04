// The relay's environment: public address fallback and the stored-bytes budget.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigError, DEFAULT_MAX_STORED_BYTES, readConfig } from "../src/relay/config.ts";

test("with SEANCE_PUBLIC_URL unset, the hosting platform's RENDER_EXTERNAL_URL builds the links", () => {
  assert.equal(readConfig({ RENDER_EXTERNAL_URL: "https://seance-fork.onrender.com" }).publicUrl, "https://seance-fork.onrender.com");
  assert.equal(readConfig({ SEANCE_PUBLIC_URL: "", RENDER_EXTERNAL_URL: "https://seance-fork.onrender.com/" }).publicUrl, "https://seance-fork.onrender.com");
});

test("SEANCE_PUBLIC_URL wins over RENDER_EXTERNAL_URL, and neither gives null", () => {
  const both = readConfig({ SEANCE_PUBLIC_URL: "https://seance.example.org", RENDER_EXTERNAL_URL: "https://seance-fork.onrender.com" });
  assert.equal(both.publicUrl, "https://seance.example.org");
  assert.equal(readConfig({}).publicUrl, null);
});

test("a malformed RENDER_EXTERNAL_URL is named in the error", () => {
  assert.throws(() => readConfig({ RENDER_EXTERNAL_URL: "not a url" }), (error: unknown) => {
    assert.ok(error instanceof ConfigError);
    assert.match(error.message, /^RENDER_EXTERNAL_URL is "not a url", which is not a URL\. Set SEANCE_PUBLIC_URL/);
    return true;
  });
});

test("SEANCE_MAX_STORED_BYTES defaults to 64 MiB and must be a positive whole number", () => {
  assert.equal(DEFAULT_MAX_STORED_BYTES, 64 * 1024 * 1024);
  assert.equal(readConfig({}).maxStoredBytes, DEFAULT_MAX_STORED_BYTES);
  assert.equal(readConfig({ SEANCE_MAX_STORED_BYTES: "1048576" }).maxStoredBytes, 1_048_576);
  for (const bad of ["0", "-1", "1.5", "64MiB", "99999999999999999999"]) {
    assert.throws(() => readConfig({ SEANCE_MAX_STORED_BYTES: bad }), /SEANCE_MAX_STORED_BYTES is .* Set it to a number/, bad);
  }
});
