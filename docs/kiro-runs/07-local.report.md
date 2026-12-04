# Run 07 report: local track (tasks 3.10 to 3.19)

## Result

The local side is complete: git layer, session file, relay client, command runner, the nine actions, the `seance` CLI and the `seance-mcp` stdio server. It runs against the real relay from track A. My 41 tests pass, and the full `npm test` gives 168 passed, 1 skipped (another track's) and 0 failed. `tsc -p tsconfig.check.json` reports no errors for the whole project. `npm run build` emits `dist/cli.js` and `dist/mcp.js`, and both run.

## Files written

- `src/local/git.ts`: every git call. It uses the isolated environment and the pinned diff command, and covers numstat, dirty check, merge base, rev-parse, cat-file, check-ignore, checkout, apply, commit and the hooks path.
- `src/local/session-file.ts`: reads, validates and writes `.seance/session.json`. Mode 0600, atomic rename.
- `src/local/relay-client.ts`: `fetch` with timeouts (5 s for `check`, 15 s otherwise), the R3.2 address order, and response shape checks without zod, because `src/local/` takes no npm imports.
- `src/local/run-check.ts`: runs `/bin/sh -c <command>` in its own process group, with the 120 s limit and the 4000-character tail.
- `src/local/actions.ts`: `preview`, `share`, `join`, `fetchLatest`, `run`, `approve`, `status`, `check`, `installHook`.
- `src/local/describe.ts`: the plain-text lines for each result, shared by the CLI and MCP.
- `src/local/refusal.ts`: the two-part `LocalRefusal` error.
- `src/cli.ts`, `src/mcp.ts`.
- Tests: `test/git-pin.test.ts`, `test/gate.test.ts`, `test/review.test.ts`, `test/mcp.test.ts`, `test/helpers/git-repo.ts`.

## Commands run

- `node --test test/git-pin.test.ts test/gate.test.ts test/review.test.ts test/mcp.test.ts`: 41 pass, 0 fail, about 6.5 s.
- `npm test`: 169 tests, 168 pass, 1 skipped, 0 fail.
- `npx tsc -p tsconfig.check.json`: no errors.
- `npm run build`: success. Then I smoke-tested the built files: `node dist/cli.js check` in a repo with no session exits 0, `dist/mcp.js` answers `initialize` and `tools/list`, and `install-hook` writes a hook that passes `shellcheck --severity=warning`.

## Departures from the design, and why

1. **The pinned diff command has extra pins.** These options were added: `--no-relative --indent-heuristic --inter-hunk-context=0 --ignore-submodules=none --submodule=short -O/dev/null` and `-c diff.suppressBlankEmpty=false`. `GIT_CONFIG_GLOBAL=/dev/null` does not hide repository-local config. I measured that `diff.orderFile`, `diff.suppressBlankEmpty` and `diff.relative` (from a subdirectory) change the design command's bytes when they are set in `.git/config`. Every added option is git's default, and a test shows the output is byte-identical to the design's command in a clean repo. `GIT_CONFIG_PARAMETERS`, `GIT_CONFIG_COUNT/KEY/VALUE`, `GIT_CONFIG`, `GIT_EXTERNAL_DIFF` and `GIT_DIFF_OPTS` are removed from git's environment. Numstat and status use `-z` so that paths parse safely.
2. **`join` takes the receipt link as well as the pairing code.** The command is `seance join <receipt link> <pairing code>`, and the MCP fields are `link` and `pairingCode`. `POST /api/sessions/:id/join` needs the id, and the code alone does not identify a session. The relay address comes from the link. A bare session id is also accepted, and the relay is then resolved by R3.2.
3. **The reviewer's clone commits the applied version.** `join` and `fetch` run `git apply --index`, then commit on `seance/<short>` with the fixed identity `seance <seance@localhost>`. Without that commit, the next `fetch` would face a dirty tree. The commit also makes "tree equals the author's" exact: `HEAD^{tree}` matches the author's.
4. **The pairing code is not spent on a local failure.** `join` checks for a dirty tree before it redeems the code. If the base is missing or the hash does not match after redeeming, `join` still writes the session file without `appliedHash`. Fetching the base and running `seance fetch` then recovers the session.
5. **Result shapes are a superset of the design's `ActionResult`.** `preview` adds `files`. `shared_opened` adds `shortHash` (R4.7). `joined` and `fetched` add `requirement`, and `fetched` adds `branch`. `ran` adds `timedOut` and `status`. `approved` adds `status`. `status` has typed `versions` and `runs` plus `statusSentence`.
6. **The MCP server uses the SDK's low-level `Server`.** `McpServer` validates input before the handler runs and returns its own text, which cannot say what to do next (R4.4). With `Server`, zod failures return, for example, "The field hash is missing or invalid: expected the 64-character change hash that preview returned." plus the next step. `Server` is marked deprecated "except for advanced use cases" in SDK 1.32.2. The MCP `share` tool takes an optional `relay`, and `approve` takes no note (Decision 6).
7. **The MCP `preview` result does not include the diff text.** The steering says no tool returns a diff. The result gives the base, each file with its counts, and the full hash. It tells the agent to show the preview and wait for an explicit yes, and says that `seance preview` in a terminal prints the full diff.
8. **`install-hook` refuses any existing `pre-push` without `--force`, including one it wrote itself (R3.36).** The hook runs `exec '<node>' '<absolute path to cli>' check`, because `seance` is not necessarily on PATH.
9. **Default relay address.** `https://seance-relay.onrender.com`, taken from the service name in `render.yaml`. Change the constant in `relay-client.ts` if the deployed name differs.
10. **Timed-out runs are recorded with exit code 124,** the same as `timeout(1)`. The tail ends with "[seance] Stopped after 120 seconds; recorded as a fail."

## What other agents and the reviewer need to know

- **Output streams and exit codes.** On success, `check` writes to stdout and exits 0. It writes `check_blocked` and the other refusals to **stderr** with exit 1, and `check_unreachable` to stderr with exit 2. When the relay does not know the session, `check` exits 1 with "Push blocked. <relay's what>". The blocked text is exactly two lines:
  `Push blocked. Approval covers <short>; you are pushing <short>.` (or `Push blocked. No approval covers <short>.`)
  `Next: run seance preview, share the new version, and ask the reviewer to run it again and approve it.`
  The kit's hook (task 4.1) should forward stderr.
- **Inactive gate.** `check` treats a clone whose session file has the reviewer role as inactive (exit 0). Only an author session file turns the gate on.
- **Session file location.** The session file sits at the clone's top level (`git rev-parse --show-toplevel`). The MCP server can therefore start in a subdirectory.
- **MCP client timeouts.** `run_check` can take up to 120 s. The SDK client's default request timeout is 60 s, so the e2e test (task 5) and real clients need a longer timeout for slow commands.
- **The `share` result contains the pairing code (R3.10).** The e2e check "no tool result contains the pairing code" has to exclude `share`.
- **Shared test helper.** My relay-backed tests start the relay in-process with track A's `test/helpers/relay-server.ts` (`startRelay`). Child processes are started with async `spawn`: `spawnSync` blocks the in-process relay.
- **New test files.** `test/review.test.ts` and `test/mcp.test.ts` are not named in the design. They cover `join`/`fetch`/`run`/`approve`/`status` and the stdio server, which no other named file covers.
- **Leftover scratch directories.** The smoke-test directories from `mktemp -d` were left in the system temp directory. They hold no project files. Test scratch directories are removed by the tests.
