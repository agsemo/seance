Create a feature spec named `push-gate` for this workspace. Write `.kiro/specs/push-gate/requirements.md`, then `.kiro/specs/push-gate/design.md`, then `.kiro/specs/push-gate/tasks.md`. Do not ask clarifying questions: every decision is below. Where something is not stated, choose the simplest option and list it in the design under "Decisions". Do not write application code in this run. The steering files are being updated at the same time as this run; if they disagree with this prompt, this prompt wins.

The product in one sentence: before you push, a teammate's agent runs your change in its own clone, reports the exact input that breaks it, and approves one exact version; change one byte and the approval no longer covers the code, and Kiro refuses to push.

## Requirements (EARS notation, numbered acceptance criteria)

### R1 Change hash

- `changeHash(base, diffBytes)` is the lower-case hex SHA-256 of: the 40-character base commit id, one `\n`, then the diff bytes exactly as given. The short form is the first 8 hex characters. Comparisons always use the full value.
- It is written once, as a dependency-free ES module on Web Crypto (`web/hash.js`), and imported by Node code and by the browser page. No second implementation.
- The diff is the output of one pinned git invocation for the committed range `base..HEAD`: no colour, no external diff, no textconv, no renames detection, full index, binary patches, three lines of context, fixed prefixes, the default algorithm forced on the command line. Tracked files only. No line-ending conversion.
- Properties, each with a property-based test (fast-check): changing, inserting or deleting any byte of the diff changes the hash; changing the base changes the hash; equal inputs give equal hashes; the hash never depends on anything but the two inputs.

### R2 Coverage is computed

- A session holds versions (each: number, base, diff, hash, time), run records, approvals and gate checks. An approval names exactly one hash.
- `isCovered(session, hash)` is true only when an approval record exists whose hash equals `hash` exactly. Nothing marks approvals as invalid; there is no stored "approved" state.
- The session status is derived, never stored: `waiting` (the latest version has no run records), `fails` (the latest version has a failing run and no later passing run of the same command on that version), `approved` (the latest version is covered and no later gate check reported a different hash), `void` (an approval exists for some hash, and either a newer version was shared or the latest gate check reported a hash that is not covered).
- Properties, each with a property-based test over random sequences of valid and invalid actions: an approval never covers a hash other than its own; after any new version with a different hash, `isCovered` is false for it until a new approval for that hash; the relay never accepts an approval for a hash that is not the latest version's; the relay never accepts an approval while a command that failed on any version has no passing run on the latest version, or while the latest version has no passing run at all; the reviewer token is never accepted for author actions nor the author token for reviewer actions; a redeemed pairing code never redeems again, in any letter case and with or without the dash.

### R3 Local actions (shared by the command line and the MCP server)

- `preview [--base <ref>]`: computes the diff of `base..HEAD` (default base: the merge base with `main`), prints the base, the files changed, the line counts, the hash and the diff. Sends nothing. Refuses when the working tree has uncommitted changes to tracked files, saying which, because only commits are shared and pushed.
- `share --requirement <text> [--base <ref>] --hash <hash>`: sends the diff only when `--hash` equals the hash that `preview` would print now. The first call opens a session and prints the page address and the pairing code; later calls in the same clone add a version. Writes `.seance/session.json` (relay address, session id, author token, base). `.seance/` is git-ignored and the action refuses to run when it is not.
- `join <pairing-code>` (reviewer): redeems the code, downloads the latest version, verifies the hash of the downloaded bytes, checks that the base commit exists locally and the working tree is clean, checks out the base as a detached HEAD on a new local branch named after the short hash, and applies the diff with git. Writes `.seance/session.json` with the reviewer token.
- `fetch` (reviewer): the same download, verify and apply for the latest version, when a newer one exists.
- `run -- <command>` (reviewer): runs the command in the clone with a 120-second limit, captures the exit code, the duration and the last 4000 characters of combined output, and posts a run record for the hash that is currently applied. Exit code 0 is a pass; anything else is a fail.
- `approve [--note <text>]` (reviewer): posts an approval for the hash that is currently applied.
- `status`: prints the derived status, the versions, the run records and what the latest approval covers.
- `check` (author): recomputes the hash of `base..HEAD`, posts a gate check to the relay and exits 0 only when that exact hash is covered. Otherwise exits 1 and prints one line of the form `Push blocked. Approval covers <short>; you are pushing <short>.` or `Push blocked. No approval covers <short>.`, then the next command to run. When no session file exists it exits 0 and says the gate is not active here. When the relay cannot be reached it exits 2 and blocks.
- `install-hook`: writes a git `pre-push` hook that runs `check`. Never overwrites an existing hook without `--force`.
- The relay address comes from `--relay`, then `SEANCE_RELAY`, then the session file, then the default production address in one constant.

### R4 MCP server

- `seance-mcp` is a stdio MCP server built on the official TypeScript SDK. It exposes the actions as tools with zod-validated inputs: `preview`, `share`, `join`, `fetch`, `run_check`, `approve`, `status`, `check`. No tool accepts or returns free-text messages for the other side, and no tool takes diff text as an argument.
- Tool results are short plain text an agent can act on, and every refusal says what to do next.
- The same command starts it for both roles: `node dist/mcp.js`, with the working directory as the clone.

### R5 Relay

