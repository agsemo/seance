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

## Your task: fit the parts together and write the end-to-end test (task 5)

The other tracks are finished: core, relay, local side, pages and the Kiro kit. Their reports are in `docs/kiro-runs/*.report.md`. Read every report first: each lists where its author departed from the design and what the other parts must know.

You own `test/e2e.test.ts` and `test/helpers/e2e-*.ts`. For this run you may also edit any source or test file where that is needed to make the parts fit, within these limits: change as little as possible; never weaken, skip or delete a test to make it pass; never change the hash rule, the coverage rule or the status rules; list every change outside your own files in your report with the file, the cause and the fix.

Do these in order.

1. Run `npm run build` and `npm run check`. Fix every failure at its cause. Where two parts disagree, the design decides which one is wrong.
2. Write the end-to-end test exactly as task 5 describes: the relay in-process on a random port, a tiny fixture repository, two temporary clones, two stdio MCP clients on `dist/mcp.js` (or the source entry, whichever the other tests use), and the whole round with the derived status asserted after every step. It must also assert that no tool result and no session view contains a token or the pairing code. No sleeps for timing.
3. Then prove the built product by hand. Start the built relay with `PORT=8791 npm start` in the background. Build two throwaway clones with `demo/reset.sh <dir>` in a new temporary directory. With the built command line (`node dist/cli.js`, `SEANCE_RELAY=http://localhost:8791`) run one full round: make a small commit in the author clone, `preview`, `share`, `join` in the reviewer clone, a failing `run`, a fix commit and version 2, `fetch`, a passing `run`, `approve`, `check` (allowed), one more commit, `check` (refused, both short hashes in the message), and a second `join` with the used pairing code in another letter case (refused). Put every command line and its real output in your report. Fetch `/`, `/s/<id>` and `/api/sessions/<id>` with curl and confirm the pages are served and the view holds no token and no pairing code. Stop the relay when you are done and check that nothing is left listening on the port.
4. If step 3 shows a defect or an unclear message, fix it and add a test that would have caught it.

The gate hook in `.kiro/hooks/` is live in this workspace: a shell command whose text contains the words git and push next to each other is checked by it. You never need to push here, and you must not.

Finish only when `npm run build` and `npm run check` both pass. Put the final test counts in your report.

## When you are done

1. Write your report to `docs/kiro-runs/10-integrate.report.md` (you own this file too).
2. Then, as your very last action, run this shell command exactly: `echo 0 > <private-run-markers>/10-integrate.done`
