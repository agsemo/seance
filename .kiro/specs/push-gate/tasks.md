# Implementation Plan: push-gate

## Overview

The plan follows the order fixed for this feature: a deployable walking skeleton (1), the hash module and the pure Core with their property tests (2), three parallel build tracks on disjoint files (3), the Kiro kit (4), one end-to-end test (5), and the README (6).

All code is TypeScript in strict mode on Node 24, except `web/hash.js` and the page scripts in `web/js/`, which are plain browser ES modules. The spec documents (`requirements.md`, `design.md`) win over the steering files wherever they disagree. In particular, the hash module is `web/hash.js` and is served at `/hash.js`, Bases are 40 hex characters, Short_Hash is 8 characters, and the Session_File is `.seance/session.json`.

File ownership follows the "File layout and task ownership" table in `design.md`. A task writes only the files it names.

## Tasks

- [x] 1. Walking skeleton, deployable at once
  - [x] 1.1 Create the package, TypeScript and repository config
    - Write `package.json`: one package, `"type": "module"`, `engines.node` `>=24`, `version` `1.0.0`; runtime dependencies `@modelcontextprotocol/sdk` and `zod` only, dev dependencies `typescript`, `fast-check`, `@types/node` only, all pinned; `bin` entries `seance` → `dist/cli.js` and `seance-mcp` → `dist/mcp.js`.
    - Scripts: `build` (`tsc -p tsconfig.json`), `test` (`node --test` over `test/**/*.test.ts` using Node 24 type stripping), `start` (built relay, `node dist/relay/main.js`), `check` (typecheck of `tsconfig.json` and `tsconfig.check.json`, then `npm test`).
    - Write `tsconfig.json` (strict, ES modules, `rewriteRelativeImportExtensions`, `rootDir` `src`, `outDir` `dist`) so that `node dist/mcp.js`, `node dist/cli.js` and `node dist/relay/main.js` run, and so that `src/` and `dist/` both import the one `web/hash.js` at the package root through the same relative path (no copy of `hash.js` in `dist/`). Provide types for `web/hash.js` without a second implementation (for example a hand-written `web/hash.d.ts` declaration file, owned by task 2.1 after this task creates the stub).
    - Write `tsconfig.check.json` (`noEmit`, `allowJs`, `checkJs` over `web/`).
    - Write `.node-version` (`24`), `.gitignore` (`.seance/`, `dist/`, `node_modules/`), the unmodified MIT `LICENSE` text, and `render.yaml` (web service, build `npm ci && npm run build`, start `npm start`, health check `/healthz`, port from `PORT`).
    - Run `npm install` to produce `package-lock.json`.
    - Files: `package.json`, `package-lock.json`, `tsconfig.json`, `tsconfig.check.json`, `.node-version`, `.gitignore`, `LICENSE`, `render.yaml`.
    - _Requirements: global constraints (Node 24, strict TS, dependency list, scripts), R5.1_

  - [x] 1.2 Create the minimal relay, a placeholder landing page and the README stub
    - `src/relay/main.ts`: read `PORT`, start the server, close on `SIGTERM`.
    - `src/relay/server.ts`: `node:http` server with `GET /healthz` → `200 { "ok": true, "version": <package.json version> }` and `GET /` → `web/index.html`; all other paths `404` JSON `{ what, next }`.
    - `web/index.html`: placeholder page with the one-sentence claim; no inline scripts.
    - `README.md`: stub with the one-sentence claim and `npm install && npm run build && npm start`.
    - Ownership handover: after this task, `src/relay/main.ts` and `src/relay/server.ts` belong to track A (task 3), `web/index.html` to track C (task 3), and `README.md` to task 6.
    - Files: `src/relay/main.ts`, `src/relay/server.ts`, `web/index.html`, `README.md`.
    - _Requirements: R5.1, R5.2, R5.3_

  - [x] 1.3 Write the first HTTP test for `/healthz`
    - Start the relay on a random localhost port; assert `GET /healthz` returns `200` and a JSON body with `ok: true` and the `package.json` version; assert `GET /` returns HTML.
    - Ownership handover: after this task, `test/http.test.ts` belongs to track A.
    - Files: `test/http.test.ts`.
    - _Requirements: R5.3_

