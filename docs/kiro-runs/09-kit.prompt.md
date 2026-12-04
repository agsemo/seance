You are one of several Kiro agents building this project at the same time. Read `.kiro/steering/`, then `.kiro/specs/push-gate/requirements.md` and `design.md` before you write anything. `tasks.md` is still being written by the spec agent: read it if it is there, and if it is not, your scope is the rows of the design's "File layout and task ownership" table that match the files you own below. The design is the contract between agents: follow its file names, JSON shapes, function signatures and command lines exactly, so that the parts fit without anyone seeing the others' code.

Where a steering file and the spec disagree (for example the location of the session file), the spec wins.

Rules for working next to other agents:

- Implement only the tasks named below, and create or edit only the files you own. Never edit, move, reformat or delete any other file. Never edit `.kiro/specs/push-gate/tasks.md`.
- Never run `git commit`, `git checkout`, `git stash`, `git reset`, `git clean` or `git push` in this workspace. Commits are made after review.
- Never run `npm install` or change `package.json` unless the task below says you own it. If you need a dependency that is not installed, stop and say so in your report.
- If the design is ambiguous or wrong for your part, choose the simplest reading, keep going, and list the choice in your report. Do not redesign other parts.
- Tests: write them as the tasks require, run them (`node --test` on your own test files), and fix failures before you finish. Do not weaken a test to make it pass.
- Shell scripts must pass `shellcheck --severity=warning`. TypeScript must pass `npx tsc --noEmit` for your files.
- No placeholder code, no TODO left behind, no dead exports. Error messages say what happened and what to do next.

Finish with a short report: the files you wrote, the commands you ran with their results, each place you departed from the design and why, and anything another agent or the reviewer must know.

## Your task: the Kiro kit (every task in tasks.md for R7)

You own: `.kiro/hooks/push-gate.json`, `.kiro/hooks/push-gate.sh`, `.kiro/agents/seance-author.md`, `.kiro/settings/mcp.json`, `demo/reviewer.mcp.json`, `demo/reset.sh`, and the tests the design names for the hook script.

Facts measured on Kiro CLI 3.8.2 in a throwaway workspace today. Build on them:

- A hook file `.kiro/hooks/<name>.json` with `{"version":"v1","hooks":[{"name":"...","trigger":"PreToolUse","matcher":"...","action":{"type":"command","command":"..."},"timeout":20}]}` is loaded in `--no-interactive` runs.
- The command receives one JSON object on standard input. For a shell call it looks like `{"session_id":"...","hook_event_name":"PreToolUse","cwd":"/path","tool_name":"execute_bash","tool_input":{"command":"git push origin main","description":"...","cwd":null,"run_in_background":false,"timeout":null}}`.
- Exit code 2 denies the tool call, and the text on standard error is shown to the agent, which then reports it. Exit code 0 allows the call.
- MCP tools reach hooks as `tool_name` values like `mcp_<server>_<tool>`.

Requirements for the script:

- Read the event with Node (it is always installed here), not with `jq`.
- Let everything through that is not a shell call containing `git push` as a command (not as part of another word, and also when it follows `&&`, `;` or a `cd`).
- Otherwise run the gate (`node dist/cli.js check` from the repository root) and pass its exit code and message on: allowed means exit 0; blocked or unreachable means exit 2 with the gate's own line on standard error.
- If `dist/cli.js` does not exist, block and say to run `npm run build`.
- Test the script by piping sample events into it: a non-shell tool, a shell call without push, `git push` with a covering approval, with no approval, with the relay unreachable. Stub the gate through an environment variable that points at a different command, documented at the top of the script.
- `demo/reset.sh <target-dir>` creates two clones of this repository at its current HEAD, `author/` and `reviewer/`, runs `npm ci` and `npm run build` in each, and removes any `.seance/` in them. It refuses to touch a target directory that exists and was not created by it.
- The author agent's prompt follows `.kiro/steering/share-boundary.md` and includes it as a resource.

The local command line that the hook calls is being written right now by another agent. If `dist/cli.js` is not there when you want an end-to-end check, test with the stub and say so in your report.

## When you are done

1. Write your report to `docs/kiro-runs/09-kit.report.md` (you own this file too).
2. Then, as your very last action, run this shell command exactly: `echo 0 > <private-run-markers>/09-kit.done`
