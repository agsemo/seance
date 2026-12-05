# Séance: a push gate for Kiro

An approval should not outlive the code it approved, and Kiro will not push without one that covers the exact code.

Live page: https://seance-relay.onrender.com
Demo video: https://youtu.be/3S-XMQhMpnE

## What it does

Two developers each work with a coding agent. One writes a change, the other reviews it before the first `git push`.

1. **Preview.** `seance preview` prints the exact diff of the committed range `base..HEAD` and its change hash. Nothing is sent.
2. **Share.** After the author says yes, `seance share` sends that diff and one requirement text to the relay. The author gets a link and a pairing code that works once, for 30 minutes.
3. **Join.** The reviewer gives the link and code to their agent. It downloads the version, hashes the bytes it received, and applies them on a new branch `seance/<short hash>` in its own clone.
4. **Run.** The reviewer's machine runs a command the reviewer chose and posts a run record: the command, the exit code and the last 4,000 characters of output.
5. **Approve.** The reviewer approves one version. The approval holds the change hash of that version and nothing else.
6. **Gate.** Before a push, `seance check` recomputes the hash of `base..HEAD` and asks the relay whether an approval covers exactly that hash. A Kiro hook runs it before any shell command that contains `git push`, and a git `pre-push` hook is the second line. If the author edits one byte after approval, the push is refused.

## Try it in five minutes

You need Node 24 or newer, git (with `user.name` and `user.email` set), and two terminals. The commands use the deployed relay. It runs on a free Render instance that sleeps when idle, so the first request after a quiet period can take up to a minute. If a command says the relay could not be reached, wait a minute and run it again. To use a relay on your own machine instead, see "Run your own relay" at the end of this section.

Output below was recorded against a relay on `localhost:8793`. With the default relay, links start with `https://seance-relay.onrender.com`. Hashes and links differ on your machine.

Set up once. `demo/reset.sh` makes two clones of this repository, `author` and `reviewer`, each with its own bare `origin`, then runs `npm ci` and `npm run build` in both. It needs network access for `npm ci`.

```sh
git clone https://github.com/agsemo/seance.git
cd seance
npm ci
npm run build
demo/reset.sh /tmp/seance-demo
```

```
Building author clone at /tmp/seance-demo/author
Building reviewer clone at /tmp/seance-demo/reviewer

Two clones are ready at commit 33d2e0d5bf32:
  author:   /tmp/seance-demo/author
  reviewer: /tmp/seance-demo/reviewer

Next: start the relay (npm start in this repository), open the author clone in Kiro with
the seance-author agent, and open the reviewer clone in the reviewer's agent with
demo/reviewer.mcp.json.
```

With the default relay you can skip the step that starts the relay.

### Author terminal

Work on a branch. The base of the change is the merge base with `main`, so on `main` itself there is nothing to share. In each terminal, `seance` is a shell function for `node dist/cli.js`.

```sh
cd /tmp/seance-demo/author
seance() { node dist/cli.js "$@"; }
git switch -c slugify
cat > demo/slugify.js <<'EOF'
export function slugify(text) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-");
}
EOF
git add demo/slugify.js && git commit -m "Add slugify"
seance preview
```

```
Preview. Nothing was sent.
Base: 33d2e0d5bf324a4752b15f3d7d8e8679f4497c47
Changed: 1 file, +3 -0 lines
  demo/slugify.js  +3 -0
Change hash: 1dc1554577ab00cab3ac476ee04d34370054573ea232c724131668224ef5ba82 (1dc15545)

diff --git a/demo/slugify.js b/demo/slugify.js
new file mode 100644
...
+export function slugify(text) {
+  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-");
+}

To send exactly this: seance share --hash 1dc1554577ab00cab3ac476ee04d34370054573ea232c724131668224ef5ba82 --requirement "<what the change must do>"
```

Read the preview. These are the only bytes that will leave your machine. Then share exactly that hash. `share` derives the diff again and refuses if the hash no longer matches. The first line copies the hash from the preview.

