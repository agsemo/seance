# Run 06 report: relay track (tasks 3.1 to 3.5, 3.7 to 3.9)

## Files written

- `src/relay/config.ts`: `PORT`, `SEANCE_PUBLIC_URL`, `SEANCE_SESSION_TTL_HOURS`, `SEANCE_TRUST_PROXY`; `RECORDED_SESSION_ID = "recorded"`. This is the only relay module that reads `process.env`.
- `src/relay/ids.ts`: session ids (16 bytes), tokens (32 bytes), pairing codes (alphabet `23456789ABCDEFGHJKMNPQRSTUVWXYZ`), `formatPairingCode`, and a constant-time `secretsEqual`. It compares SHA-256 digests, so inputs of different lengths are also compared in constant time.
- `src/relay/rate-limit.ts`: a sliding window per address, 10 failures in 60 s, with an injected clock.
- `src/relay/store.ts`: the only holder of sessions. Every write goes through `reduce`. It enforces the limits (500 sessions, 20 versions, 200 records), handles expiry (on read and in the sweep), refuses writes to the recorded session with 403, and adds refusal rows.
- `src/relay/schemas.ts`: zod request schemas and the recorded-session schema.
- `src/relay/recorded.ts` (new module, see departures): loads and checks `data/recorded-session.json`.
- `src/relay/api.ts`: the seven design routes plus `GET /api/recorded`.
- `src/relay/static.ts`: serves `web/` and `data/` with fixed content types and no listing. Path segments must match `^[A-Za-z0-9_][A-Za-z0-9._-]*$`.
- `src/relay/server.ts`: routing, security headers, the 256 KiB body cap, a UTF-8 and JSON body check, and one-line JSON logs.
- `src/relay/main.ts`: extends the skeleton. It loads the recording when the file is present, runs the minute sweep and handles SIGTERM.
- `test/helpers/relay-server.ts`: starts a relay on a random port with a fake clock, plus request helpers.
- `test/http.test.ts` (25 tests), `test/parity.test.ts` (2 tests), `test/recorded-session.test.ts` (6 tests).
- `test/fixtures/recorded-session.json`: produced by a real round through this relay (open, join, failing run, version 2, passing run, approval, gate check refused after an edit; status `void`). I did not write it by hand. `data/` was not created.

## Commands and results

- `node --test test/http.test.ts test/parity.test.ts test/recorded-session.test.ts`: 32 tests, 31 pass, 0 fail, 1 skipped. The skip message is "data/recorded-session.json is not in the repository yet; it is added from a real session. The relay starts without it."
- `npx tsc -p tsconfig.check.json`: no errors in `src/relay/` or in my tests. The one remaining error is in `test/pairing.property.test.ts`, which belongs to the core track. `npx tsc --noEmit` checks nothing, because `tsconfig.json` sets `noCheck`, so I used the check config.
- `npm run build`, then `PORT=0 node dist/relay/main.js` with no data file. It returned 200 for `/healthz`, `/`, `/s/abc` and `/hash.js` (`text/javascript`), and 404 JSON for `/api/recorded`, `/recorded-session.json` and an unknown session. SIGTERM stopped it.
- `npm test`: 127 tests, 125 pass, 1 skipped, 1 fail. The failure is in `test/view.test.ts`, which belongs to the core track and is still being written.
- There are no shell scripts in this track, so shellcheck had nothing to check.

## Departures and choices

1. **`GET /api/recorded`**, as asked. It returns the recorded view, or 404 `{ "what": "No recorded session is loaded on this relay.", "next": "Add data/recorded-session.json and restart the relay to show one." }`.
2. **Recording format.** `data/recorded-session.json` is a `SessionView` exactly as `GET /api/sessions/:id` returned it. To make one, run a real session and save that response. Strict schemas reject any extra field, such as a token. Every version hash must recompute. Token-shaped strings (43 base64url characters) and pairing-shaped strings (`XXXX-XXXX` in the code alphabet) are refused. The relay serves the file with `id` replaced by `"recorded"`. Its status is the one recorded, not derived again, because a view cannot be turned back into a session. The pages compute the "Recorded on" date from the data, so the file has no date field. If the file is present but invalid, the relay refuses to start and says what to fix.
3. **New module `src/relay/recorded.ts`.** The design lists no module for this. Both `main.ts` and the tests need the loader, and the one-job rule kept it out of `main.ts`.
4. **`SEANCE_TRUST_PROXY=1`** (default off) takes the rate-limit address from the last `X-Forwarded-For` entry. Without it, every client behind Render's proxy shares one address, so 10 wrong codes from anyone would block all redemptions for a minute. Whoever owns `render.yaml` should decide whether to set it.
5. **Limit texts** name the number, for example "Too many live sessions (limit 500).", "This session already holds 20 versions, the limit." and "... 200 records, the limit." The design's text "Too many live sessions." gained the number because R5.20 asks for the limit to be named. "Records" means run records, approvals and gate checks together.
6. **Refusal rows** are added for wrong-role tokens, a reused or expired pairing code, and every refused approval (not latest, unresolved failure, no passing run). Refusal rows do not extend a session's life. They stop at 500 timeline rows. A wrong code or a stranger's token leaves no row.
7. **Order of checks on writes:** recorded (403), unknown or expired session (404), unknown token (404), body shape (400/413), wrong role (404 plus a row, through the reducer), hash mismatch (409), then reducer and limits. On join: rate limit (429), body, recorded (403), then the code compared in constant time before the reducer. A wrong code gives 404 and counts as a failure, and so do 409 and 410.
8. **Extra checks** the design implies: a body that is not UTF-8, or JSON with a lone surrogate, gives 400. Unknown body fields give 400. Wrong methods give 405 with `Allow`. Command text is capped at 1000 characters, notes at 2000, agent names at 100.
9. **Logs** record only the route pattern, never the path with an id. A log line holds method, route, status and ms.
10. **Static caching:** pages and assets are sent with `Cache-Control: no-cache`. Session routes (`/api/*`, `/s/:id`, `/recorded-session.json`) are sent with `no-store` and `noindex`.

## For other agents and the reviewer

- **Core contract drift, now followed:** `toPublicView(session, packageVersion: string)` and the view's `version` are strings, and `EventKind` includes `reviewer_joined`. The core's wrong-role text differs from the design, but the relay never shows it, because wrong-role answers are the unknown-session 404.
- `schemas.ts` lists the event kinds with a type-level check, so if the core adds a kind, the typecheck fails until the list is updated.
- **Local track:** a 404 `{ "what": "No such session." }` means unknown, expired or wrong token. `check` should treat it as blocked. `receiptUrl` uses `SEANCE_PUBLIC_URL`, or `http://localhost:<port>` when it is not set.
- **Pages track:** `/hash.js`, `/js/*`, `/css/*` and any top-level file with a known extension are served from `web/`. A path segment that starts with a dot is never served.
- **Hook problem:** during this run, `.kiro/hooks/push-gate.sh` (owned by the Kiro kit track) had a bash syntax error for a while ("unexpected EOF while looking for matching `` ` ``"). The PreToolUse hook then blocked every shell call. I did not touch it, and it later started working again.
- The generator script for the fixture and the smoke-test logs are in `/tmp/seance-relay-gen/`, outside the repository.
