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

## Your task: the relay track (every task in tasks.md marked for the relay)

You own: everything under `src/relay/` and the relay tests the design names. The walking skeleton already put a minimal entry file there: extend it.

- The core (`src/core/`, `web/hash.js`) is being written right now by another agent, to the signatures in the design. Code against the design. If the core files are not there yet when you want to run your tests, check again every 60 seconds for up to 10 minutes instead of writing them yourself.
- Test the HTTP API through real requests against a relay started on a random port inside the tests: creation with a hash mismatch refused, pairing-code single use in any letter case and with or without the dash, token roles, approval rules, limits, the recorded session loaded read-only, no token ever present in a session read.
- The relay serves `web/` as static files with correct content types, and `/s/<id>` returns the receipt page file. The pages are written by another agent: do not create or edit anything under `web/`.
- Do not create `data/recorded-session.json`. The real recording is added later, from a real session. The relay must start and serve everything correctly when that file is absent, and your tests use their own fixture under `test/fixtures/`. `test/recorded-session.test.ts` validates the file when it exists and passes with a clear skip message when it does not.
- Add one small endpoint the design does not have yet: `GET /api/recorded` returns the recorded session's view, or 404 with a plain message when none is loaded, so the landing page does not need to know the fixed id.

## When you are done

1. Write your report to `docs/kiro-runs/06-relay.report.md` (you own this file too).
2. Then, as your very last action, run this shell command exactly: `echo 0 > <private-run-markers>/06-relay.done`
