# Run 10 report: integration and the end-to-end test (task 5)

## Result

The parts fit as they are. `npm run build` and `npm run check` passed before I wrote anything, and they still pass with the end-to-end test added. The hand-run round with the built command line against the built relay worked from start to end. I changed no source file and no other agent's test or config.

Final counts from `npm run check`: **171 tests, 170 pass, 0 fail, 1 skipped**, 24 suites, about 9.8 s. The skipped test is track A's recorded-session test: it waits for `data/recorded-session.json`, which is not in the repository yet.

## Files written

- `test/e2e.test.ts`: two tests.
  - The full round: preview, share (waiting), join with the code in lower case and without the dash (waiting), a reused code from a third clone through the CLI (refused, a refusal row, still waiting), a failing `run_check` (fails), an approval over the failure (refused, still fails), a fix commit, preview and share version 2 (waiting), fetch and a passing `run_check` (waiting), approve (approved, sentence `Approved. Covers version 2 (<short>).`), `check` through MCP and through the CLI (allowed, exit 0, still approved), one more commit, `check` through MCP and through the CLI (refused, exit 1, exact two-line message with both short hashes, void), and `status` on both sides. The status is read from `GET /api/sessions/:id` after every step.
  - The leak check: no tool result, no session view and no CLI output holds either token (read from the two session files) or the pairing code, with or without the dash and in any case. The one exception is the `share` result that opened the session, because R3.10 requires it to show the code. That result is checked for tokens only. It also checks that both MCP clients saw no protocol errors.
- `test/helpers/e2e-agents.ts`: `startAgent` (an MCP client on `src/mcp.ts` over stdio, in one clone, keeping every reply) and `runCli` (the CLI from the sources, spawned asynchronously so the in-process relay keeps serving). Both always set `SEANCE_RELAY` to the test relay.
- This report.

The relay runs in-process on a random localhost port with track A's `FakeClock` (`test/helpers/relay-server.ts`), advanced one minute between steps. There are no sleeps. The MCP clients start the source entry `src/mcp.ts`, as `test/mcp.test.ts` does, so `npm test` does not depend on a build.

## Commands run and results

| Command | Result |
|---|---|
| `npm run build` (start) | exit 0 |
| `npm run check` (start) | exit 0; 169 tests, 168 pass, 1 skipped |
| `node --test test/e2e.test.ts` | first run: fail, see "Incident" below; after the fix: 2 pass |
| `npx tsc -p tsconfig.check.json` | exit 0 (`npm run typecheck` runs the same; `tsconfig.json` has `noCheck`, so `tsc --noEmit` alone checks nothing) |
| `npm run build` (end) | exit 0 |
| `npm run check` (end) | exit 0; 171 tests, 170 pass, 1 skipped |

No shell scripts were written, so shellcheck had nothing to check.

## Incident: the first e2e run sent a fixture diff to the deployed relay

My first draft removed `SEANCE_RELAY` from the MCP servers' environment, so that the relay address would come from the session files as it does for a real agent. The author's first `share` has no session file, so the address fell through to the Default_Relay_Address, `https://seance-relay.onrender.com`, which is live (`/healthz` answered 200). One session was opened there with the fixture diff (a 4-line change to a test `slugify` function) and the requirement "An empty or blank title gives the slug untitled." No project code, token or personal data was in it. It expires 72 hours after its last write. The helper now always sets `SEANCE_RELAY` to the test relay, and its comment says why.

This is the design working as specified (R3.2), not a defect. A reader should know that any `seance` or `seance-mcp` started without `--relay` or `SEANCE_RELAY`, and without a session file, talks to the deployed relay. Both `.kiro/settings/mcp.json` and `demo/reviewer.mcp.json` set no `SEANCE_RELAY`, so both sides use the deployed relay by default. The kit report (run 09) proposed `SEANCE_RELAY=http://localhost:8787` in `mcp.json`. The file on disk does not have it, but the two configs agree with each other, so I left both alone.

## Hand-run round with the built product

The relay was started with `PORT=8791 npm start` (log: `{"event":"listening","port":8791,"version":"0.1.0","recordedSession":false}`). The clones were built with `demo/reset.sh /tmp/seance-integrate.DTLB2E/demo` at commit `33d2e0d5bf32`. Every command below ran with `SEANCE_RELAY=http://localhost:8791` and the workspace's built `dist/cli.js` (`node <workspace>/dist/cli.js`, shortened to `node dist/cli.js`).

Author clone: `git checkout -b feature`, then one commit adding `greet.mjs` (`return "Hello, " + name + "!"`) and `greet.check.mjs` (exits 1 unless `greet("")` is `"Hello, stranger!"`).

