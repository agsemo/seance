#!/usr/bin/env node
import { parseArgs } from "node:util";
import type { ParseArgsConfig } from "node:util";
import * as actions from "./local/actions.ts";
import type { ActionContext, ActionResult } from "./local/actions.ts";
import { describe, isFailure } from "./local/describe.ts";

const AGENT = "seance-cli";

const USAGE = `Usage: seance <command> [options]

Author:
  preview [--base <ref>]                                 show what share would send; sends nothing
  share --hash <hash> --requirement <text> [--base <ref>] send the previewed change
  check [--base <ref>]                                   the push gate: exit 0 only if an approval covers HEAD
  install-hook [--force]                                 write the git pre-push hook that runs check

Reviewer:
  join <receipt link> <pairing code>                     redeem the code, verify and apply the latest version
  fetch                                                  apply a newer version, if there is one
  run -- <command...>                                    run your command on the applied version and record it
  approve [--note <text>]                                approve the applied version

Both:
  send --id <unique-id> --text <message>                 send a message; reuse the ID only for retries
  messages [--after <id>]                               read up to 100 messages after the cursor
  status                                                 the status, versions, runs and what the approval covers

Every command takes --relay <url>; otherwise SEANCE_RELAY, then the session file, then the default relay.`;

type Options = NonNullable<ParseArgsConfig["options"]>;

const RELAY: Options = { relay: { type: "string" } };
const COMMANDS: Record<string, { options: Options; positionals: number }> = {
  send: { options: { ...RELAY, text: { type: "string" }, id: { type: "string" } }, positionals: 0 },
  messages: { options: { ...RELAY, after: { type: "string" } }, positionals: 0 },
  preview: { options: { ...RELAY, base: { type: "string" } }, positionals: 0 },
  share: { options: { ...RELAY, base: { type: "string" }, hash: { type: "string" }, requirement: { type: "string" } }, positionals: 0 },
  join: { options: RELAY, positionals: 2 },
  fetch: { options: RELAY, positionals: 0 },
  run: { options: RELAY, positionals: 0 },
  approve: { options: { ...RELAY, note: { type: "string" } }, positionals: 0 },
  status: { options: RELAY, positionals: 0 },
  check: { options: { ...RELAY, base: { type: "string" } }, positionals: 0 },
  "install-hook": { options: { force: { type: "boolean" } }, positionals: 0 },
};

class UsageError extends Error {
  readonly next: string;
  constructor(what: string, next: string) {
    super(what);
    this.next = next;
  }
}

function shellWord(word: string): string {
  return /^[A-Za-z0-9_./,:=@%+-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`;
}

function stringOption(values: Record<string, unknown>, name: string): string | undefined {
  const value = values[name];
  return typeof value === "string" ? value : undefined;
}

function required(values: Record<string, unknown>, name: string, command: string): string {
  const value = stringOption(values, name);
  if (value === undefined) throw new UsageError(`seance ${command} needs --${name}.`, `Run seance ${command} --${name} <value>. See seance --help.`);
  return value;
}

async function dispatch(argv: string[]): Promise<ActionResult | null> {
  const [command, ...rest] = argv;
  if (command === undefined || command === "--help" || command === "-h" || command === "help") return null;
  const spec = COMMANDS[command];
  if (spec === undefined) throw new UsageError(`"${command}" is not a seance command.`, "Run seance --help to see the commands.");

  let args = rest;
  let words: string[] = [];
  if (command === "run") {
    const split = rest.indexOf("--");
    if (split === -1) throw new UsageError("seance run needs the command after --.", "Run seance run -- <command>, for example seance run -- npm test.");
    args = rest.slice(0, split);
    words = rest.slice(split + 1);
  }

  let parsed: { values: Record<string, unknown>; positionals: string[] };
  try {
    parsed = parseArgs({ args, options: spec.options, allowPositionals: spec.positionals > 0, strict: true });
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error), `See seance --help for the options of ${command}.`);
  }
  const { values, positionals } = parsed;
  if (positionals.length !== spec.positionals) {
    throw new UsageError(`seance ${command} takes ${spec.positionals} arguments, not ${positionals.length}.`, "See seance --help.");
  }

  const ctx: ActionContext = { cwd: process.cwd(), agent: AGENT, relayFlag: stringOption(values, "relay"), relayEnv: process.env["SEANCE_RELAY"] };
  const base = stringOption(values, "base");
  switch (command) {
    case "send": return actions.send(ctx, { text: required(values, "text", command), id: required(values, "id", command) });
    case "messages": return actions.messages(ctx, { after: Number(stringOption(values, "after") ?? "0") });
    case "preview":
      return actions.preview(ctx, { base });
    case "share":
      return actions.share(ctx, { hash: required(values, "hash", command), requirement: required(values, "requirement", command), base });
    case "join":
      return actions.join(ctx, { link: positionals[0] ?? "", pairingCode: positionals[1] ?? "" });
    case "fetch":
      return actions.fetchLatest(ctx);
    case "run":
      return actions.run(ctx, { command: words.length === 1 ? (words[0] ?? "") : words.map(shellWord).join(" ") });
    case "approve":
      return actions.approve(ctx, { note: stringOption(values, "note") });
    case "status":
      return actions.status(ctx);
    case "check":
      return actions.check(ctx, { base });
    default:
      return actions.installHook(ctx, { force: values["force"] === true });
  }
}

function exitCodeOf(result: ActionResult): number {
  if (result.kind === "check_unreachable") return 2;
  return isFailure(result) ? 1 : 0;
}

async function main(): Promise<void> {
  let result: ActionResult | null;
  try {
    result = await dispatch(process.argv.slice(2));
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`${error.message}\n${error.next}\n`);
      process.exitCode = 1;
      return;
    }
    throw error;
  }
  if (result === null) {
    process.stdout.write(`${USAGE}\n`);
    return;
  }
  const lines = describe(result, "cli");
  if (result.kind === "preview") {
    process.stdout.write(`${lines.slice(0, -1).join("\n")}\n\n${result.diff}${result.diff.endsWith("\n") ? "" : "\n"}\n${lines.at(-1) ?? ""}\n`);
  } else {
    (isFailure(result) ? process.stderr : process.stdout).write(`${lines.join("\n")}\n`);
  }
  process.exitCode = exitCodeOf(result);
}

main().catch((error: unknown) => {
  process.stderr.write(`seance stopped on an unexpected error: ${error instanceof Error ? error.message : String(error)}\nReport this with the command you ran.\n`);
  process.exitCode = 1;
});
