You are a Kiro agent finishing this project. Read `.kiro/steering/`, then `.kiro/specs/push-gate/requirements.md`, `design.md` and `tasks.md` before you write anything. The design is the contract between agents: follow its file names, JSON shapes, function signatures and command lines exactly, so that the parts fit without anyone seeing the others' code.

Where a steering file and the spec disagree (for example the location of the session file), the spec wins.

Rules for working next to other agents:

- Implement only the tasks named below. Edit files you do not own only where your task below says you may. Never edit `.kiro/specs/push-gate/tasks.md`.
- Never run `git commit`, `git checkout`, `git stash`, `git reset`, `git clean` or `git push` in this workspace. Commits are made after review.
- Never run `npm install` or change `package.json` unless the task below says you own it. If you need a dependency that is not installed, stop and say so in your report.
- If the design is ambiguous or wrong for your part, choose the simplest reading, keep going, and list the choice in your report. Do not redesign other parts.
- Tests: write them as the tasks require, run them (`node --test` on your own test files), and fix failures before you finish. Do not weaken a test to make it pass.
- Shell scripts must pass `shellcheck --severity=warning`. TypeScript must pass `npx tsc --noEmit` for your files.
- No placeholder code, no TODO left behind, no dead exports. Error messages say what happened and what to do next.

Finish with a short report: the files you wrote, the commands you ran with their results, each place you departed from the design and why, and anything another agent or the reviewer must know.

## Your task: the README (task 6.1) and bringing the steering files up to date

You own `README.md` and the files under `.kiro/steering/`. Do not edit anything else.

The product is built and its tests pass. Read the reports in `docs/kiro-runs/` and the code before you write: the README must describe what the code does now, not what the design planned.

### README.md

Write it for a developer who has two minutes. Plain words, short sentences, no marketing language, no emoji. In this order:

1. The name and the claim in one sentence: an approval should not outlive the code it approved, and Kiro will not push without one that covers the exact code.
2. Two lines: the live page, `https://seance-relay.onrender.com`, and a line `Demo video: <link>` where the link text is the literal placeholder `VIDEO_URL` (it is filled in later).
3. "What it does": the loop as six numbered steps (preview, share, join, run, approve, gate), one or two sentences each.
4. "Try it in five minutes": commands a reader can paste, in order, using the deployed relay by default: clone, `npm ci`, `npm run build`, `demo/reset.sh <dir>` for two clones, then the author and reviewer commands for one full round with the command line. Run every command yourself in a temporary directory against a relay you start locally (`PORT=8792 npm start`, `SEANCE_RELAY=http://localhost:8792`) and paste real, shortened output under each step. Say what the reader sees when the push is refused.
5. "Use it with Kiro": how the MCP server is registered (`.kiro/settings/mcp.json`), the `seance-author` agent, the hook in `.kiro/hooks/` and what it does, `seance install-hook` for the git hook, and that the `share` tool must not be auto-approved. Then "Use it from another agent": `demo/reviewer.mcp.json` and one line on starting any MCP client with the clone as its working directory.
6. "How it works": the hash rule in one precise sentence, coverage is computed and never stored, the four statuses, what the relay keeps and for how long, and the limits it enforces.
7. "Limits": the four honest limits from R8, stated plainly, plus: the recorded session on the live page was made by one developer with two clones and two different agents on one machine.
8. "How this was built with Kiro": the spec in `.kiro/specs/push-gate/`, the steering files, the hook, the custom agent, the MCP registration, the property tests, and `docs/kiro-runs/` with every prompt and report. One short paragraph and a list of paths.
9. "Development": `npm run check`, `npm run build`, `npm start`, Node 24.
10. Licence: MIT.

Also state once, in "Limits" or at the end: no code from earlier projects is in this repository.

### Steering

Read each file under `.kiro/steering/` against the spec and the code as built. Where a steering file says something that is no longer true (for example where the session file lives, the size of the output tail, file names in the layout), correct that sentence. Keep each file under 130 lines. Do not rewrite what is still true.

Another agent is running the integration test at the same time and uses port 8791 and its own temporary directories: do not use that port, and do not stop processes you did not start. That agent may still correct small defects in the code while you write; before you finish, run your quick-start commands once more and make sure the output in the README is still what the code prints. The MCP `preview` tool returns the files, the line counts and the hash, not the diff text; `seance preview` in a terminal prints the full diff. `demo/reset.sh` needs network access for `npm ci`.

## When you are done

1. Write your report to `docs/kiro-runs/11-readme.report.md` (you own this file too).
2. Then, as your very last action, run this shell command exactly: `echo 0 > <private-run-markers>/11-readme.done`
