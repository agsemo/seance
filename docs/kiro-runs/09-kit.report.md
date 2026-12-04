# Run 09 report: the Kiro kit

## Result

One of the seven files is missing: `.kiro/settings/mcp.json` could not be written (see "Needs a human"). Everything else is written and tested. The real command line (`dist/cli.js`) did not exist during this run, so the hook was tested against a stub gate. It was also exercised live: the hook ran on this agent's own shell calls and blocked them with the "run `npm run build`" message while `dist/cli.js` was missing.

## Files written

| File | Task |
|---|---|
| `.kiro/hooks/push-gate.json` | 4.1 |
| `.kiro/hooks/push-gate.sh` (executable) | 4.1 |
| `.kiro/agents/seance-author.md` | 4.2 |
| `demo/reviewer.mcp.json` | 4.3 |
| `demo/reset.sh` (executable) | 4.3 |
| `test/push-gate-hook.test.ts` | 4.4 |
| `docs/kiro-runs/09-kit.report.md` | this report |

Not written: `.kiro/settings/mcp.json` (task 4.2).

## Needs a human

`.kiro/settings/mcp.json` is denied by a permission rule on `fs_write` ("kiro-scope"). I did not route around it with a shell redirect. Create it with this content, which is identical to `demo/reviewer.mcp.json`:

```json
{
  "mcpServers": {
    "seance-mcp": {
      "command": "node",
      "args": ["dist/mcp.js"],
      "env": {
        "SEANCE_RELAY": "http://localhost:8787"
      }
    }
  }
}
```

The relay address is the local relay, so the README's five-minute path works without setting anything. To use a deployed relay, change that one line. No `autoApprove` is set, so `share` always asks the author.

## Commands run and results

| Command | Result |
|---|---|
| `shellcheck --severity=warning .kiro/hooks/push-gate.sh demo/reset.sh` | clean |
| `node --test test/push-gate-hook.test.ts` | 43 tests, 43 pass |
| `npx tsc --noEmit -p tsconfig.check.json` | no error in my test file. One error in `test/reducer.property.test.ts` (another agent's file) |
| `demo/reset.sh` with an existing directory without the marker, with no argument, and with a symlink to such a directory | each refused with exit 1, nothing touched |
| `demo/reset.sh /tmp/seance-demo-test` (real run, HEAD `5e6792a`) | built `author/` and `reviewer/`, each with `npm ci` and `npm run build`, `main` at HEAD, its own bare origin, no `.seance/`. Took about 4 s |
| `demo/reset.sh /tmp/seance-demo-test` again, after adding a stray file to `author/` | replaced both clones, stray file gone |

Left behind in `/tmp`: `seance-demo-test`, `seance-foreign`, `seance-link`. A permission rule denied my cleanup command (`rm -rf /…`), so I did not retry it.

## How the hook decides

`push-gate.sh` reads the event with Node. It lets the call through unless `tool_name` is a shell tool (`execute_bash`, `shell`, `bash`, `execute_shell`) and the command contains `git` followed by git's global options and then `push`. The command is split into words on `;`, `&`, `|`, parentheses, braces, backticks, `$(` and newlines, so `cd x && git push`, `(git push)`, `git -C dir push`, `/usr/bin/git push` and `sudo git push` match, while `git pushd`, `mygit push`, `git-push` and `git -C push status` do not. Matching is on words, not on a shell parse, so a quoted `git push` inside `echo` or a commit message also counts. That only runs the gate, which passes when no session file exists.

Unreadable input (bad JSON, empty, not an object, a shell call without a text command) is denied with exit 2 and a message. A missing `node` is denied. A missing `dist/cli.js` is denied with "Run npm run build". A gate that exits non-zero is denied with exit 2 and the gate's own output (stdout and stderr together). If the gate prints nothing, the script writes its own line with the next step.

Gate stub: `SEANCE_GATE_CMD` is the path of an executable, called as `"$SEANCE_GATE_CMD" check`. It is documented at the top of the script. With it unset the script runs `node dist/cli.js check` from the repository root (two directories above the script).

## Departures from the design and why

1. **Test file name.** The design puts hook cases in `test/gate.test.ts`, which belongs to the local track and did not exist. I wrote `test/push-gate-hook.test.ts` instead so the two agents do not collide. If the reviewer wants one file, move the `describe` blocks.
2. **Exit code 2 for every gate failure.** Per the design (decision 13) the script treats any non-zero `check` exit as a block. The gate's own exit 1 (blocked) and 2 (unreachable) both become hook exit 2.
3. **Hook command is `bash .kiro/hooks/push-gate.sh`**, relative to the workspace, so no executable bit is needed after a clone. The script is also `chmod +x`.
4. **Matcher is `execute_bash`.** Confirmed live: Kiro fired the hook on this agent's `execute_bash` calls. The script also accepts `shell`, `bash` and `execute_shell` as tool names, in case a later Kiro renames the tool. The JSON matcher would need the same change.
5. **Author agent is a `.md` file, as the spec says.** Kiro CLI 3.8.2 does not load it: `kiro-cli agent list` ignores it and `kiro-cli agent validate` treats it as JSON. The frontmatter (`name`, `description`, `tools`, `includeMcpJson`, `resources` with `file://.kiro/steering/share-boundary.md`) is the markdown agent format. If the demo runs in the CLI, someone needs a `.kiro/agents/seance-author.json` with the same prompt and the same resource. I did not write one because it is not in my file list.
6. **`reset.sh` gives each clone its own bare origin** (`author-origin.git`, `reviewer-origin.git`) with `main` at HEAD. A plain clone would point both at this repository, which is a shared remote. With no remote at all, an allowed `git push` would fail after the gate passed. The design's default base is `git merge-base HEAD main`, so `main` exists in both clones. The script marks a directory it created with `.seance-demo` and only replaces `author/`, `reviewer/` and the two origins inside such a directory.
7. **`reset.sh` uses `git --git-dir=` on the bare repositories.** `git -C` fails on machines with `safe.bareRepository=explicit`, which this machine has.

## Things other agents must know

- The Local track's `seance check` must print its message on stdout or stderr (the hook captures both) and exit non-zero when blocked or unreachable. The hook does not parse the message.
- `dist/mcp.js` and `dist/cli.js` must exist in each clone after `npm run build`. Both MCP configs use the relative path `dist/mcp.js`, so each agent must be started with the clone as its working directory (R4.9).
- The hook now guards this very repository while the other agents work. Any shell command whose text contains `git push`, including one inside a heredoc or an `echo`, is blocked until `dist/cli.js` is built and the gate passes. Agents that need to write such text should use their file-write tool.
- macOS ships bash 3.2. The script avoids a heredoc inside `$( )` for that reason.
- README task: say that `share` must not be auto-approved, and that `demo/reset.sh` needs network access for `npm ci`.
