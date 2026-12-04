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

## Your task: the pages track (every task in tasks.md marked for the pages)

You own: everything under `web/` except `web/hash.js` and its type declaration, and the page tests the design names.

- The relay that serves these files and the session JSON is being written right now by another agent, to the shapes in the design. Build against those shapes. Write one realistic sample session as a test fixture under `test/fixtures/` (not under `data/`: the real recording is added later) that walks through every timeline row type and all four statuses, and use it for your tests and for looking at the page.
- Keep the logic testable without a browser: pure functions that turn session JSON into a view model (status sentence, parties, shared summary, timeline rows with their version colour), tested with `node:test`. The DOM code only renders the view model, with `textContent` and created elements. No `innerHTML` with session data, ever.
- The receipt and the landing page render the session with the same component.
- The edit box imports `changeHash` from `./hash.js`. If that file is not there yet, check again every 60 seconds for up to 10 minutes; do not write it.
- Design quality is judged. One deliberate direction, the review ledger with a stamp: paper and ink, a monospace face for hashes and diffs, one accent colour that appears only on the stamp, a dark variant through `prefers-color-scheme`. Generous spacing on one consistent scale, a clear type hierarchy, nothing decorative that does not carry meaning. The status at the top must be readable from across a room. No gradients, glows, shadows used as decoration, emoji, icons from a library, or rounded-card grids. No fonts or scripts from other hosts.
- It must read as finished at 1280 px and at 390 px wide: check both, and check keyboard focus order and visible focus.
- When the relay is available, start it and look at `/` and `/s/<id>` with your fixture; otherwise serve `web/` with a few lines of Node for the check. Say in your report what you looked at.
- The landing page gets the recorded session from `GET /api/recorded`. When that answers 404, the page says plainly that no recorded session is loaded, and the edit box falls back to a short built-in sample diff that is labelled as a sample, with a sample approval. Never present sample data as a real recording.

## When you are done

1. Write your report to `docs/kiro-runs/08-pages.report.md` (you own this file too).
2. Then, as your very last action, run this shell command exactly: `echo 0 > <private-run-markers>/08-pages.done`
