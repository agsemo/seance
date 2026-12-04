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

## Your task: make the landing page clear at first sight, and alive

Run 15 rebuilt `web/index.html` (read `docs/kiro-runs/15-landing.report.md`). The owner's verdict: "nothing is understandable, and it is bland; it needs animation." A visitor who has never heard of the project must understand in ten seconds what problem it solves and what happens, without knowing the words "gate", "witness", "change hash" or "relay".

For this run you may edit `web/index.html`, `web/css/site.css` (only the "Landing page only" section and new landing-only rules), `web/js/landing.js`, a new `web/js/story.js`, `test/landing.test.ts` (follow the markup; do not drop what a test checks) and your report. Nothing else. `web/session.html` must look exactly as now. Do not change how the "Edit this diff" section looks or where its textarea and stamp sit: a video capture depends on it.

1. **Plain words first.** Under the headline, one or two short sentences in everyday language, for example: "Your coding agent got its change approved, then kept editing. Séance ties the approval to the exact bytes, so Kiro refuses to push anything the reviewer did not see." Rename section titles to plain questions or statements (for example "What happens", "Watch it happen", "Try it yourself", "How Kiro built it"). Keep every technical term only where it is explained in the same sentence.

2. **An animated story on the first screen or right under it ("Watch it happen")**: a self-playing sequence in four short beats, built with HTML, CSS and a small `web/js/story.js` (no libraries). Each beat changes one visible thing, with a one-line caption:
   1. "Kiro shares a change." A small diff card appears with its short hash `2cc08a8e`.
   2. "Another agent runs it and approves exactly this hash." The blue APPROVED stamp drops onto the card.
   3. "Kiro edits one word after the approval." One word in the diff card changes ("upper case" → "uppercase", the real edit from the recorded session) and the hash changes to `b6dedfd3`; the stamp turns to VOID.
   4. "Kiro tries to push. Its own hook refuses." A terminal line types `Push blocked. Approval covers 2cc08a8e; you are pushing b6dedfd3.`
   Loop it with a pause, and add Pause/Play and step buttons (keyboard accessible). Use only real data from the recorded session (the hashes, the diff lines, the refusal text already used on the page).

3. **Motion elsewhere, restrained**: sections and cards fade and rise in once as they enter the viewport (IntersectionObserver), the hero stamp lands with a short stamp-down, the three steps reveal one after another, the edit-box stamp keeps its existing behaviour. Durations 150–600 ms, ease-out, no bouncing, no parallax, no glows, no gradients.

4. **Reduced motion**: with `prefers-reduced-motion: reduce`, nothing moves: the story shows all four beats as a static numbered strip, and reveal effects are off. Without JavaScript, the content is all visible (do not hide content in CSS unless JS adds a class first).

5. Keep the dark theme, contrast (text 4.5:1), no sideways scroll at 320 px, one h1, visible focus, no third-party anything.

Check your work in a real browser: start the relay with `PORT=8798 npm start` in the background, open http://127.0.0.1:8798/ in headless Chrome (`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --headless=new --screenshot=… --window-size=1440,900 …`) at 1440 and 375 width, look at the screenshots, fix what looks wrong, then stop the relay. Run `npm run build` and `npm run check` at the end; both must pass.

## When you are done

1. Write your report to `docs/kiro-runs/18-landing-clear.report.md` (you own this file too).
2. Then, as your very last action, run this shell command exactly: `echo 0 > <private-run-markers>/18-landing-clear.done`
