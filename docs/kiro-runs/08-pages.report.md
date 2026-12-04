# Run 08 report: pages track (tasks 3.20 to 3.23)

## Files written

| File | What it holds |
|---|---|
| `web/index.html` | Landing page (took over the skeleton placeholder). In order: claim, recorded session, edit box, three start commands, limits, repository link. |
| `web/session.html` | Receipt page shell at `/s/<id>`. Limits in the footer. |
| `web/css/site.css` | The only stylesheet: paper and ink, one stamp ink, stamp shapes, version colours, diff marks, dark variant, focus rings. |
| `web/js/dom.js` | `el`, `append`, `replaceChildren`. Text goes in through text nodes only. |
| `web/js/view-model.js` | Pure functions, no DOM: `parseSessionView`, `toSessionModel`, `diffLines`, `changeSummary`, `versionColour`, `announcement`, `recordingLabel`. |
| `web/js/session-view.js` | The shared session component: `renderSession(model, { keyPrefix, nested })`, plus `swapSession`, which keeps open `<details>` and focus across polls. |
| `web/js/receipt.js` | Receipt page script. Polls `GET /api/sessions/:id` every 2 s while the tab is visible and stops while it is hidden. Handles relay failures and 404s. |
| `web/js/edit-box.js` | `editVerdict` (pure), `mountEditBox`, and `SAMPLE`. Imports `changeHash` and `shortHash` from `../hash.js`. Makes no network request. |
| `web/js/landing.js` | Fetches `GET /api/recorded`, renders it with `renderSession`, and mounts the edit box. Falls back to the labelled sample. |
| `test/pages.test.ts` | 21 `node:test` tests (listed below). |
| `test/fixtures/pages-session.json` | One sample session seen at four moments (waiting, fails, approved, void), in the `SessionView` shape. |
| `docs/kiro-runs/08-pages.report.md` | This report. |

`test/fixtures/recorded-session.json` is not mine; the relay agent wrote it.

## Commands run