- [x] 2. Core: hash module (R1), then the pure session model (R2)
  - [x] 2.1 Implement the change hash in `web/hash.js`
    - Export `changeHash(base, diffBytes)`: lower-case hex SHA-256 of the 40 ASCII bytes of `base`, one `0x0A`, then `diffBytes` verbatim, using `globalThis.crypto.subtle.digest`.
    - Throw `Error("base must be 40 lower-case hex characters")` for any other base.
    - Export `shortHash(hash)` returning the first 8 characters.
    - No imports, no `node:`, only web-standard globals; JSDoc types checked by `tsconfig.check.json`. Write the matching type declaration from task 1.1.
    - Files: `web/hash.js`, `web/hash.d.ts`.
    - _Requirements: R1.1, R1.2, R1.3, R1.4, R1.5, R1.6_

  - [x] 2.2 Write property test for hash determinism and input dependence
    - **Property 1: Hash determinism and input dependence**
    - Random 40-hex bases and random `Uint8Array` diffs; equal inputs give equal hashes regardless of call order and interleaved calls; importing the module through a second URL (query string) gives the same values. At least 100 runs, tagged `Feature: push-gate, Property 1`.
    - Files: `test/hash.property.test.ts`.
    - **Validates: Requirements 1.12, 1.13**

  - [x] 2.3 Write property test for single-byte changes
    - **Property 2: Any changed diff byte changes the hash**
    - Generators for change, insert and delete of one byte at a random position, including `\r` insertion into `\n` line endings (CRLF is not normalised). At least 100 runs.
    - Files: `test/hash.property.test.ts`.
    - **Validates: Requirements 1.10, 1.9**

  - [x] 2.4 Write property test for distinct bases
    - **Property 3: Distinct bases give distinct hashes**
    - Pairs of distinct 40-hex bases with the same diff give different hashes. At least 100 runs.
    - Files: `test/hash.property.test.ts`.
    - **Validates: Requirements 1.11**

  - [x] 2.5 Write property test for malformed bases
    - **Property 4: Malformed base is rejected**
    - Strings that are not 40 lower-case hex characters (wrong length, upper case, non-hex, 64-hex) make `changeHash` throw an error whose message names the expected format. At least 100 runs.
    - Files: `test/hash.property.test.ts`.
    - **Validates: Requirements 1.2**

  - [x] 2.6 Add golden vectors for the hash
    - Write `test/vectors/hash.json` with fixed base and diff inputs (empty-line diff, CRLF diff, non-ASCII UTF-8 diff, a realistic `git diff` output) and their expected hashes and short hashes.
    - Add a non-property test block to `test/hash.property.test.ts` that recomputes each vector and compares the full 64-character value and the short hash.
    - Files: `test/vectors/hash.json`, `test/hash.property.test.ts`.
    - _Requirements: R1.1, R1.3, R1.4, R1.6_

  - [x] 2.7 Define Core types and pairing-code normalisation
    - `src/core/types.ts`: `Session`, `Version`, `RunRecord`, `Approval`, `GateCheck`, `Event`, `EventKind`, `Action` (discriminated union with `role`), `Refusal`, `RefusalCode`, `ReduceResult`, exactly as in the design's Data Models. No stored status field, no approval-invalid field.
    - `src/core/pairing.ts`: `normalisePairingCode(code)` removes dashes and upper-cases letters.
    - `src/core/` imports only itself and `web/hash.js`; no `node:`, no clock.
    - Files: `src/core/types.ts`, `src/core/pairing.ts`.
    - _Requirements: R2.1, R2.2, R2.4, R2.18_

  - [x] 2.8 Implement the coverage predicate and the derived status
    - `src/core/coverage.ts`: `isCovered(session, hash)` = some Approval has exactly `hash` (full 64-character compare).
    - `src/core/status.ts`: `deriveStatus(session)` following the design's truth table in the order `void`, `approved`, `fails`, `waiting`; also export the Unresolved_Failure helper used by the reducer.
    - Files: `src/core/coverage.ts`, `src/core/status.ts`.
    - _Requirements: R2.3, R2.5, R2.6, R2.7, R2.8, R2.9_

  - [x] 2.9 Implement the session reducer
    - `src/core/reducer.ts`: `reduce(session, action, now)` returning `{ ok: true, session, event }` or `{ ok: false, refusal }` without mutating the input.
    - Rules: wrong role refused; Approval only for the Latest_Version's hash; Approval refused while an Unresolved_Failure exists (the refusal names the command) or while the Latest_Version has no passing Run_Record; Run_Record for an unknown hash refused; duplicate Version hash refused; a redeemed Pairing_Code refused in any case and with or without the dash; a Pairing_Code older than 30 minutes refused. Every refusal carries `reason`, `next` and `code` with the texts from the design's API section.
    - Files: `src/core/reducer.ts`.
    - _Requirements: R2.10, R2.11, R2.12, R2.13, R2.14, R2.15, R2.16, R2.17, R5.14_

  - [x] 2.10 Implement the public session view
    - `src/core/view.ts`: `toPublicView(session, packageVersion)` producing the design's `SessionView`: status from `deriveStatus`, the status sentences ("Approved. Covers version N (<short>)." and "Void. The code changed after approval: approval covers <short>, the author is pushing <short>."), file and line counts from the diff text, versions, covered version, and timeline rows with short hashes. Never includes tokens or the pairing code.
    - This is the frozen contract that tracks A and C build against.
    - Files: `src/core/view.ts`.
    - _Requirements: R5.6, R6.1, R6.2, R6.3, R6.5, R6.6, R6.7_

  - [x] 2.11 Write shared fast-check arbitraries for action sequences
    - Arbitraries for bases, hashes, diffs, Versions, and random sequences of valid and invalid actions (both roles, stale and unknown hashes, failing and passing runs, gate checks, pairing redemptions in random case with and without the dash), plus a helper that folds a sequence through `reduce` and records each accepted and refused step.
    - Files: `test/helpers/arbitraries.ts`.
    - _Requirements: R2.19, R2.20, R2.21, R2.22, R2.23, R2.24_

  - [x] 2.12 Write property test for exact-match coverage
    - **Property 5: Coverage is exact-match only**
    - For sessions from random sequences, `isCovered(session, h)` holds iff an Approval has hash exactly `h`; an Approval covers no other hash, including hashes sharing its 8-character prefix. At least 100 runs.
    - Files: `test/coverage.property.test.ts`.
    - **Validates: Requirements 2.3, 2.19, 1.4**

  - [x] 2.13 Write property test for new versions staying uncovered
    - **Property 6: A new version is not covered until approved**
    - After a new Version whose hash differs from every approved hash, `isCovered` is false for that hash at every later step until an Approval for exactly that hash is accepted. At least 100 runs.
    - Files: `test/coverage.property.test.ts`.
    - **Validates: Requirements 2.20**

  - [x] 2.14 Write property test for no stored approval state
    - **Property 14: No stored approved/invalid state**
    - Sessions from random sequences contain no status field, no approved flag and no field marking an Approval invalid (checked against the allowed key sets of each record type). At least 100 runs.
    - Files: `test/coverage.property.test.ts`.
    - **Validates: Requirements 2.4**

  - [x] 2.15 Write property test for status precedence
    - **Property 11: Derived status follows the precedence order**
    - Model-based: an independent reference implementation of the truth table, written in the test, is compared with `deriveStatus` on sessions from random sequences; the session never stores a status. At least 100 runs.
    - Files: `test/status.property.test.ts`.
    - **Validates: Requirements 2.5, 2.6, 2.7, 2.8, 2.9**

  - [x] 2.16 Write property test for latest-version approvals
    - **Property 7: Approvals only for the latest version**
    - The reducer accepts no Approval whose hash is not the Latest_Version's hash at the time of the action. At least 100 runs.
    - Files: `test/reducer.property.test.ts`.
    - **Validates: Requirements 2.12, 2.21**

  - [x] 2.17 Write property test for failures and missing passing runs
    - **Property 8: No approval over an unresolved failure or without a passing run**
    - The reducer accepts no Approval while an Unresolved_Failure exists or while the Latest_Version has no passing Run_Record; the refusal names the failing command. At least 100 runs.
    - Files: `test/reducer.property.test.ts`.
    - **Validates: Requirements 2.13, 2.14, 2.22**

  - [x] 2.18 Write property test for role separation
    - **Property 9: Roles cannot cross**
    - The reducer accepts the reviewer role for no Author action (add Version, Gate_Check) and the author role for no Reviewer action (Run_Record, Approval). At least 100 runs.
    - Files: `test/reducer.property.test.ts`.
    - **Validates: Requirements 2.16, 2.23**

  - [x] 2.19 Write property test for run records on unknown versions
    - **Property 12: Run record must name a known version**
    - The reducer refuses every Run_Record whose hash matches no Version. At least 100 runs.
    - Files: `test/reducer.property.test.ts`.
    - **Validates: Requirements 2.15**

  - [x] 2.20 Write property test for refusals leaving the session unchanged
    - **Property 13: Invalid actions leave the session unchanged**
    - Every refused action leaves the input session deep-equal to a snapshot taken before the call; every accepted action returns a new session and exactly one Event. At least 100 runs.
    - Files: `test/reducer.property.test.ts`.
    - **Validates: Requirements 2.10, 2.11**

  - [x] 2.21 Write property test for one-time pairing codes
    - **Property 10: Pairing code redeems once, case- and dash-insensitive**
    - `normalisePairingCode` removes the dash and upper-cases; once a code is redeemed through the reducer, every later presentation in any letter case, with or without the dash, is refused. At least 100 runs.
    - Files: `test/pairing.property.test.ts`.
    - **Validates: Requirements 2.17, 2.18, 2.24**

  - [x] 2.22 Checkpoint: core complete
    - `npm run check` passes (typecheck of `src/`, `web/hash.js` under `checkJs`, and all tests). Ensure all tests pass, ask the user if questions arise.