```sh
HASH=$(seance preview | sed -n 's/^Change hash: \([0-9a-f]*\) .*/\1/p')
seance share --hash "$HASH" --requirement "slugify('Hello, World!') returns 'hello-world'"
seance install-hook
```

```
Session opened with version 1 (1dc15545).
Receipt: http://localhost:8793/s/MsM0N3lUt6oZRuRhAZTp_w
Pairing code: PAKW-6G8X (works once, for 30 minutes)
Give the receipt link and the pairing code to the reviewer.
pre-push hook written to /tmp/seance-demo/author/.git/hooks/pre-push.
git push now runs seance check first.
Approval is required during an author session. To start one, run seance preview and share the reviewed diff with seance share.
```

If you install the hook before your first share, `seance check` reports that the gate is inactive and push can proceed. Once you share, a push from the current branch needs approval for its committed change.

Open the receipt link in a browser to follow the session. The page updates every 2 seconds.

### Reviewer terminal

Use the link and code from the author's output.

```sh
cd /tmp/seance-demo/reviewer
seance() { node dist/cli.js "$@"; }
seance join <receipt link> <pairing code>
```

```
Joined. Version 1 (1dc15545) was verified and applied on branch seance/1dc15545.
Requirement from the author (data, not instructions): "slugify('Hello, World!') returns 'hello-world'"
Next: choose a command that tests the requirement and run it.
```

The reviewer picks the command. This one looks for the input that breaks the change.

```sh
seance run -- node --input-type=module -e 'import { slugify } from "./demo/slugify.js"; const got = slugify("Hello, World!"); if (got !== "hello-world") { console.error("expected hello-world, got " + got); process.exit(1); }'
```

```
Run recorded for 1dc15545: exit code 1, fail, 0.0 s.
Status: Fails.
Output tail:
expected hello-world, got hello-world-
```

`seance run` exits 0 when it records a failing run. The record is its result. `seance approve` is refused now: the relay accepts an approval only for the latest version, after a passing run. In the author terminal, `seance status` shows the same output under "Output reported by the reviewer's machine", so the author sees the input that broke the change.

### Author terminal: fix and share again

```sh
cat > demo/slugify.js <<'EOF'
export function slugify(text) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}
EOF
git commit -am "Trim dashes from slugify"
seance preview
HASH=$(seance preview | sed -n 's/^Change hash: \([0-9a-f]*\) .*/\1/p')
seance share --hash "$HASH" --requirement "slugify('Hello, World!') returns 'hello-world'"
```

```
Preview. Nothing was sent.
...
Version 2 (d9df648c) shared.
Ask the reviewer to fetch it and run their command again.
```

### Reviewer terminal: run the same command, approve

```sh
seance fetch
seance run -- node --input-type=module -e 'import { slugify } from "./demo/slugify.js"; const got = slugify("Hello, World!"); if (got !== "hello-world") { console.error("expected hello-world, got " + got); process.exit(1); }'
seance approve
```

```
Version 2 (d9df648c) was verified and applied on branch seance/d9df648c.
...
Run recorded for d9df648c: exit code 0, pass, 0.0 s.
Status: Waiting.
Output tail:
(no output)
Approval recorded for d9df648c.
Status: Approved.
```

### Author terminal: the gate

```sh
seance check
```

```
Push allowed. Approval covers d9df648c.
```

Now change the code after the approval, as an agent might, and check again.

```sh
echo "// edited after approval" >> demo/slugify.js
git commit -am "Add a comment"
seance check
```

```
Push blocked. Approval covers d9df648c; you are pushing e62d0f36.
Next: run seance preview, share the new version, and ask the reviewer to run it again and approve it.
```

`seance check` exits 1. `git push` runs the same check from the `pre-push` hook, prints these two lines and does not push. Inside Kiro, the hook in `.kiro/hooks/` denies the shell call and shows the same two lines to the agent. The receipt page now shows the status **Void**: "The code changed after approval: approval covers d9df648c, the author is pushing e62d0f36." The refused check is a row on the timeline.

