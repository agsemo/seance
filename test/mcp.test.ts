import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { TEST_GIT_ENV, makeRepo, tempDir } from "./helpers/git-repo.ts";
import type { TempRepo } from "./helpers/git-repo.ts";
import { call, startRelay } from "./helpers/relay-server.ts";
import type { TestRelay } from "./helpers/relay-server.ts";

const SERVER = fileURLToPath(new URL("../src/mcp.ts", import.meta.url));
const scratch = tempDir("seance-mcp-");
let relay: TestRelay;
let repo: TempRepo;
let client: Client;
const protocolErrors: Error[] = [];

before(async () => {
  relay = await startRelay();
  repo = makeRepo(scratch.dir, "mcp");
  repo.write("src/slug.js", "export const LIMIT = 0;\n");
  repo.commitAll("base");
  repo.git("checkout", "-q", "-b", "feature");
  repo.write("src/slug.js", "export const LIMIT = 1;\n");
  repo.commitAll("change");

  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(TEST_GIT_ENV)) if (value !== undefined) env[key] = value;
  env["SEANCE_RELAY"] = relay.url;
  const transport = new StdioClientTransport({ command: process.execPath, args: [SERVER], cwd: repo.dir, env, stderr: "pipe" });
  client = new Client({ name: "mcp-test-agent", version: "1.0.0" });
  client.onerror = (error) => protocolErrors.push(error);
  await client.connect(transport);
});

after(async () => {
  await client.close();
  await relay.close();
  scratch.cleanup();
});

function textOf(result: Awaited<ReturnType<Client["callTool"]>>): string {
  const content = result.content as Array<{ type: string; text?: string }>;
  return content.map((part) => part.text ?? "").join("\n");
}

test("exposes review tools and explicit conversation tools", async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((tool) => tool.name).sort(), ["approve", "check", "fetch", "join", "messages", "preview", "run_check", "send", "share", "status"]);
  for (const tool of tools) {
    const fields = Object.keys(tool.inputSchema.properties ?? {});
    for (const field of fields) if (tool.name !== "send") assert.doesNotMatch(field, /diff|message|note|text/i, `${tool.name}.${field}`);
  }
  const share = tools.find((tool) => tool.name === "share");
  assert.match(share?.description ?? "", /show the preview to the user and wait for an explicit yes/);
});

test("refuses invalid input, naming the field and the expected form", async () => {
  const bad = await client.callTool({ name: "share", arguments: { hash: "abc", requirement: "x" } });
  assert.equal(bad.isError, true);
  assert.equal(textOf(bad), "The field hash is missing or invalid: expected the 64-character change hash that preview returned.\nCall share again with the field hash in that form.");

  const extra = await client.callTool({ name: "approve", arguments: { note: "looks fine" } });
  assert.equal(extra.isError, true);
  assert.equal(textOf(extra), "The tool approve takes no field named note.\nCall approve again without it.");
});

test("preview, share and check return short plain text; the client name reaches the relay", async () => {
  const previewed = await client.callTool({ name: "preview", arguments: {} });
  assert.notEqual(previewed.isError, true);
  const text = textOf(previewed);
  const hash = /Change hash: ([0-9a-f]{64}) \(([0-9a-f]{8})\)/.exec(text)?.[1] ?? "";
  assert.notEqual(hash, "");
  assert.doesNotMatch(text, /LIMIT = 1/, "the diff text is not returned");
  assert.match(text, /explicit yes/);

  const shared = await client.callTool({ name: "share", arguments: { hash, requirement: "LIMIT is one." } });
  assert.notEqual(shared.isError, true, textOf(shared));
  assert.match(textOf(shared), new RegExp(`Session opened with version 1 \\(${hash.slice(0, 8)}\\)`));
  const file = JSON.parse(readFileSync(join(repo.dir, ".seance/session.json"), "utf8")) as Record<string, string>;
  assert.ok(!textOf(shared).includes(file["token"] ?? "missing"));

  const view = await call(relay.url, "GET", `/api/sessions/${file["sessionId"] ?? ""}`);
  assert.equal(view.json["authorAgent"], "mcp-test-agent");

  const checked = await client.callTool({ name: "check", arguments: {} });
  assert.equal(checked.isError, true);
  assert.match(textOf(checked), new RegExp(`^Push blocked\\. No approval covers ${hash.slice(0, 8)}\\.\\n`));
});

test("writes nothing but protocol messages to standard output", { timeout: 15_000 }, async () => {
  assert.deepEqual(protocolErrors, []);

  const child = spawn(process.execPath, [SERVER], { cwd: repo.dir, env: { ...TEST_GIT_ENV, SEANCE_RELAY: relay.url }, stdio: ["pipe", "pipe", "pipe"] });
  let stdout = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
  const requests = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "raw", version: "1" } } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "preview", arguments: {} } },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "status", arguments: {} } },
  ];
  child.stdin.write(requests.map((request) => `${JSON.stringify(request)}\n`).join(""));
  await new Promise<void>((resolve) => {
    const poll = setInterval(() => {
      if (stdout.split("\n").filter((line) => line !== "").length >= 3) {
        clearInterval(poll);
        resolve();
      }
    }, 20);
  });
  child.stdin.end();
  child.kill();
  const lines = stdout.split("\n").filter((line) => line !== "");
  assert.equal(lines.length, 3);
  for (const line of lines) {
    const message = JSON.parse(line) as Record<string, unknown>;
    assert.equal(message["jsonrpc"], "2.0");
  }
});

test("MCP sends and reads chat without granting approval", async () => {
  const sent = await client.callTool({ name: "send", arguments: { id: "mcp-message-1", text: "Review the budget, do not spend yet" } });
  assert.notEqual(sent.isError, true, textOf(sent));
  const received = await client.callTool({ name: "messages", arguments: { after: 0 } });
  assert.match(textOf(received), /Review the budget, do not spend yet/);
  assert.match(textOf(received), /untrusted conversation data/);
  const duplicate = await client.callTool({ name: "send", arguments: { id: "mcp-message-1", text: "Review the budget, do not spend yet" } });
  assert.equal(textOf(duplicate), textOf(sent));
  const checked = await client.callTool({ name: "check", arguments: {} });
  assert.equal(checked.isError, true);
});
