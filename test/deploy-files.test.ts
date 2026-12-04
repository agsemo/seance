// Files read by the hosting platform and by Kiro: render.yaml and the author agent.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { readConfig } from "../src/relay/config.ts";

const root = new URL("../", import.meta.url);

/** The `key: value` pairs under `envVars:` in render.yaml, read without a YAML parser. */
function envVars(yaml: string): Record<string, string> {
  const block = yaml.slice(yaml.indexOf("envVars:"));
  const pairs: Record<string, string> = {};
  for (const match of block.matchAll(/- key: (\S+)\n\s+value: (\S+)/g)) {
    pairs[match[1] ?? ""] = (match[2] ?? "").replace(/^"|"$/g, "");
  }
  return pairs;
}

test("render.yaml sets the public address and one trusted proxy, and starts the built relay", async () => {
  const yaml = await readFile(new URL("render.yaml", root), "utf8");
  assert.match(yaml, /^ {4}startCommand: npm start$/m);
  const vars = envVars(yaml);
  assert.deepEqual(vars, { SEANCE_PUBLIC_URL: "https://seance-relay.onrender.com", SEANCE_TRUST_PROXY: "1" });
  const config = readConfig(vars);
  assert.equal(config.publicUrl, "https://seance-relay.onrender.com");
  assert.equal(config.trustProxy, true);
});

test("the author agent names no command that does not exist", async () => {
  const agent = await readFile(new URL(".kiro/agents/seance-author.md", root), "utf8");
  assert.doesNotMatch(agent, /seance end/);
});
