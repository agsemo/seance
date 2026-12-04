// Helpers for the end-to-end test: one stdio MCP client per clone, and the CLI run as a child process.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { TEST_GIT_ENV } from "./git-repo.ts";

const MCP_ENTRY = fileURLToPath(new URL("../../src/mcp.ts", import.meta.url));
const CLI_ENTRY = fileURLToPath(new URL("../../src/cli.ts", import.meta.url));

export interface ToolReply {
  tool: string;
  text: string;
  isError: boolean;
}

/** One agent: an MCP client connected to `seance-mcp` started in its clone. Every reply is kept. */
export interface Agent {
  name: string;
  replies: ToolReply[];
  protocolErrors: Error[];
  call(tool: string, args?: Record<string, unknown>): Promise<ToolReply>;
  close(): Promise<void>;
}

/** The child's environment. SEANCE_RELAY always names the test relay, so nothing can reach the default relay. */
function childEnv(relay: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(TEST_GIT_ENV)) if (value !== undefined) env[key] = value;
  env["SEANCE_RELAY"] = relay;
  return env;
}

/** `relay` is the test relay's address, set as SEANCE_RELAY as the MCP configs do. */
export async function startAgent(name: string, cwd: string, relay: string): Promise<Agent> {
  const transport = new StdioClientTransport({ command: process.execPath, args: [MCP_ENTRY], cwd, env: childEnv(relay), stderr: "pipe" });
  const client = new Client({ name, version: "1.0.0" });
  const replies: ToolReply[] = [];
  const protocolErrors: Error[] = [];
  client.onerror = (error) => protocolErrors.push(error);
  await client.connect(transport);
  return {
    name,
    replies,
    protocolErrors,
    async call(tool, args = {}) {
      const result = await client.callTool({ name: tool, arguments: args });
      const content = result.content as Array<{ type: string; text?: string }>;
      const reply = { tool, text: content.map((part) => part.text ?? "").join("\n"), isError: result.isError === true };
      replies.push(reply);
      return reply;
    },
    close: () => client.close(),
  };
}

export interface CliReply {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Run `seance <args>` from the sources in `cwd`. Async, so the in-process relay keeps serving. */
export function runCli(cwd: string, relay: string, args: string[]): Promise<CliReply> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI_ENTRY, ...args], { cwd, env: childEnv(relay), stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}