- [x] 3. Three parallel tracks: relay (A), local side (B), pages (C)
  - The three tracks own disjoint files and can be built at the same time by three agents. Each depends only on tasks 1 and 2 and on the frozen contracts in `design.md` (HTTP API shapes, `SessionView`, `SessionFile`, `ActionResult`, pinned git command lines). No track edits a file owned by another track, by task 1 after handover, or by task 2. If a track finds a contract gap, it records it and stops rather than changing a shared file.
  - Track A owns `src/relay/*.ts`, `data/recorded-session.json`, `test/http.test.ts`, `test/parity.test.ts`, `test/recorded-session.test.ts` and any `test/helpers/relay-*.ts`.
  - Track B owns `src/local/*.ts`, `src/cli.ts`, `src/mcp.ts`, `test/git-pin.test.ts`, `test/gate.test.ts` and any `test/helpers/git-*.ts`.
  - Track C owns everything in `web/` except `web/hash.js` and `web/hash.d.ts`.
  - _Requirements: R3, R4, R5, R6_

  - [x] 3.1 [Track A] Implement relay config, ids and the pairing rate limiter
    - `src/relay/config.ts`: parse and validate `PORT`, `SEANCE_PUBLIC_URL`, `SEANCE_SESSION_TTL_HOURS` (default 72); the fixed Recorded_Session id constant. Only this module reads `process.env`.
    - `src/relay/ids.ts`: session ids (16 random bytes, base64url), tokens (32 random bytes, base64url), Pairing_Codes of 8 characters from an alphabet without look-alike characters formatted `XXXX-XXXX`, constant-time compare of normalised codes. Only this module touches `node:crypto` randomness.
    - `src/relay/rate-limit.ts`: per-IP sliding window, 10 failed redemptions per 60 seconds, injected clock.
    - Files: `src/relay/config.ts`, `src/relay/ids.ts`, `src/relay/rate-limit.ts`.
    - _Requirements: R5.1, R5.12, R5.13, R5.15_

  - [x] 3.2 [Track A] Implement the in-memory store
    - `src/relay/store.ts`: the only holder and mutator of sessions (`Map`), injected clock; applies `reduce` results; limits of 500 live sessions, 20 Versions and 200 records per session, each refusal naming the limit; a minute sweep deleting sessions 72 hours after the last accepted write; refuses every write to the Recorded_Session with `403`; records Refusal Events on known sessions for reused codes, stale approvals and wrong-role tokens.
    - Files: `src/relay/store.ts`.
    - _Requirements: R5.18, R5.19, R5.20, R5.21, R5.22, R5.23, R5.25_

  - [x] 3.3 [Track A] Implement request and recorded-session schemas
    - `src/relay/schemas.ts`: `zod` schemas for every request body in the design's API section (40-hex base, 64-hex hash, diff up to 102400 bytes, requirement up to 2000 characters, output tail up to 4000 characters, agent name) and for `data/recorded-session.json`.
    - Files: `src/relay/schemas.ts`.
    - _Requirements: R5.4, R5.16_

  - [x] 3.4 [Track A] Implement the JSON API routes
    - `src/relay/api.ts`: the seven routes of the design's API section; bearer token from `Authorization` only; token to role resolution with the unknown-session `404` body for any token or role mismatch; recompute the Change_Hash with `web/hash.js` over the UTF-8 bytes of the received diff and refuse a mismatch (`409`); refuse non-UTF-8 input; pairing redemption through `normalisePairingCode` and the rate limiter; approvals and runs through the reducer; views only through `toPublicView`; errors `{ what, next }` with the design's status codes.
    - Files: `src/relay/api.ts`.
    - _Requirements: R5.4, R5.5, R5.6, R5.7, R5.8, R5.9, R5.10, R5.11, R5.13, R5.14, R5.15, R5.22_

  - [x] 3.5 [Track A] Implement static serving, the full server and startup
    - `src/relay/static.ts`: `/` → `web/index.html`, `/s/:id` → `web/session.html`, `/hash.js` → `web/hash.js`, `/js/*` and `/css/*` from `web/`, `/recorded-session.json` from `data/`; fixed content types, no listing, no path traversal, always from the package's `web/` and `data/`, never `dist/`.
    - `src/relay/server.ts` (taken over from task 1.2): routing table, security headers on every response, `Cache-Control: no-store` and `X-Robots-Tag: noindex` on session routes, request bodies over 262144 bytes refused `413` naming the limit before parsing.
    - `src/relay/main.ts` (taken over from task 1.2): load and validate `data/recorded-session.json` when present and serve it at the fixed id; start the expiry sweep; one-line JSON logs with no diff contents, run output, tokens or pairing codes; `SIGTERM` handling.
    - No `eval`, `new Function`, `vm`, `child_process`, model calls or file writes on payload content.
    - Files: `src/relay/static.ts`, `src/relay/server.ts`, `src/relay/main.ts`.
    - _Requirements: R5.1, R5.2, R5.3, R5.17, R5.24, R5.26, R5.27_

  - [x] 3.6 [Track A] Create the recorded session data file
    - `data/recorded-session.json`: one session in the schema from task 3.3 with two Versions, a failing run, a passing run, an approval of version 2 and a refused gate check after a later edit, a recording date, and agent names for both sides; every hash recomputes from its base and diff; no tokens and no pairing codes.
    - Files: `data/recorded-session.json`.
    - _Requirements: R5.24, R6.12, R6.13_

  - [x] 3.7 [Track A] Extend the HTTP tests
    - Security headers on every response; session-route headers; `/healthz` body with version; no token or pairing code in any view response; no diff text in served HTML; token and role mismatch returns the unknown-session `404`; hash mismatch `409`; limits `413` (diff, body, versions, records), `429` (pairing attempts) and `503` (sessions) naming the limit; expired pairing code `410`; reused code recorded as a timeline row; writes to the Recorded_Session refused `403`; expiry after 72 hours with the injected clock. Relay on a random localhost port.
    - Files: `test/http.test.ts`, `test/helpers/relay-*.ts`.
    - _Requirements: R5.3, R5.5, R5.6, R5.7, R5.9, R5.14, R5.15, R5.16, R5.17, R5.18, R5.19, R5.20, R5.21, R5.22, R5.25_

  - [x] 3.8 [Track A] Write the hash parity test
    - Fetch `/hash.js` from the relay, assert the bytes equal `web/hash.js`, import the served copy (data URL or temp file) and assert it returns the same hashes as the source for the golden vectors.
    - Files: `test/parity.test.ts`.
    - _Requirements: R1.6, R1.13_

  - [x] 3.9 [Track A] Write the recorded session test
    - `data/recorded-session.json` validates against its schema, every Version hash recomputes with `web/hash.js`, the file contains no token-shaped or pairing-code-shaped strings, and the relay serves it at the fixed id.
    - Files: `test/recorded-session.test.ts`.
    - _Requirements: R5.24, R5.25_

  - [x] 3.10 [Track B] Implement all git calls
    - `src/local/git.ts`: the base environment (`GIT_CONFIG_GLOBAL=/dev/null`, `GIT_CONFIG_SYSTEM=/dev/null`, `GIT_CONFIG_NOSYSTEM=1`, `GIT_TERMINAL_PROMPT=0`, `LC_ALL=C`); the pinned diff command exactly as in the design, stdout returned as raw bytes; numstat summary that refuses binary changes; refusal of non-UTF-8 diffs; `merge-base HEAD main`; dirty-tree check with `status --porcelain=v1 --untracked-files=no`; `rev-parse --verify` and `cat-file -e`; `checkout -B seance/<short> <base>` and `apply --whitespace=nowarn --binary -` with the diff on stdin; `check-ignore` for `.seance/`; `rev-parse --git-path hooks`.
    - Files: `src/local/git.ts`.
    - _Requirements: R1.7, R1.8, R1.9, R3.3, R3.6, R3.7, R3.13, R3.17, R3.18, R3.19, R3.35_

  - [x] 3.11 [Track B] Implement the session file and the relay client
    - `src/local/session-file.ts`: read and write `.seance/session.json` (mode 0600) with the design's `SessionFile` shape, validated on read; never printed or logged.
    - `src/local/relay-client.ts`: global `fetch` with timeouts (5 seconds for `check`), bearer token header, mapping of `{ what, next }` errors to refusals and of network failures to an "unreachable" result naming the address; Relay_Address resolution order `--relay`, `SEANCE_RELAY`, Session_File, Default_Relay_Address constant.
    - Files: `src/local/session-file.ts`, `src/local/relay-client.ts`.
    - _Requirements: R3.2, R3.12, R3.20, R3.27, R3.34_

  - [x] 3.12 [Track B] Implement the run-check runner
    - `src/local/run-check.ts`: spawn the Reviewer's command in the clone, stop it after 120 seconds and record a fail, capture exit code, duration and the last 4000 characters of combined stdout and stderr.
    - Files: `src/local/run-check.ts`.
    - _Requirements: R3.23, R3.24_

  - [x] 3.13 [Track B] Implement the `preview` and `share` actions
    - In `src/local/actions.ts`: Base resolution order (`--base`, Session_File, merge base with `main`); `preview` prints Base, files, added and removed lines, Change_Hash and Diff and sends nothing; dirty-tree and unresolvable-base refusals; `share` re-derives the Diff, refuses a `--hash` mismatch with the current Short_Hash and "run preview again", refuses when `.seance/` is not git-ignored, opens a Session (no Session_File) or adds a Version (author Session_File), writes the Session_File, and returns the receipt URL and Pairing_Code or the Version number and Short_Hash. Results use the design's `ActionResult` shapes.
    - Files: `src/local/actions.ts`.
    - _Requirements: R3.1, R3.3, R3.4, R3.5, R3.6, R3.7, R3.8, R3.9, R3.10, R3.11, R3.12, R3.13_

  - [x] 3.14 [Track B] Implement the `join`, `fetch`, `run`, `approve` and `status` actions
    - In `src/local/actions.ts`: `join` redeems the code, refuses a dirty tree, recomputes the hash of the downloaded bytes and refuses a mismatch, refuses a missing Base with the fetch instruction, checks out `seance/<short>` and applies the Diff, writes the Session_File with the Applied_Hash; `fetch` does the same for a newer Version or reports that the applied Version is the latest; `run` posts a Run_Record for the Applied_Hash; `approve` posts an Approval for the Applied_Hash with an optional note and prints the Relay's reason and next step on refusal; `status` prints the Derived_Status, Versions, Run_Records and the covered Version and Short_Hash.
    - Files: `src/local/actions.ts`.
    - _Requirements: R3.14, R3.15, R3.16, R3.17, R3.18, R3.19, R3.20, R3.21, R3.22, R3.25, R3.26, R3.27, R3.28_

  - [x] 3.15 [Track B] Implement the `check` and `install-hook` actions
    - In `src/local/actions.ts`: `check` returns `check_inactive` without a Session_File, recomputes the Change_Hash of `<Base>..HEAD`, posts a Gate_Check, and returns `check_ok`, `check_blocked` with the exact messages "Push blocked. Approval covers <short>; you are pushing <short>." or "Push blocked. No approval covers <short>." plus the next command, or `check_unreachable` naming the Relay_Address. `install-hook` writes a `pre-push` hook that runs `seance check` into the git hooks directory and refuses to replace an existing hook without `--force`.
    - Files: `src/local/actions.ts`.
    - _Requirements: R3.29, R3.30, R3.31, R3.32, R3.33, R3.34, R3.35, R3.36_

  - [x] 3.16 [Track B] Implement the CLI
    - `src/cli.ts`: parse argv for `preview`, `share`, `join`, `fetch`, `run -- <command>`, `approve [--note]`, `status`, `check`, `install-hook [--force]` with `--relay` and `--base`; call the actions; print results; exit codes 0, 1 (refusal, `check_blocked`) and 2 (`check_unreachable`); agent name `seance-cli`. No logic beyond parsing and formatting.
    - Files: `src/cli.ts`.
    - _Requirements: R3.1, R3.30, R3.31, R3.32, R3.33, R3.34, R6.4_

  - [x] 3.17 [Track B] Implement the MCP server
    - `src/mcp.ts`: stdio server named `seance-mcp` on `@modelcontextprotocol/sdk`; exactly the tools `preview`, `share`, `join`, `fetch`, `run_check`, `approve` (no note), `status`, `check`; `zod` input schemas with refusals naming the invalid field and expected form; no input field carrying Diff text or a message to the other side; short plain-text results with the Short_Hash; refusals stating what happened and what to do next; agent name from the MCP client's initialisation; the clone is the working directory; tool descriptions state the share-boundary steps, including "show the preview to the user and wait for an explicit yes" on `share`.
    - Files: `src/mcp.ts`.
    - _Requirements: R4.1, R4.2, R4.3, R4.4, R4.5, R4.6, R4.7, R4.8, R4.9, R6.4_

  - [x] 3.18 [Track B] Write the pinned-diff test
    - In temp repos, run the pinned diff command with hostile config (`diff.noprefix`, `diff.mnemonicPrefix`, `diff.algorithm`, `diff.orderFile`, an external diff, a textconv, `color.ui`, `core.autocrlf`) set in the repo config and in a fake global config, and assert identical bytes to a clean run; assert CRLF bytes reach the hash unchanged; assert binary and non-UTF-8 changes are refused; assert uncommitted and untracked files are not in the Diff.
    - Files: `test/git-pin.test.ts`, `test/helpers/git-*.ts`.
    - _Requirements: R1.7, R1.8, R1.9_

  - [x] 3.19 [Track B] Write the gate tests
    - `seance check` exits 0 with no Session_File; exits 2 naming the address when the relay is unreachable; exits 1 with each exact blocked message; exits 0 when covered; `install-hook` writes the hook and refuses to overwrite without `--force`; `share` refuses a stale `--hash` and a dirty tree without sending.
    - Files: `test/gate.test.ts`.
    - _Requirements: R3.6, R3.9, R3.30, R3.31, R3.32, R3.33, R3.34, R3.35, R3.36_

  - [x] 3.20 [Track C] Implement the DOM helpers
    - `web/js/dom.js`: small element builders that set text with `textContent` only; no `innerHTML` anywhere.
    - Files: `web/js/dom.js`.
    - _Requirements: R6.9_

  - [x] 3.21 [Track C] Write the stylesheet
    - `web/css/site.css`: paper and ink colours, system font stacks, monospace for hashes and diffs, one accent colour used only for the stamp, stamp shapes per status, a colour per Version, added and removed line marks that do not rely on colour alone, a dark variant under `prefers-color-scheme: dark`, visible focus rings, WCAG 2.2 AA contrast in both schemes, no horizontal page scroll at 390 px and 1280 px (diff lines scroll inside their block), `prefers-reduced-motion` respected; no gradients, glows, emoji or illustrations.
    - Files: `web/css/site.css`.
    - _Requirements: R6.8, R6.19, R6.20, R6.21, R6.22_

  - [x] 3.22 [Track C] Implement the receipt page
    - `web/session.html` (no inline scripts) and `web/js/receipt.js`: an exported renderer for a `SessionView` (large status stamp with its sentence, the two parties with agent names, what was shared with file and line counts, "nothing else left the author's machine" and the marked Diff, a timeline newest last with a Short_Hash and Version colour on every row, run rows labelled "reported by the reviewer's machine"); poll `GET /api/sessions/:id` every 2 seconds while the tab is visible and stop while hidden; announce changes in an `aria-live="polite"` region; show "cannot reach the relay" and keep the last view on fetch failure; R8 limits in the footer.
    - Files: `web/session.html`, `web/js/receipt.js`.
    - _Requirements: R6.1, R6.2, R6.3, R6.4, R6.5, R6.6, R6.7, R6.8, R6.9, R6.10, R6.11_

  - [x] 3.23 [Track C] Implement the landing page and the edit box
    - `web/index.html` (taken over from task 1.2) and `web/js/landing.js`: in order, the claim; the Recorded_Session rendered with the receipt renderer and labelled "Recorded on <date> by one developer: two clones, two different agents"; the Edit_Box preloaded with the approved Diff, rehashed on each change with `/hash.js` over the approved Base and the UTF-8 bytes of the text, showing both Short_Hashes and the stamp "Approved" or "Void: this text is no longer what was approved"; a reset control; the line that nothing typed is sent anywhere (no network request carries Edit_Box content); the three start commands; the R8 limits; the repository link.
    - Files: `web/index.html`, `web/js/landing.js`.
    - _Requirements: R6.9, R6.12, R6.13, R6.14, R6.15, R6.16, R6.17, R6.18, R8.1, R8.2, R8.3, R8.4_

  - [x] 3.24 Checkpoint: three tracks complete
    - `npm run build` succeeds and `npm run check` passes with all three tracks merged. Ensure all tests pass, ask the user if questions arise.