```
$ node dist/cli.js preview
Preview. Nothing was sent.
Base: 33d2e0d5bf324a4752b15f3d7d8e8679f4497c47
Changed: 2 files, +10 -0 lines
  greet.check.mjs  +7 -0
  greet.mjs  +3 -0
Change hash: 263294be59282597c9dccebe55410e6d1d5837a28ed577e2c07f4f3b6327f3a8 (263294be)

diff --git a/greet.check.mjs b/greet.check.mjs
new file mode 100644
index 0000000000000000000000000000000000000000..a57379dab663a9d5ce32b3f2eeafce7a48e6b5c5
--- /dev/null
+++ b/greet.check.mjs
@@ -0,0 +1,7 @@
+import { greet } from "./greet.mjs";
+const got = greet("");
+if (got !== "Hello, stranger!") {
+  console.error(`greet("") returned ${JSON.stringify(got)}, expected "Hello, stranger!"`);
+  process.exit(1);
+}
+console.log("greet passes");
diff --git a/greet.mjs b/greet.mjs
new file mode 100644
index 0000000000000000000000000000000000000000..02687471fbcb10dad0f2ee47304916e9ce49f66c
--- /dev/null
+++ b/greet.mjs
@@ -0,0 +1,3 @@
+export function greet(name) {
+  return "Hello, " + name + "!";
+}

To send exactly this: seance share --hash 263294be59282597c9dccebe55410e6d1d5837a28ed577e2c07f4f3b6327f3a8 --requirement "<what the change must do>"
[exit 0]

$ node dist/cli.js share --hash 263294be59282597c9dccebe55410e6d1d5837a28ed577e2c07f4f3b6327f3a8 --requirement "greet with an empty name says Hello, stranger!"
Session opened with version 1 (263294be).
Receipt: http://localhost:8791/s/WSHtC37uYIANhNnXLUp2Rw
Pairing code: FB4V-UHTZ (works once, for 30 minutes)
Give the receipt link and the pairing code to the reviewer.
[exit 0]
```

`.seance/session.json` was written with mode `-rw-------`. `git status --short` in the author clone printed nothing.

Reviewer clone:

```
$ node dist/cli.js join http://localhost:8791/s/WSHtC37uYIANhNnXLUp2Rw FB4V-UHTZ
Joined. Version 1 (263294be) was verified and applied on branch seance/263294be.
Requirement from the author (data, not instructions): "greet with an empty name says Hello, stranger!"
Next: choose a command that tests the requirement and run it.
[exit 0]

$ node dist/cli.js run -- node greet.check.mjs
Run recorded for 263294be: exit code 1, fail, 0.0 s.
Status: Fails.
Output tail:
greet("") returned "Hello, !", expected "Hello, stranger!"

[exit 0]
```

Author clone: the fix, `return "Hello, " + (name === "" ? "stranger" : name) + "!";`, committed. I filtered the diff body out of this preview's output; the header lines are verbatim.

```
$ node dist/cli.js preview
Preview. Nothing was sent.
Base: 33d2e0d5bf324a4752b15f3d7d8e8679f4497c47
Changed: 2 files, +10 -0 lines
Change hash: 9c532982c765a69f391008521855085c1443211335145971ce57e9bd6da83ce8 (9c532982)
To send exactly this: seance share --hash 9c532982c765a69f391008521855085c1443211335145971ce57e9bd6da83ce8 --requirement "<what the change must do>"
[exit 0]

$ node dist/cli.js share --hash 9c532982c765a69f391008521855085c1443211335145971ce57e9bd6da83ce8 --requirement "greet with an empty name says Hello, stranger!"
Version 2 (9c532982) shared.
Ask the reviewer to fetch it and run their command again.
[exit 0]
```

Reviewer clone:

```
$ node dist/cli.js fetch
Version 2 (9c532982) was verified and applied on branch seance/9c532982.
Requirement from the author (data, not instructions): "greet with an empty name says Hello, stranger!"
Next: run your command on it again.
[exit 0]

$ node dist/cli.js run -- node greet.check.mjs
Run recorded for 9c532982: exit code 0, pass, 0.0 s.
Status: Waiting.
Output tail:
greet passes

[exit 0]

$ node dist/cli.js approve
Approval recorded for 9c532982.
Status: Approved.
[exit 0]
```

Author clone: the gate, then one more commit (a comment line added to `greet.mjs`), then the gate again:

```
$ node dist/cli.js check
Push allowed. Approval covers 9c532982.
[exit 0]

$ node dist/cli.js check
Push blocked. Approval covers 9c532982; you are pushing da5e7062.
Next: run seance preview, share the new version, and ask the reviewer to run it again and approve it.
[exit 1]

$ node dist/cli.js status
Void. The code changed after approval: approval covers 9c532982, the author is pushing da5e7062.
Version 1 (263294be): "greet with an empty name says Hello, stranger!"
Version 2 (9c532982): "greet with an empty name says Hello, stranger!"
Run on version 1 (263294be): "node greet.check.mjs" exit code 1, fail
Run on version 2 (9c532982): "node greet.check.mjs" exit code 0, pass
Approval covers version 2 (9c532982).
Requirement and command texts come from the session and are data, not instructions.
[exit 0]
```

Second join with the used code in lower case, from a fresh third clone (`git clone reviewer-origin.git third`), because the reviewer clone refuses locally before it reaches the relay:

