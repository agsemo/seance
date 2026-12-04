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

## Your task: the local track (every task in tasks.md marked for the local side)

You own: everything under `src/local/`, `src/cli.ts`, `src/mcp.ts` and the tests the design names for them.

- The core (`src/core/`, `web/hash.js`) and the relay (`src/relay/`) are being written right now by other agents, to the contract in the design. Code against the design. If a file you import is not there yet when you want to run your tests, check again every 60 seconds for up to 10 minutes instead of writing it yourself. For tests that need a relay, start the real one on a random port when it exists; until then test the git layer and the argument handling on their own.
- Test the git layer against real temporary repositories created inside the tests: the pinned diff command gives identical bytes on repeated runs and under hostile git configuration (set `diff.noprefix`, `diff.algorithm`, `core.quotepath`, `color.ui=always` and `diff.external` in the temporary repository and show the bytes do not change); `preview` refuses a dirty tree; `join` refuses a missing base and a dirty tree, and applies the diff so that the resulting tree equals the author's.
- The MCP server must work with any MCP client over stdio. It reports nothing on standard output except protocol messages. Each tool result is short plain text. The server passes the connecting client's name to the relay as the agent name for its role, so the receipt can show which agent each side used.
- `check` prints exactly the lines R3 gives, because a hook shows them to the author verbatim.

## When you are done

1. Write your report to `docs/kiro-runs/07-local.report.md` (you own this file too).
2. Then, as your very last action, run this shell command exactly: `echo 0 > <private-run-markers>/07-local.done`