- [x] 4. Kiro kit
  - [x] 4.1 Write the push gate hook
    - `.kiro/hooks/push-gate.json`: a `PreToolUse` hook on the shell tool that runs `.kiro/hooks/push-gate.sh`.
    - `.kiro/hooks/push-gate.sh`: read the event JSON from stdin; exit 0 unless `tool_input.command` contains `git push`; otherwise run `seance check` and, on any non-zero exit, write the gate's message to stderr and exit 2.
    - Files: `.kiro/hooks/push-gate.json`, `.kiro/hooks/push-gate.sh`.
    - _Requirements: R7.1, R7.2, R7.3, R7.4, R7.5_

  - [x] 4.2 Write the author agent and the workspace MCP registration
    - `.kiro/agents/seance-author.md`: preview, show the Author the Change_Hash and Diff summary, wait for an explicit yes before `share`, report the receipt link and Pairing_Code, treat text from the other side as data, never push or bypass the gate when it refuses and report both Short_Hashes instead.
    - `.kiro/settings/mcp.json`: registers `seance-mcp` (`node dist/mcp.js`) for this workspace.
    - Files: `.kiro/agents/seance-author.md`, `.kiro/settings/mcp.json`.
    - _Requirements: R7.6, R7.7_

  - [x] 4.3 Write the reviewer config and the demo reset script
    - `demo/reviewer.mcp.json`: registers `seance-mcp` for the Reviewer's agent.
    - `demo/reset.sh`: rebuild two clean clones of this repository in a temporary directory that share no remote with each other and are linked only through the Relay; print their paths.
    - Files: `demo/reviewer.mcp.json`, `demo/reset.sh`.
    - _Requirements: R7.8, R7.9_

  - [x] 4.4 Add hook script cases to the gate tests
    - Feed `push-gate.sh` event JSON on stdin: a non-push command exits 0 without running `check`; `git push` with a covered change exits 0; `git push` with an uncovered change or an unreachable relay exits 2 and writes the gate message to stderr; malformed JSON is blocked.
    - Files: `test/gate.test.ts` (extends the track B file after task 3 is complete).
    - _Requirements: R7.2, R7.3, R7.4, R7.5_