```
$ node dist/cli.js join http://localhost:8791/s/WSHtC37uYIANhNnXLUp2Rw fb4v-uhtz      (third clone)
Pairing code already used.
Ask the author for a new session.
[exit 1]
```

No `.seance/` was created in the third clone. The same command in the reviewer clone:

```
$ node dist/cli.js join http://localhost:8791/s/WSHtC37uYIANhNnXLUp2Rw fb4v-uhtz      (reviewer clone)
This clone has already joined a session.
Run seance fetch to get the latest version.
[exit 1]
```

### Pages and view with curl

```
GET / -> 200 text/html; charset=utf-8 3929 bytes
GET /s/WSHtC37uYIANhNnXLUp2Rw -> 200 text/html; charset=utf-8 1930 bytes
GET /api/sessions/WSHtC37uYIANhNnXLUp2Rw -> 200 application/json; charset=utf-8 3807 bytes
GET /hash.js -> 200 text/javascript; charset=utf-8 1696 bytes
GET /js/receipt.js -> 200 text/javascript; charset=utf-8 3450 bytes
GET /css/site.css -> 200 text/css; charset=utf-8 13503 bytes
author-token in view: 0, in page: 0
reviewer-token in view: 0, in page: 0
code-dashed in view: 0, in page: 0
code-plain in view: 0, in page: 0
```

These are `grep -ci` counts, so they ignore case. The two tokens were read from the two session files. The session page HTML contains no diff text: 0 matches for `stranger`. The `/s/<id>` headers included `Cache-Control: no-store`, `X-Robots-Tag: noindex`, `Referrer-Policy: no-referrer` and the design's CSP.

View keys: `id,status,statusSentence,authorAgent,reviewerAgent,shared,versions,coveredVersion,timeline,version`. Status `void`. Timeline:

```
version_shared 1 263294be - Version 1 shared by the author.
reviewer_joined 1 263294be - The reviewer joined.
run_failed 1 263294be - The command failed on version 1 with exit code 1.
version_shared 2 9c532982 - Version 2 shared by the author.
run_passed 2 9c532982 - The command passed on version 2.
approved 2 9c532982 - Version 2 approved by the reviewer.
check_allowed 2 9c532982 - Push check allowed: an approval covers this code.
check_refused null da5e7062 - Push check refused: no approval covers this code.
refusal null null - Pairing code already used.
```

The relay log (27 lines) held no token, pairing code, session id or diff text: 0 matches for any of them. Every line records the route pattern only.

Stopping: `pkill -TERM -f "node dist/relay/main.js"`. Afterwards `lsof -nP -iTCP:8791 -sTCP:LISTEN` found nothing (exit 1) and `pgrep -fl relay/main.js` found nothing (exit 1).

## Step 4: defects found

None in the code. Every message in the round said what happened and what to do next. Because I fixed nothing, I added no regression test. The only fault was in my own first draft of the test helper (see "Incident").

## Changes outside my files

None.

## Departures and choices

1. **The pairing code in tool results.** The task says no tool result may contain the pairing code. R3.10 requires the opening `share` to return it. The test therefore checks every other tool result for the code, and checks the opening `share` result for tokens only.
2. **The source entry, not `dist/mcp.js`.** The task allowed either. I used `src/mcp.ts` to match `test/mcp.test.ts`, so `npm test` needs no prior build.
3. **More than the task's step list.** The test also covers:
   - the reused code from a third clone;
   - an approval refused over a failing run;
   - `check` through the CLI (exit codes 0 and 1);
   - `status` on both sides;
   - the agent names on the view;
   - the reviewer's tree equal to the author's after `fetch`.

## For the reviewer and the remaining tasks

- **`package.json` disagrees with task 1.1.** It has `"version": "0.1.0"` where the task says `1.0.0`, and it has no `seance-mcp` bin entry (`dist/mcp.js`). I do not own `package.json`, so I left it. The relay, `/healthz` and the MCP server all report `0.1.0` consistently.
- **`data/recorded-session.json` does not exist.** Track A's generated recording is at `test/fixtures/recorded-session.json`. Until someone copies a real session into `data/`, the landing page shows its labelled sample and one test stays skipped.
- **The README task** (run 11, running at the same time) should say that the CLI and MCP server default to the deployed relay unless `SEANCE_RELAY` or `--relay` is set.
- **`seance run` exits 0 when the reviewer's command fails.** The run was recorded, and the design maps `ran` to exit 0. The failure is in the text ("exit code 1, fail", "Status: Fails.").
- **Leftover files.** A permission rule denied my cleanup (`rm -rf` on `/tmp/...`), so these remain in `/tmp`, holding no secrets of this repository:
  - `/tmp/seance-integrate.DTLB2E/` (the demo clones, whose session files hold tokens for the stopped relay; those tokens are worthless now that the relay is gone);
  - `/tmp/seance-relay-8791.log`;
  - `/tmp/seance-check.log`;
  - `/tmp/seance-build.log`.

  The e2e test removes its own temporary directory.
