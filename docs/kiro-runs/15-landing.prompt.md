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

## Your task: a landing page that explains the product in ten seconds

The product is finished and deployed. The landing page (`web/index.html`) works, but it reads like a document: one narrow column, a long heading, small text, nothing on the first screen that shows what happens. A judge opens it for the first time and should understand within ten seconds: Kiro refuses to push code that changed after it was approved, and here is the proof.

For this run you may edit `web/index.html`, `web/css/site.css`, `web/js/landing.js` and `test/landing.test.ts` (only to follow the new markup; do not drop what a test checks), and write your report. Nothing else. `web/session.html` (the receipt page) shares `site.css`: it must look exactly as it does now. Scope every new rule to the landing page (for example under a `body.landing` class or new class names), and do not change existing rules the receipt uses.

### What the page must have, top to bottom

1. **A first screen (hero)**, full width, not the narrow column:
   - The product name and a short headline. Keep the claim's wording: "An approval should not outlive the code it approved." Put "Kiro will not push without a live one." as a second line or subline, not inside one long heading.
   - The "ghost approval" sentence stays directly under the claim (a test checks it appears once, under the `</h1>`, before the recorded session).
   - Two links styled as buttons: "Try the edit box" (anchor to the edit box section) and "Code on GitHub" (https://github.com/agsemo/seance). A third, quieter link "How Kiro built it" to https://github.com/agsemo/seance/blob/main/KIRO.md.
   - A visual on the right (below on narrow screens), built from HTML and CSS only: a terminal-style panel that shows the real refusal from the recorded session, then the Void stamp. Use only these real lines, verbatim:
     - `$ git push -u origin HEAD`
     - `Push blocked. Approval covers 2cc08a8e; you are pushing b6dedfd3.`
     - `Next: run seance preview, share the new version, and ask the reviewer to run it again and approve it.`
     and next to or under it the stamp `VOID` with "approved 2cc08a8e · pushing b6dedfd3", reusing the receipt's stamp look. Label the panel "From the recorded session: Kiro's own hook refusing Kiro." Do not invent other output.
2. **How it works**: three steps side by side on wide screens (one column on narrow): The gate, The witness, The record. Keep the current wording of the three items; you may add one short line each. Below them, one line that shows the loop as a sequence: preview → share → run → approve → push, where push is checked against the approved hash.
3. **The recorded session** (unchanged behaviour: `#recorded-label` and `#recorded` are filled by `landing.js`). Give it a proper section heading and the existing label line. It may sit in a card.
4. **Edit this diff** (unchanged behaviour: `#editbox` filled by `landing.js`). Make it visually the centre of the page: wider, more space, the stamp large.
5. **Built with Kiro**: a short grid of six facts, each one line, all true and taken from the repository: one spec with requirements in EARS form; 14 correctness properties, each a fast-check test; five Kiro agents built the parts in parallel from one design; the gate is a Kiro PreToolUse hook; four steering files, one is the share boundary; an MCP server and a custom agent, seance-author. Link "Every prompt and report: docs/kiro-runs" to https://github.com/agsemo/seance/tree/main/docs/kiro-runs.
6. **Start a relay** (keep the current text and the three commands exactly; a test checks them).
7. **What this does not prove** (keep the four items exactly).
8. Footer as now.

A small sticky top bar with the name and anchor links (How it works, Recorded session, Edit this diff, Kiro, GitHub) is welcome if it stays out of the way on a phone.

### Look

- Keep the existing identity: paper and ink, the blue stamp, serif headings, monospace for hashes and code. It should look designed and confident, not like a template: generous spacing, a clear type scale (large headline on the first screen), wider measure for the page (sections up to about 72rem; text paragraphs still about 65 characters).
- No gradients, glows, shadows used as decoration, emoji, gradient text, rounded pill clutter or uppercase tracked labels everywhere. Borders and rules in the existing colours are fine. The stamp may have a small rotation only in the hero visual.
- Keep the dark theme working (the existing `prefers-color-scheme: dark` variables) and check contrast: text at least 4.5:1, large text 3:1.
- No sideways scroll at 320 px. Test widths 320, 768, 1280 and 1920 by reading the CSS carefully; the hero visual must not overflow.
- Still no third-party scripts, fonts or images. No new JavaScript beyond what `landing.js` needs; the hero visual is static HTML.
- Keyboard: visible focus on every link, the skip link still works, headings in order (one h1).

Run `npm run build` and `npm run check` at the end; both must pass.


## When you are done

1. Write your report to `docs/kiro-runs/15-landing.report.md` (you own this file too).
2. Then, as your very last action, run this shell command exactly: `echo 0 > <private-run-markers>/15-landing.done`