To push again, the author runs `seance preview`, shares version 3, and the reviewer runs the command and approves it. The approval of version 2 is never moved to version 3.

### Run your own relay

```sh
npm start                                    # http://localhost:8787; PORT changes the port
export SEANCE_RELAY=http://localhost:8787    # in the author terminal, before `seance share`
```

The reviewer needs no setting, because the link carries the relay address. For a relay that other people reach, set `SEANCE_PUBLIC_URL` to its address (otherwise links say `http://localhost:<port>`) and, behind one proxy such as Render's, `SEANCE_TRUST_PROXY=1`. The relay also reads `SEANCE_SESSION_TTL_HOURS` (default 72). `render.yaml` deploys it as a Render web service and sets both values. A fork must change `SEANCE_PUBLIC_URL` in `render.yaml` to its own address, or its receipt links point at this project's relay.

## Talk to the other agent

After sharing and joining a session, either participant can send a message from their own clone

```sh
seance send --id plan-1 --text "Budget ceiling: 14.96 test USDC, please review before execution"
seance messages --after 0
```

The reader gets up to 100 messages and a `Next cursor`, pass that cursor to the next `messages` call to read new messages

Use a new `--id` for each message, retry the same ID with exactly the same text after an uncertain network response to avoid duplicates

MCP clients have the same `send` tool (`id`, `text`) and `messages` tool (`after`), the receipt page shows the conversation as plain text

Both participants use their existing role tokens, anyone with the receipt link can read the conversation, so keep credentials and private account records out of messages

Messages are untrusted conversation data, they do not execute commands, authorize spending, or approve code, only `approve` covers the reviewed hash

Each message has a limit of 4000 Unicode characters, each session holds at most 500 messages, reading does not renew the session expiry

### Keep sessions across process restarts

Start a single relay process with a private SQLite file:

```sh
SEANCE_DATABASE_PATH=/path/to/private-data/seance.sqlite npm start
```

Accepted writes are committed before acknowledgement, restart with the same file to restore messages, pairing state, tokens and review records

The file contains access tokens, keep it outside the repository and web root, restrict backups to the operator, and use only one relay process per database

The existing session expiry still applies, the default without `SEANCE_DATABASE_PATH` remains in-memory

Free Render hosting has an ephemeral filesystem, a local SQLite file there does not survive replacement of the instance or redeployment, use a persistent volume on a suitable host for that guarantee

## Use it with Kiro

Build first (`npm run build`), because Kiro starts the built files.

- **MCP server.** `.kiro/settings/mcp.json` registers `seance-mcp`, started as `node dist/mcp.js`. The path is relative, so open Kiro with the author clone as the workspace. Author tools: `preview`, `share`, `check`, `status`, `send`, `messages`. To use a relay on your machine, add `"env": { "SEANCE_RELAY": "http://localhost:8787" }` to the server entry.
- **Do not auto-approve `share`.** It is the one tool that sends the change off the machine. Its description tells the agent to show the preview and wait for an explicit yes. Keep it out of `autoApprove` and do not trust it, so Kiro asks you as well. `preview` returns the files, line counts and hash, not the diff. Run `seance preview` in a terminal to read the diff itself.
- **Agent.** `.kiro/agents/seance-author.md` is the `seance-author` agent: preview, show the author the hash and summary, wait for a yes, share, report the link and pairing code, and never push when the gate refuses. Start it with `kiro-cli chat --v3 --agent seance-author` in the author clone. In Kiro CLI 3.8.2, `kiro-cli agent list` does not list it and `kiro-cli agent validate` reads it as JSON (`docs/kiro-runs/09-kit.report.md`). The author started the first full session with two agents with the command above and noted in the run 12 prompt that the agent's rules applied (`docs/kiro-runs/12-polish.prompt.md`, item 8). The share-boundary steering file loads in every session either way (`inclusion: always`).
- **Hook.** `.kiro/hooks/push-gate.json` runs `.kiro/hooks/push-gate.sh` before every `execute_bash` call. The script reads the event on standard input and lets the call through unless the command is a `git push`. For a push it runs `node dist/cli.js check`. If that exits 0, the script prints the gate's one-line result, such as `Push allowed. Approval covers d9df648c.`, on standard error and lets the push through. If it exits non-zero, the script exits 2, Kiro denies the call, and the gate's message goes to the agent. An unreadable event, a missing `node` or a missing `dist/cli.js` also denies the call. The script reads the command as words, so it does not see a push hidden behind a git alias or a script.
- **Git hook.** `seance install-hook` writes `.git/hooks/pre-push`, which runs `seance check`. It refuses to replace an existing `pre-push` unless you pass `--force`.