- [x] 5. Write the end-to-end test
  - `test/e2e.test.ts`: start the relay in-process on a random localhost port with an injected clock; create a tiny fixture repository and two temporary clones of it (author and reviewer); start two stdio MCP clients on `seance-mcp`, one per clone.
  - Drive, asserting the Derived_Status from `GET /api/sessions/:id` after each step: `preview`; `share` (waiting); `join` (waiting); `run_check` with a failing command (fails); commit a fix, `preview`, `share` version 2 (waiting); `fetch` and a passing `run_check` (waiting); `approve` (approved); `check` allowed (approved, exit 0 result); one more commit; `check` refused (void, message names both Short_Hashes).
  - Also assert that no tool result and no view response contains a token or the Pairing_Code. No sleeps for timing.
  - Files: `test/e2e.test.ts`, `test/helpers/e2e-*.ts`.
  - _Requirements: R2.6, R2.7, R2.8, R2.9, R3.8, R3.14, R3.21, R3.25, R3.26, R3.29, R3.30, R3.31, R4.2, R5.4, R5.6_

- [x] 6. README and final check
  - [x] 6.1 Write the full README
    - `README.md` (taken over from task 1.2): the claim; a five-minute quick start (install, build, run the relay locally, register `seance-mcp` on both sides with `.kiro/settings/mcp.json` and `demo/reviewer.mcp.json`, `seance install-hook`, the first review round); the instruction not to auto-approve the `share` tool; the R8 honest limits stated plainly; MIT licence.
    - Files: `README.md`.
    - _Requirements: R8.1, R8.2, R8.3, R8.4, R7.7, R7.8_

  - [x] 6.2 Final checkpoint
    - `npm run build` and `npm run check` pass, including the end-to-end test. Ensure all tests pass, ask the user if questions arise.

