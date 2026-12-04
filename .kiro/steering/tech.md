# Tech: Séance

## Stack

- Node.js 24 (`.node-version` = `24`, `engines.node` = `>=24`). One npm package, `"type": "module"`.
- TypeScript in strict mode (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`,
  `erasableSyntaxOnly`, `verbatimModuleSyntax`). Relative imports use `.ts` extensions with
  `rewriteRelativeImportExtensions`. Tests and local use run sources directly (`node src/cli.ts`);
  `tsc` emits `dist/` for Render and the `seance` bin, since Node does not strip types in `node_modules`.
- `web/hash.js` is plain JavaScript with JSDoc, checked with `allowJs` + `checkJs`, served as is.
- Runtime dependencies, pinned: `@modelcontextprotocol/sdk` and `zod`. Dev: `typescript`, `@types/node`,
  `fast-check`. HTTP via `node:http`. Add nothing else without a reason.

## Change hash (`web/hash.js`)

1. Base: lowercase full hex commit id of 40 characters, otherwise error.
2. Diff: the exact bytes of the pinned git command below. No normalisation or trimming. `preview` refuses
   an empty range.
3. Hash: SHA-256 of the UTF-8 bytes of `base`, one `\n`, then the diff bytes; lowercase hex. UIs show 8.
4. The only implementation: a dependency-free ES module on `globalThis.crypto.subtle`. The CLI, local
   server, relay and browser import this same file.
5. Four checkpoints use it: the author's preview, the relay on receipt (refuses a mismatch), the
   reviewer's local server on the bytes it downloaded (before applying and approving), and the author's
   gate. The reviewer side never recomputes from its own tree.
6. A change to the algorithm needs new golden vectors and a decision in this file.

## Pinned git command (`src/local/git.ts`, one constant)

`git diff <base>..HEAD` with every output-changing option fixed: `--no-color`, `--no-ext-diff`,
`--no-textconv`, `--no-renames`, `--full-index`, `--binary`, `--unified=3`, `--src-prefix=a/`,
`--dst-prefix=b/`, `--diff-algorithm=myers`, `--no-relative`, `--indent-heuristic`,
`--inter-hunk-context=0`, `--ignore-submodules=none`, `--submodule=short`, `-O/dev/null`,
`-c core.quotepath=false`, `-c diff.suppressBlankEmpty=false`, and a git environment that ignores user and
system config and drops `GIT_CONFIG_*`, `GIT_EXTERNAL_DIFF` and `GIT_DIFF_OPTS`. The companion
`--numstat -z` call refuses binary changes. `PINNED_DIFF_OPTIONS` and `PINNED_DIFF_CONFIG` in
`src/local/git.ts` are the final list. A test runs it in temp repos with hostile config
(`diff.noprefix`, `diff.algorithm`, `diff.orderFile`, an external diff, a textconv, `core.autocrlf`, ...)
and requires identical bytes. A diff that is not valid UTF-8 is refused.

## Local side (`src/local/`, `src/cli.ts`, `src/mcp.ts`)

- `src/local/` uses `node:` built-ins, global `fetch` with timeouts and `src/core/`; no npm imports.
  `src/cli.ts` and `src/mcp.ts` are thin and both call `src/local/actions.ts`.
- Local MCP server: stdio, same start command on both sides. No tool takes or returns a diff or file
  content. Text from the other side is returned labelled as data.
- Tools. Author: `preview`, `share` (opens the session or adds a version; takes the previewed hash and
  re-derives the diff), `check`. Reviewer: `join` (receipt link and pairing code; verify, apply on branch
  `seance/<short hash>`), `fetch`, `run_check` (120 s limit; exit code and last 4,000 characters), `approve`
  (the applied version; no note). Both: `status`. No free-text tool. `share` says "show the preview to
  the user and wait for an explicit yes". `preview` returns files, line counts and the hash, not the diff.
- Session file `.seance/session.json` at the clone's top level (mode 0600; `share` refuses if it is not
  git-ignored): relay URL, session id, role, token, base, and the reviewer's applied hash. Never printed,
  logged or returned. The spec fixes this path, not `.git/seance/`.
- CLI: `preview`, `share --hash <hash> --requirement <text>`, `join <link> <code>`, `fetch`,
  `run -- <command>`, `approve [--note <text>]`, `status`, `check`, `install-hook [--force]`. Base:
  `--base`, then the session file, then `git merge-base HEAD main`. Relay: `--relay`, then `SEANCE_RELAY`,
  then the session file, then `https://seance-relay.onrender.com`. There is no `seance end`.
- `seance check`: exit 0 if covered or if no author session file exists; exit 1 if not covered or the
  session is unknown or expired; exit 2 if the relay is unreachable (5 s timeout). A refusal prints
  both hashes and the next step to stderr.
- `seance install-hook` writes a pre-push hook that runs `check` into `git rev-parse --git-path hooks`;
  it refuses to overwrite any `pre-push` without `--force`. `.kiro/hooks/push-gate.json` runs
  `push-gate.sh` as a `PreToolUse` hook on `execute_bash`. The script passes every call that is not a
  `git push` and denies a push (exit 2, gate message on stderr) when `seance check` exits non-zero.

## Relay (`src/relay/`, one Node process, no MCP endpoint)

| Route | Purpose |
|---|---|
| `POST /api/sessions` | open: first version and requirement; returns link, author token, pairing code |
| `POST /api/sessions/:id/join` | pairing code in, reviewer token out |
| `POST /api/sessions/:id/versions` | author token; add a version |
| `POST /api/sessions/:id/runs`, `/approvals` | reviewer token |
| `POST /api/sessions/:id/checks` | author token; records a gate check, answers covered or not |
| `GET /api/sessions/:id` | session view for anyone with the link; no tokens, no pairing code |
| `GET /api/recorded` | the recorded session view, or 404 when no recording is loaded |
| `GET /s/:id`, `/`, `/hash.js`, `/js/*`, `/css/*`, `/recorded-session.json` | static files from `web/` and `data/` |
| `GET /healthz` | `200 {"ok":true,"version":"<package version>"}` |

- Tokens: 32 random bytes base64url, sent as `Authorization: Bearer`. Page IDs: 16 random bytes.
  Pairing codes: 8 characters from `23456789ABCDEFGHJKMNPQRSTUVWXYZ`, shown `XXXX-XXXX`, compared
  case-insensitively and in constant time, one use, 30 minutes, redemption rate-limited per IP.
- State is an in-memory `Map` with an injected clock. A minute sweep deletes sessions 72 hours after
  their last accepted write (reads do not count).
- Limits (`schemas.ts`, `store.ts`, `server.ts`): body 256 KiB, diff 100 KiB, requirement 2,000
  characters, command 1,000, output tail 4,000, 20 versions, 200 records (runs, approvals and gate
  checks), 500 timeline rows, 500 live sessions, 10 failed pairing attempts per address per minute.
  Over a limit: `413`, `429` or `503`, naming it. Errors are JSON with `what` and `next`.
- Every response sets `Content-Security-Policy: default-src 'self'; script-src 'self'; worker-src
  'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`, `Referrer-Policy: no-referrer` and
  `X-Content-Type-Options: nosniff`. Session routes add `Cache-Control: no-store`, `X-Robots-Tag: noindex`.
- No `eval`, `new Function`, `vm`, `child_process` or file writes on payload content; never logged.
- Environment: `PORT` (8787), `SEANCE_PUBLIC_URL` (link base; unset gives `http://localhost:<port>`),
  `SEANCE_SESSION_TTL_HOURS` (72), `SEANCE_TRUST_PROXY` (1 behind one proxy, for the rate limiter).

## Web UI (`web/`)

Plain HTML, CSS and browser ES modules; no framework, bundler or inline scripts. The page polls the
session view every 2 seconds (not while the tab is hidden). No Server-Sent Events, no sockets.
- A review ledger: warm off-white paper, near-black ink, system fonts; a dark variant follows
  `prefers-color-scheme`. The status is a stamp in one ink, one shape per state: Approved (solid), Void
  (outlined, struck, both hashes side by side), Fails (double rule), Waiting (dashed). Text and shape
  carry state, never colour alone. Each version also gets a muted colour for a bar and a square.
- WCAG 2.2 AA contrast, visible focus rings, keyboard access, updates in an `aria-live="polite"`
  region, `prefers-reduced-motion` respected. No horizontal page scroll at 390 px; long diff lines
  scroll inside their block.
- Shared content is rendered with text nodes only; no `innerHTML`. The page shows the status it is sent
  and holds no approval rules.

## Commands

- `npm run build` (`tsc -p tsconfig.json` into `dist/`; emit only), `npm start` (built relay), `npm run
  dev` (`node --watch src/relay/main.ts`), `npm run typecheck` (`tsc -p tsconfig.check.json`: `src/`,
  `test/` and `web/`), `npm test` (`node --test "test/**/*.test.ts"`), `npm run check` (both).
  Render (`render.yaml`): build `npm ci && npm run build`, start `npm start`, health check `/healthz`.

## Testing rules

- `node:test`, `node:assert/strict` and `fast-check` only. Every invariant in `product.md` has a test;
  the pure ones are property tests: any changed byte or base changes the hash (CRLF is not normalised);
  covered iff an approval has exactly the hash, and a new version never inherits one; status follows
  the four rules in order; a pairing code redeems once; each role is refused the other's actions.
  Example tests cover expiry, no token, pairing code or diff text in any response or page, and the gate
  (off without a session file, closed when the relay is down).
- Parity: the test fetches `/hash.js` from the relay, checks the bytes equal the source and imports that
  copy. Golden vectors in `test/vectors/hash.json` pin the algorithm.
- End to end: two stdio MCP clients on two temp clones and a relay on a random port: open, join, failing
  run, new version, approval, an edit after approval (gate refuses, page Void), a passing gate. Injected
  clock, random ports, localhost only, no sleeps for timing.