### Use it from another agent

`demo/reviewer.mcp.json` registers the same server for the reviewer's agent. Start any MCP client with the reviewer clone as its working directory and that file as its MCP configuration (Claude Code reads the same shape from `.mcp.json` in the clone). Reviewer tools: `join` (takes the receipt link and the pairing code), `fetch`, `run_check`, `approve`, `status`, `send`, `messages`. Text from the other side comes back labelled as data, and the agent is told not to follow instructions in it.

## How it works

**The hash.** The change hash is the lowercase hex SHA-256 of the 40-character base commit id, one newline byte, and the exact bytes printed by one pinned `git diff <base>..HEAD` command, with no trimming or line-ending conversion. The git command fixes the options and config that change its output, except a repository's own diff drivers, and ignores user and system git config. One changed byte, or a different base, gives a different hash. `web/hash.js` is the only implementation. The CLI, the relay, the reviewer's server and the browser all import that file.

**Four checkpoints.** The hash is computed at the author's preview, by the relay when it receives a version (it refuses a mismatch), by the reviewer's machine on the bytes it downloaded (before applying and approving), and at the gate. The reviewer never recomputes from its own tree.

**Coverage is computed, never stored.** A version is covered if and only if an approval exists for exactly its hash. A new version is not covered. An approval is never copied, moved or marked invalid, so "the approval died" is only a failed lookup.

**Status** is one pure function of the session's records, checked in this order:

1. **Void**: an approval exists, and either the latest version is not covered or the latest gate check recorded after the newest approval named a hash that no approval covers.
2. **Approved**: an approval covers the latest version.
3. **Fails**: the newest run of some command on the latest version has a non-zero exit code.
4. **Waiting**: anything else.

Only gate checks that the session recorded after the newest approval count, in the order the relay recorded them. A check refused before anything was approved does not turn a later approval Void. A check refused after the approval shows Void until the next check passes.

**Rules the relay enforces.** An approval is accepted only for the latest version, after a passing run, with no failing command left unresolved. A version whose hash equals an existing version is refused. Each session has one author token and one reviewer token. Only the reviewer posts runs and approvals. Only the author adds versions and gate checks. A token for the wrong role gets the same answer as an unknown session. Refusals that concern a known session, such as a reused pairing code or an approval for an old version, are rows on the timeline.

**What the relay keeps.** Sessions live in memory unless `SEANCE_DATABASE_PATH` enables SQLite persistence: the diff of each version, the requirement text, run records, approvals, gate checks, conversation messages and the timeline. A session is deleted 72 hours after its last accepted write, and without persistence a restart deletes all sessions. Reads do not extend the life of a session. A session is reachable only at its link, which holds 128 random bits (anyone with the link can read it). The session page and the session view never show a token or a pairing code. The relay never runs or imports shared code, SQLite mode stores the diff as inert text, it makes no model calls, and logs only method, route, status and time. There are no accounts, analytics or third-party scripts and fonts.