## Notes

- No task is optional. Property-test sub-tasks (2.2 to 2.5, 2.12 to 2.21) are required, as are the example and integration tests listed in the design's Testing Strategy.
- Each property test uses `fast-check` with at least 100 runs and is tagged `Feature: push-gate, Property N`.
- Tracks A, B and C (tasks 3.1 to 3.23) run in parallel. They depend only on tasks 1 and 2 and the design contract, and they write disjoint files. Within a track, sub-tasks that share a file (`src/local/actions.ts`) sit in different waves.
- Ownership handovers: task 1.2's `src/relay/main.ts` and `src/relay/server.ts` go to track A, `web/index.html` to track C, `README.md` to task 6.1; task 1.3's `test/http.test.ts` goes to track A; track B's `test/gate.test.ts` is extended by task 4.4.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3"] },
    { "id": 3, "tasks": ["2.1", "2.7"] },
    { "id": 4, "tasks": ["2.2", "2.8"] },
    { "id": 5, "tasks": ["2.3", "2.9"] },
    { "id": 6, "tasks": ["2.4", "2.10", "2.11"] },
    { "id": 7, "tasks": ["2.5", "2.12", "2.15", "2.16", "2.21"] },
    { "id": 8, "tasks": ["2.6", "2.13", "2.17"] },
    { "id": 9, "tasks": ["2.14", "2.18"] },
    { "id": 10, "tasks": ["2.19"] },
    { "id": 11, "tasks": ["2.20"] },
    { "id": 12, "tasks": ["2.22"] },
    { "id": 13, "tasks": ["3.1", "3.3", "3.10", "3.11", "3.12", "3.20", "3.21"] },
    { "id": 14, "tasks": ["3.2", "3.13", "3.18", "3.22"] },
    { "id": 15, "tasks": ["3.4", "3.14", "3.23"] },
    { "id": 16, "tasks": ["3.5", "3.15"] },
    { "id": 17, "tasks": ["3.6", "3.16", "3.17"] },
    { "id": 18, "tasks": ["3.7", "3.8", "3.9", "3.19"] },
    { "id": 19, "tasks": ["3.24"] },
    { "id": 20, "tasks": ["4.1", "4.2", "4.3"] },
    { "id": 21, "tasks": ["4.4"] },
    { "id": 22, "tasks": ["5"] },
    { "id": 23, "tasks": ["6.1"] },
    { "id": 24, "tasks": ["6.2"] }
  ]
}
```
