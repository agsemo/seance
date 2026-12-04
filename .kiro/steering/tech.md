# Tech: Séance

## Stack

- Node.js 24 (`.node-version` = `24`, `engines.node` = `>=24`). One npm package, `"type": "module"`.
- TypeScript in strict mode (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`,
  `erasableSyntaxOnly`, `verbatimModuleSyntax`). Relative imports use `.ts` extensions with
  `rewriteRelativeImportExtensions`. Tests and local use run sources directly (`node src/cli.ts`);
  `tsc` emits `dist/` for Render and the `seance` bin, since Node does not strip types in `node_modules`.
- `web/js/hash.js` is plain JavaScript with JSDoc, checked with `allowJs` + `checkJs`, served as is.
- Runtime dependencies, pinned: `@modelcontextprotocol/sdk` and `zod` (the SDK's version). Dev:
  `typescript`, `@types/node`, `fast-check`. HTTP via `node:http`. Add nothing else without a reason.

## Change hash (`web/js/hash.js`)

1. Base: lowercase full hex commit id (40 or 64 characters), otherwise error.
2. Diff: the exact bytes of the pinned git command below. No normalisation or trimming. Empty is an error.
3. Hash: SHA-256 of the UTF-8 bytes of `base`, one `\n`, then the diff bytes; lowercase hex. UIs show
   the first 12 characters.
4. The only implementation: a dependency-free ES module on `globalThis.crypto.subtle`, no imports, no
   `node:`. The CLI, local server, relay and browser import this same file.
5. Four checkpoints use it: the author's preview, the relay on receipt (refuses a mismatch), the
   reviewer's local server on the bytes it downloaded (before applying and approving), and the author's
   gate. The reviewer side never recomputes from its own tree.
6. A change to the algorithm needs new golden vectors and a decision in this file.

## Pinned git command (`src/local/git.ts`, one constant)

`git diff <base>..HEAD` with every output-changing option fixed: `--no-color`, `--no-ext-diff`,
`--no-textconv`, `--no-renames`, `--full-index`, `--unified=3`, `--inter-hunk-context=0`,
`--diff-algorithm=myers`, `--no-indent-heuristic`, `--no-relative`, `--src-prefix=a/`, `--dst-prefix=b/`,
`--ignore-submodules=none`, `-c core.quotepath=false`, and a git environment that ignores user and
system config. The companion `--numstat -z` call refuses binary changes. The spec fixes the final list.
A test runs the command in temp repos with hostile config (`diff.noprefix`, `diff.mnemonicPrefix`,
`diff.algorithm`, `diff.orderFile`, an external diff, a textconv, `color.ui`, `core.autocrlf`, ...) and
requires identical bytes. A diff that is not valid UTF-8 is refused.

## Local side (`src/local/`, `src/cli.ts`, `src/mcp.ts`)

- `src/local/` uses `node:` built-ins, global `fetch` with timeouts and `src/core/`; no npm imports.
  `src/cli.ts` and `src/mcp.ts` are thin and both call `src/local/actions.ts`.
- Local MCP server: stdio, same start command on both sides; runs git, hashes, talks HTTPS to the relay.
  No tool takes or returns a diff or file content. Text from the other side is returned labelled as data.
- Tools. Both: `get_session`, `wait_for_activity` (polls every 2 s, returns on change or after 25 s).
  Author: `preview`, `open_session`, `add_version` (the last two take the previewed hash and re-derive
  the diff). Reviewer: `join_session`, `fetch_version` (download, verify, apply in a scratch worktree
  under `.git/seance/`), `run_check` (the reviewer's command; exit code and last 8 KiB of output),
  `approve_version` (a version number; it uses the hash it verified). No free-text tool. Descriptions
  state the steps, including "show the preview to the user and wait for an explicit yes" on the two
  that send.
- Session file `.git/seance/session.json` (mode 0600): relay URL, page ID, role, token, base commit;
  never printed, logged or returned. Previews: `.git/seance/preview-<hash12>.diff`.
- CLI: `seance preview [--base <rev>]` (base defaults to `git merge-base HEAD @{u}`; warns if the base
  is on no remote branch; lists uncommitted changes as not included), `seance check [--kiro-hook]`,
  `seance install-hook`, `seance end` (deletes the session file; the author runs it, agents ask first).
- `seance check`: exit 0 if covered or if no author session file exists; exit 1 if not covered, relay
  unreachable (5 s timeout), or session expired or unknown. It prints both hashes and the next step.
  `--kiro-hook` reads the hook event JSON from stdin and exits 0 at once unless `tool_input.command`
  contains `git push`. Pre-push mode reads the pushed refs and checks each local tip the same way.
- `seance install-hook` writes the pre-push hook into `git rev-parse --git-path hooks` and refuses to
  overwrite one it did not write. `.kiro/hooks/*.json` defines a `PreToolUse` hook on the shell tool
  that runs the script beside it; Kiro blocks the call on any non-zero exit and shows stderr to the agent.

## Relay (`src/relay/`, one Node process, no MCP endpoint)

| Route | Purpose |
|---|---|
| `POST /api/sessions` | open: first version and requirement; returns link, author token, pairing code |
| `POST /api/sessions/:id/join` | pairing code in, reviewer token out |
| `POST /api/sessions/:id/versions` | author token; add a version |
| `POST /api/sessions/:id/runs`, `/approvals` | reviewer token |
| `POST /api/sessions/:id/checks` | author token; records a gate check, answers covered or not |
| `GET /api/sessions/:id` | session view for anyone with the link; no tokens, no pairing code |
| `GET /s/:id`, `/`, `/js/*`, `/css/*`, `/recorded-session.json` | static files from `web/` and `data/` |
| `GET /healthz` | `200 {"ok":true}` |

- Tokens: 32 random bytes base64url, sent as `Authorization: Bearer`. Page IDs: 16 random bytes.
  Pairing codes: 8 characters from `23456789ABCDEFGHJKMNPQRSTUVWXYZ`, shown `XXXX-XXXX`, compared
  case-insensitively and in constant time, one use, 30 minutes, redemption rate-limited per IP.
- State is an in-memory `Map` with an injected clock. A minute sweep deletes sessions 72 hours after
  their last accepted write (reads do not count). At most 500 live sessions.
- Limits (`src/core/limits.ts`): diff 100,000 bytes, requirement 2,000 characters, command 1,000
  characters, run output tail 8,192 bytes, 20 versions, 100 run records, 500 timeline rows. Over a
  limit: `413`, `429` or `503`, naming it. Errors are JSON with `what` and `next`.
- Every response sets `Content-Security-Policy: default-src 'self'; script-src 'self'; object-src
  'none'; base-uri 'none'; frame-ancestors 'none'`, `Referrer-Policy: no-referrer` and
  `X-Content-Type-Options: nosniff`. Session routes add `Cache-Control: no-store`, `X-Robots-Tag: noindex`.
- No `eval`, `new Function`, `vm`, `child_process` or file writes on payload content. Never log it.
- Environment: `PORT` (default 8787), `SEANCE_PUBLIC_URL` (for links), `SEANCE_SESSION_TTL_HOURS` (72).

## Web UI (`web/`)

Plain HTML, CSS and browser ES modules; no framework, bundler or inline scripts. The page polls the
session view every 2 seconds. No Server-Sent Events, no sockets.
- A review ledger: warm off-white paper, near-black ink, one accent, system font stacks only, hashes
  and diffs in the system monospace stack. A dark variant follows `prefers-color-scheme`, same contrast.
- The status is a stamp, one shape per state: Approved (solid, green ink), Void (outlined, struck, amber
  ink, both hashes side by side), Fails, Waiting. Text and shape carry state, never colour alone.
- WCAG 2.2 AA contrast, visible focus rings, keyboard access, updates announced in an
  `aria-live="polite"` region, `prefers-reduced-motion` respected. Works from 320 px wide; long diff
  lines scroll inside their block.
- Shared content is rendered with `textContent` only; no `innerHTML`. The page shows the status it is
  sent and holds no approval rules.

## Commands

- `npm run build` (`tsc -p tsconfig.json` into `dist/`), `npm start` (built relay), `npm run dev`
  (`node --watch src/relay/main.ts`), `npm run typecheck` (`tsc --noEmit`, then `tsc -p
  tsconfig.check.json`), `npm test` (`node --test "test/**/*.test.ts"`).

Render (`render.yaml`): web service, build `npm ci && npm run build`, start `npm start`, health check
`/healthz`, port from `PORT`. The relay serves `web/` and `data/` from the package, never from `dist/`.

## Testing rules

- `node:test`, `node:assert/strict` and `fast-check` only. Every invariant in `product.md` has a
  property test, at minimum:
  - any changed byte or base gives a different hash; CRLF is not normalised;
  - covered iff an approval has exactly the hash; a new version never inherits one; status follows
    the four rules in order;
  - a pairing code redeems once, case-insensitively; each role is refused the other's actions;
  - nothing in an expired session counts or is returned;
  - no API response or HTML contains a token or pairing code; HTML contains no diff text;
  - the gate is off without a session file and fails closed when the relay is down.
- Parity: the test fetches `/js/hash.js` from the relay, checks the bytes equal the source and imports
  that copy. Golden vectors in `test/vectors/hash.json` pin the algorithm.
- End to end: two stdio MCP clients on two temp clones and a relay on a random port: open, join, failing
  run, new version, approval, an edit after approval (gate refuses, page Void), a passing gate.
- Injected clock, random ports, localhost only, no sleeps for timing.