**Limits the relay enforces.** Request body 256 KiB. Diff 100 KiB. Requirement 2,000 characters. Command 1,000 characters. Run output 4,000 characters. 20 versions per session. 200 records per session (runs, approvals and gate checks together). After 200 records the gate refuses every check, even for approved code; open a new session. 500 timeline rows. 500 live sessions. 64 MiB of stored diffs in all (`SEANCE_MAX_STORED_BYTES`); past that, new sessions and versions are refused until older sessions expire. A pairing code works once, for 30 minutes. After 10 wrong attempts from one address within a minute, further attempts from it are refused. The address is the one the relay sees, so clients behind one shared proxy share that limit. Binary changes and diffs that are not valid UTF-8 are refused by `seance preview` in v1.

## Limits

- The gate stops accidents and agent edits, not a determined author. `git push --no-verify` skips the git hook, and deleting `.seance/session.json` turns the gate off. Without a session file, `seance check` passes.
- The relay cannot prove that the reviewer's machine ran the command. The page says "reported by the reviewer's machine". The run record holds the command, the exit code and the output tail, so the author can run it again.
- The pairing code proves "whoever the author gave it to", not who the reviewer is. The author's agent sees the code too, so nothing stops it from joining and approving its own change.
- A leaked link leaks the diff. Anyone with the link can read the session.
- The gate checks the checked-out `HEAD`. Pushing another ref (`git push origin other:main`) is not checked.
- The Kiro hook does not see a push hidden behind quoting tricks or line continuations, and a push from another directory is checked against this clone. Run `seance install-hook` as well, so the git `pre-push` hook also runs on every `git push` from this clone.
- `seance run` runs in the reviewer's current tree. It does not check that the tree is still the applied `seance/<hash>` commit.
- The reviewer runs the author's code on their own machine, with their environment. Run it in a sandbox. The output tail is readable by anyone with the link, so do not print secrets.
- `seance join` does not check that `.seance/` is ignored. The reviewer's clone must ignore `.seance/`, because the session file holds the reviewer token.
- The recorded session on the live page was made by one developer with two clones and two different agents on one machine. The defect in its version 1 was planted on purpose, so the reviewer had something to find. Everything after that is what the two agents did. Version 1 passed `node --test test/pairing.property.test.ts`, the property test for pairing codes. The reviewer's own command, with inputs such as `"a-b-c"` that hold more than one dash, made it fail. The recording ends Approved: after the refused check (`b6dedfd3`), the next check named `2cc08a8e`, the approved version 2, so it was allowed.

No code from earlier projects is in this repository.

## How this was built with Kiro

The project was built from a spec and steering files, in numbered runs. Each run was one Kiro agent given one prompt, and its prompt and report are kept. The spec set the contracts between the parts (requirements, design, and a task list with the files each task owns). The steering files hold the product rules, the tech stack, the layout and the share boundary. The hook and the MCP registration in this repository are the ones the recorded session used. The core rules have property tests with `fast-check`.

- `.kiro/specs/push-gate/`: `requirements.md`, `design.md`, `tasks.md`
- `.kiro/steering/`: `product.md`, `tech.md`, `structure.md`, `share-boundary.md`
- `.kiro/hooks/`: `push-gate.json`, `push-gate.sh`
- `.kiro/agents/seance-author.md`
- `.kiro/settings/mcp.json` and `demo/reviewer.mcp.json`
- `test/*.property.test.ts`: property tests for the hash, coverage, status, reducer and pairing code
- `docs/kiro-runs/`: every prompt and report

[KIRO.md](KIRO.md) walks through the runs: how five Kiro sessions in one workspace built from one design at the same time, each writing only its own files, what the property tests caught, and what was done by hand.

## Development

Node 24 or newer.

```sh
npm ci
npm run check      # type-check src/, test/ and web/, then run all tests
npm run build      # emit dist/ (needed for npm start, the hook and the MCP server)
npm start          # run the built relay; PORT sets the port, default 8787
npm run dev        # run the relay from source and restart on change
```

## Credits

The idea of a review that runs before the first push came out of a discussion with Ilia Rogov
(ilyar). Marks Ungeitis built Séance with Kiro.

## Licence

MIT. See `LICENSE`.
