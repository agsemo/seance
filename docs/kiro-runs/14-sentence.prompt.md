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

## Your task: one fix found by a second full session

A second full session with two real agents showed one more defect. The reviewer's agent ran a probe of about 330 characters as one command. While that run was the failing one, the receipt's large status sentence quoted the whole command: eight lines of code under the stamp, at the top of the page. The sentence is meant to be read at a glance.

For this run you may edit `.kiro/specs/push-gate/design.md`, `src/core/view.ts`, the tests that pin the status sentence (`test/view.test.ts` and any other test that asserts the Fails sentence), `README.md` only if it quotes a Fails sentence, and your report. Nothing else.

1. Spec first: in `design.md`, where the status sentences are defined, state that the Fails sentence quotes at most the first 60 characters of the command, followed by `…` when the command is longer. The timeline row of the run keeps the full command, as it does now.
2. Then change the sentence in `src/core/view.ts` to match. Count characters, not UTF-16 code units, so a surrogate pair is never cut in half. A command of 60 characters or fewer is quoted in full, with no `…`.
3. Tests: a 60-character command is quoted in full; a 61-character command is cut to 60 and gets `…`; a command whose 60th and 61st code units form one surrogate pair is not cut inside the pair; the run row in the view still holds the full command.

Run `npm run build` and `npm run check` at the end; both must pass.


## When you are done

1. Write your report to `docs/kiro-runs/14-sentence.report.md` (you own this file too).
2. Then, as your very last action, run this shell command exactly: `echo 0 > <private-run-markers>/14-sentence.done`