- `node --test test/pages.test.ts`: 21 pass, 0 fail.
- `npx tsc -p tsconfig.check.json`: 0 errors in `web/` or `test/pages.test.ts`. The errors it reports belong to other tracks: `src/relay/api.ts:172`, `src/relay/recorded.ts:44` and `test/reducer.property.test.ts:93`, as of this run.
- No shell scripts were written, so shellcheck had nothing to check.
- I wrote scratch scripts in `/tmp/pages-work/` (not in the repo):
  - a fixture server;
  - a headless Chrome driver over CDP (Node's global `WebSocket`) that takes screenshots, lists any element wider than the viewport, Tabs through the page and records each focused element and its outline;
  - a script that drives a real session through the relay API.

## What I looked at

**Fixture server** (serves `web/` and answers `/api/sessions/s0..s3` and `/api/recorded`):

- Receipt in all four states at 1280 px and 390 px, light and dark.
- Landing page with a recording at 1280 px (light) and 390 px (dark).
- Landing page with `/api/recorded` answering 404, at 390 px.

At every size `scrollWidth` equals `clientWidth`, so there is no horizontal page scroll. Only diff lines extend past the edge, and they scroll inside their own block. The stamp word is 120 px tall at 1280 px and 59 px at 390 px.

**Real relay** (`PORT=8897 node src/relay/main.ts`):

- `/`, `/s/<id>`, all six `/js/*.js` files, `/css/site.css` and `/hash.js` return 200 with the correct content types.
- `/api/recorded` returns 404 (no `data/` file), and the landing page shows the sample.
- I created a real session over the API: open, join, a reused code, a failing run, version 2, a stale approval, a passing run, an approval, an allowed check and a refused check. The receipt then showed Void with `b6be82f5` and `82fc6212`, at 1280 px light and 390 px dark.
- A run output tail containing `<script>alert(1)</script>` rendered as text, with 0 script elements.
- The served HTML contains no diff text.

**Keyboard**, on both pages, Tab order:

- Receipt: skip link, site name, version summaries, the scrollable diff, the output-tail summaries, footer link.
- Landing: the same, then the textarea, the reset button, the commands block and the repository link.

Every focused element showed a solid 3 px outline. In the browser, editing one character in the edit box turned the stamp to "Void: this text is no longer what was approved" with `b6be82f5 vs 66cb35be`, and the live region announced the change. Reset turned it back to "Approved".

## Tests in `test/pages.test.ts`

- The fixture covers all four statuses and every row type, and every version hash recomputes with `web/hash.js`.
- The parser refuses malformed views and names the field.
- The stamp word and sentence come from the relay as sent.
- A void session shows both short hashes side by side.
- Parties are shown, including a reviewer who has not joined yet.
- The shared summary counts are right, and the "Nothing else left" text is present.
- Timeline rows run oldest first, and each row shows its short hash or "no hash".
- A version uses one colour on its block and on all its rows, and colours cycle through the slots.
- Run rows carry the command, exit code, output tail and "reported by the reviewer's machine"; other rows carry none of these.
- Diff lines keep their exact text when split.
- The live region speaks only on a real change.
- The recording label includes the date.
- Edit-box verdict: one changed character gives Void with both short hashes, and adding CRLF is not normalised away.
- Static rules on `web/`:
  - Scripts: no `innerHTML`, `eval` or other-host URLs.
  - The edit box makes no network request.
  - HTML: no inline scripts, styles or handlers, and links only to `/` paths or the repository.
  - Both pages state the four limits, and the landing page keeps the required section order.
  - The stylesheet has no gradients, shadows, `url(` or font loading.
  - The stamp ink is used only by stamp rules.
- WCAG AA contrast is computed from the CSS variables in both colour schemes: text at 4.5:1, marks at 3:1.

## Departures from the design, and choices

1. **The renderer has its own file, `web/js/session-view.js`.** The design puts an exported renderer in `receipt.js`, but `receipt.js` starts polling as soon as it loads, so `landing.js` could not import it. Both pages now import `renderSession` from `session-view.js`: one component, as the design asks.
2. **Extra files not named in the design.** The pure logic is in `web/js/view-model.js`, so it can be tested without a browser. The edit box is in `web/js/edit-box.js`, as in the structure steering.
3. **The hash import path.** The prompt says `./hash.js`; I import `../hash.js` from `web/js/`. That resolves to `web/hash.js` for `tsc` and to `/hash.js` in the browser, which is where the design and the relay put it.
4. **Accent colour versus version colours.** R6.8 wants one colour per version, and R6.19 wants one accent used only on the stamp. The stamp ink (deep blue, `--stamp`) appears only on the stamp, and a test enforces that. The six version colours are muted inks used only for a bar and a small square next to the version number, never for text, so a version never depends on colour alone. Steering asked for green for Approved and amber for Void; the prompt's "one accent" won, so status is told apart by shape:
   - Approved: solid.
   - Void: outlined and struck through, with both hashes.
   - Fails: double rule.
   - Waiting: dashed.
5. **Event kinds.** The core emits `reviewer_joined`, which is not in the design's `EventKind`. The page shows it as "Reviewer joined". Any other unknown kind is shown as "Recorded" with the relay's detail, instead of blanking the receipt. I found this when the first look at the real relay showed a parse error.
6. **Rows without a hash.** The relay records a reused pairing code with `shortHash: null`. Such rows read "No version · no hash". A row like that concerns no version, so this is the honest reading of R6.7.
7. **Landing page without a covered version.** If `/api/recorded` answers 404, fails, or returns a recording with no covered version, the page says so plainly. The edit box then uses `SAMPLE`, labelled "Sample: … not from a recording", and computes its approval in the browser.
8. **The three start commands.** I chose: clone, `npm ci && npm run build`, `npm start`. The README owner may want different ones.
9. **Repository link.** `https://github.com/agsemo/seance`, taken from `git remote -v`.

## For other agents and the reviewer

- **Core:** the view's `version` field is typed `number` in `src/core/view.ts`, but the design and `package.json` treat it as a string. The page does not read it.
- **Recording:** the landing page labels a recording with the date of its first record, in UTC ("Recorded on 3 December 2026 by one developer: …"). It needs `versions[].createdAt` and `timeline[].at` to be real times in the recorded file.
- **Status sentences:** the relay's Waiting and Fails sentences ("Fails. The latest version has an unresolved failing run.") come from the core and are shown exactly as sent. The fixture uses its own sample sentences.