- One Node process, `node:http`, no web framework. JSON API under `/api`, static files from `web/`, `/healthz` with the version.
- Endpoints: create a session with its first version; add a version (author token); redeem a pairing code; read a session by id (no tokens in the response); post a run record (reviewer token, hash must be a known version); post an approval (reviewer token, rules of R2); post a gate check (author token). Bearer tokens in the `Authorization` header. A wrong token gets the same response as an unknown session.
- The relay recomputes the hash of every received version and refuses a mismatch.
- Pairing codes: 8 characters from an alphabet without look-alike characters, shown as `XXXX-XXXX`, normalised before comparison, compared in constant time, single use, valid 30 minutes, at most 10 failed attempts per minute per address.
- Limits: diff at most 100 KB, request body at most 256 KB, at most 20 versions and 200 records per session, at most 500 live sessions, sessions deleted 72 hours after the last activity. Refusals are recorded as events on the session when the session is known: a reused pairing code, an approval for an old hash, a token used for the wrong role.
- In memory only. At boot it loads `data/recorded-session.json`, when present, as a read-only session served at a fixed id. One-line JSON logs without diff contents or tokens. It never executes shared content and never calls a model.

### R6 Pages

- `/s/<id>`: the receipt. Top: one large status, `Waiting`, `Fails`, `Approved` or `Void`, with one sentence, for example "Approved. Covers version 2 (a3f9c2d1)." or "Void. The code changed after approval: approval covers a3f9c2d1, the author is pushing 7c21b0e4." Then the two parties with the agent name each side reported. Then what was shared: file count, line count, "nothing else left the author's machine", and the diff with added and removed lines marked. Then the timeline, newest last: version shared, run failed (command, exit code, output tail), run passed, approved, push check allowed or refused, and refusals. Every row shows the short hash it concerns, and each version has one colour used on all its rows.
- All session text is rendered as text, never as HTML. The page polls every 2 seconds and stops when the tab is hidden.
- `/`: the claim in one sentence, the recorded session rendered with the same component and labelled "Recorded on <date> by one developer: two clones, two different agents", then the "edit this diff" box, then the three commands to start, the stated limits and the repository link.
- The edit box: a textarea preloaded with the approved version's diff. On input it recomputes the hash in the browser with `web/hash.js`, shows both short hashes and switches a small stamp between "Approved" and "Void: this text is no longer what was approved". A reset control restores the text. A line under it says nothing typed there is sent anywhere.
- Visual direction: a review ledger with a stamp. Paper and ink colours, a dark variant that follows the system setting, system font stacks, one accent colour used only for the stamp. No gradients, glows, emoji or illustrations. It must read as finished at 1280 px and at 390 px, with visible keyboard focus and sufficient contrast.

### R7 Kiro kit

- `.kiro/hooks/push-gate.json` defines a PreToolUse hook on the shell tool. It calls `.kiro/hooks/push-gate.sh`, which reads the event JSON from standard input, lets any command without `git push` through, runs `seance check` otherwise, and denies the tool call with the gate's message when the check fails.
- `.kiro/agents/seance-author.md` is a custom agent for the author role: it previews, shows the author the hash and the diff summary, shares, reports the pairing code, and never pushes when the gate refuses.
- `.kiro/settings/mcp.json` registers `seance-mcp` for this workspace.
- `demo/reviewer.mcp.json` registers the same server for the reviewer's agent, and `demo/reset.sh` rebuilds two clean clones of this repository in a temporary directory, linked only through the relay.

### R8 Honest limits, stated in the README and on the landing page

The gate stops accidents and agent edits, not a determined author. The relay cannot prove the reviewer's machine ran the command; the record makes it re-runnable. The pairing code proves "whoever the author gave it to". A leaked link leaks the diff.

## Design constraints

- TypeScript in strict mode, ES modules, Node 24, one npm package. Runtime dependencies: `@modelcontextprotocol/sdk` and `zod` only. Dev dependencies: `typescript`, `fast-check`, `@types/node`. Tests with `node:test`, run through Node's built-in TypeScript stripping or the compiled output, whichever needs no extra dependency.
- `src/core/` is pure: the session reducer `(session, action) -> { session, event } | { refusal }`, the coverage predicate, the derived status, pairing-code normalisation. No I/O, no clock: time is an argument.
- The design must contain: the exact git command lines; the JSON shape of every endpoint, action result and the session object; the derived-status rules as a truth table; a sequence diagram of the whole loop including the refused push; the file each task owns.
- Scripts: `npm run build`, `npm test`, `npm start` (the relay, on `PORT`), `npm run check` (typecheck plus tests).

## Tasks

1. First task: a walking skeleton that can be deployed at once: `package.json`, `tsconfig.json`, the relay with `/healthz` and a placeholder landing page, `render.yaml`, an unmodified MIT `LICENSE`, `.gitignore` with `.seance/`, and a README stub.
2. Then the core: `web/hash.js` with its property tests, the session reducer with its property tests.
3. Then three tracks that own disjoint files and can be built at the same time by three agents against the design's contract: the relay (`src/relay/`), the local side (`src/local/`, `src/cli.ts`, `src/mcp.ts`), the pages (`web/` except `web/hash.js`).
4. Then the Kiro kit of R7.
5. Then one end-to-end test: it starts the relay on a random port, builds two temporary clones of a tiny fixture repository, and drives preview, share, join, a failing run, a second version, a passing run, approve, an allowed check, one more commit, and a refused check, asserting the derived status at each step.
6. Last: the README with the five-minute quick start.

Every task names the requirement numbers it satisfies and the files it owns. The property-test tasks are required, not optional.
