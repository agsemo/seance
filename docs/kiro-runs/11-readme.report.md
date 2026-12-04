# Run 11 report: README (task 6.1) and steering update

## Files written

- `README.md` (273 lines): the ten sections in the order asked for, plus "Run your own relay" at the end of the quick start.
- `.kiro/steering/product.md` (124 lines), `tech.md` (129), `structure.md` (116), `share-boundary.md` (27). All under 130 lines.
- This report.

I changed no source, test, config or spec file.

## Commands run and results

- `npm run build`: exit 0 (run twice).
- `PORT=8792 npm start`: relay up, `/healthz` answered `{"ok":true,"version":"0.1.0"}`. I stopped it at the end (pid found with `lsof` on 8792, `kill -TERM`). It had been killed once before by another agent's `pkill`; I restarted it.
- `demo/reset.sh /tmp/seance-readme`, then a full round with the built CLI (`SEANCE_RELAY=http://localhost:8792`): preview, share, install-hook, join, failing run, version 2, fetch, passing run, approve, `check` allowed, edit and commit, `check` refused (exit 1), the `pre-push` hook script run directly (exit 1, same two lines), `status`, and the session view (Void).
- Final pass: the same round again with `demo/reset.sh /tmp/seance-demo`, driven by a scratch script (`/tmp/readme-demo.sh`, outside the repository). After masking session ids, pairing codes and paths, its output was identical to the first run. The README's pasted blocks come from these runs. HEAD was `33d2e0d` for both, so the hashes in the README are the ones the code printed.
- `curl https://seance-relay.onrender.com/healthz`: 200, `{"ok":true,"version":"0.1.0"}`. I opened no session there.
- `kiro-cli agent list`: shows only built-in agents, so Kiro CLI 3.8.2 does not load `.kiro/agents/seance-author.md`. The README says so.
- No shell script was written, so shellcheck had nothing to check. No TypeScript was changed.

## What I found in the code that differs from the spec or steering

1. **Session file** is `.seance/session.json` at the clone's top level (spec wins). Steering said `.git/seance/`. Corrected in `product.md`, `tech.md`, `structure.md`.
2. **Short hash** is 8 characters, not 12.
3. **Output tail** is 4,000 characters, not 8 KiB. **Records** limit is 200 (runs, approvals and gate checks together), not 100.
4. **Tools** are `preview`, `share`, `join`, `fetch`, `run_check`, `approve`, `status`, `check`. Steering named `open_session`, `add_version`, `wait_for_activity` and others that do not exist. `seance end` and `check --kiro-hook` do not exist either.
5. **Reviewer apply** is a branch `seance/<short hash>` with a commit in the reviewer's clone, not a scratch worktree.
6. **Pinned diff command** has more options than steering listed (`--binary`, `--indent-heuristic`, `--submodule=short`, `-O/dev/null`, `-c diff.suppressBlankEmpty=false`), and `--no-indent-heuristic` in steering is wrong.
7. **Stamp colours:** one ink for all four stamps, shapes tell the states apart. Steering said green and amber.
8. **Void rule** in `product.md` now matches `src/core/status.ts`: an approval exists and either the latest version is not covered or the latest gate check named an uncovered hash.
9. File layout (`web/hash.js` not `web/js/hash.js`, `core/` and `local/` file names, page scripts, test files) updated.

In `tech.md` I also rewrapped a few paragraphs I was editing anyway to stay under 130 lines, so its diff is larger than the facts I changed.

## Things the reviewer or another agent must know

- **Status quirk (spec-defined, found while running the demo).** If the author runs `seance check` before approval (refused, because nothing covers the code yet) and the reviewer then approves the latest version, the page and `seance status` show **Void** with the sentence "approval covers d9df648c, the author is pushing 1dc15545", naming the older version. The status returns to Approved when the author runs `seance check` again and it passes. This follows R2.6 and `deriveStatus`, but a first-time user would read it as a bug. The README states it under "How it works" and keeps the demo order so the reader does not hit it. I did not change code.
- **Receipt links on the deployed relay.** `render.yaml` sets no `SEANCE_PUBLIC_URL`. Without it the relay builds links as `http://localhost:<port>`, and `seance join` takes the relay address from the link. The README quick start uses the deployed relay by default, so someone must set `SEANCE_PUBLIC_URL=https://seance-relay.onrender.com` (and `SEANCE_TRUST_PROXY=1`) in the Render environment, or in `render.yaml`. I could not check the live setting without opening a session there. The README's "Run your own relay" paragraph tells operators to set both.
- **`git push` itself was not run.** A workspace deny rule blocks shell commands matching `git push*`, and I did not work around it. The README shows `seance check` output and says `git push` runs the same check from the `pre-push` hook, prints those two lines and does not push. I confirmed this by running the installed hook file directly (exit 1, same two lines). The README does not quote git's own trailing "failed to push" line. `test/push-gate-hook.test.ts` and the e2e test cover the Kiro side.
- **`data/recorded-session.json` does not exist yet.** The README's Limits section says the recorded session on the live page was made by one developer with two clones and two different agents on one machine, as the task asked. That is only true once a real recording is committed. Until then the landing page shows its labelled sample.
- **Agent file.** `.kiro/agents/seance-author.md` is not loaded by Kiro CLI 3.8.2. The README says that the share-boundary steering file (`inclusion: always`) still applies. A `.json` copy of the agent would need an owner. The agent text also still says "Never run `seance end`", a command that does not exist. I removed the same words from `share-boundary.md` and did not touch the agent file.
- **Defaults.** `.kiro/settings/mcp.json` and `demo/reviewer.mcp.json` set no `SEANCE_RELAY`, so both sides use the deployed relay. The README shows how to add it for a local relay.
- **Placeholder.** `Demo video: VIDEO_URL` is the literal placeholder, to be filled in later.
- **`package.json`** has no `seance-mcp` bin and its version is `0.1.0` (noted in the run 10 report). The README does not mention either.
- **Leftovers in `/tmp`.** A permission rule denies `rm -rf` on `/tmp/...`, so `/tmp/seance-readme`, `/tmp/seance-demo`, `/tmp/readme-demo.sh`, `/tmp/readme-demo.out`, `/tmp/readme-demo2.out` and `/tmp/readme-relay.log` remain. The clones hold session files with tokens for a relay that is stopped and keeps no state.
