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

## Your task: the core (every task in tasks.md that belongs to the core, before the three tracks)

You own: `web/hash.js` and its type declaration, everything under `src/core/`, and the core tests the design names (unit and property tests for the hash, the session reducer, coverage, the derived status and pairing codes).

- Other agents are writing the relay, the local side and the pages against the design right now. Export exactly the names and signatures the design gives. If you must change one, say so first thing in your report.
- Every property listed in R1 and R2 gets a fast-check property test. Use enough runs to mean something (at least 200 per property) and keep the whole core suite under 30 seconds.
- The reducer property tests must drive random sequences that mix valid and invalid actions, and check the invariants after every step, not only at the end.
- If a property test finds a real counterexample in your own code, keep a note of the shrunk counterexample and the fix in your report: it is evidence worth keeping.
- An earlier run of this task was stopped partway. Files it left in your scope (`web/hash.js`, `web/hash.d.ts`, `src/core/`, `test/vectors/`) are an unreviewed draft. Do not trust them: check every line against the design, rewrite whatever is wrong or unclear, delete what the design does not ask for, and write everything that is missing. You are responsible for all of it.

## When you are done

1. Write your report to `docs/kiro-runs/05-core.report.md` (you own this file too).
2. Then, as your very last action, run this shell command exactly: `echo 0 > <private-run-markers>/05-core.done`
