# Run 14: the Fails sentence quotes at most 60 characters of the command

## Files written

- `.kiro/specs/push-gate/design.md`: below the `SessionView` block, one paragraph defines the Fails
  sentence: `Fails. The command '<command>' failed on version <n> (<short hash>).`, quoting at most the
  first 60 characters (Unicode code points) followed by `…` when longer, in full with no `…` at 60 or
  fewer. The run's timeline row keeps the full command.
- `src/core/view.ts`: `SENTENCE_COMMAND_LIMIT = 60` and a private `quotedCommand()` that splits the
  command with `Array.from` (code points), so a surrogate pair is never cut. The Fails sentence uses it.
  The timeline row is unchanged and still carries the full `command`.
- `test/view.test.ts`: three new tests. A 60-character command is quoted in full. A 61-character command
  is cut to 60 and gets `…`, and its `run_failed` row still holds the full command. A command whose
  60th and 61st code units are one emoji keeps the whole emoji, gets `…`, and the sentence has no lone
  surrogate.
- This report.

## Commands

- `node --test test/view.test.ts`: 9 tests, 9 pass.
- `npm run build`: exit 0.
- `npm run check` (typecheck and the full test suite): exit 0; 212 tests, 211 pass, 1 skipped. The skip
  is the existing recorded-session test, which skips while `data/recorded-session.json` is not in the
  repository.

## Departures and choices

- The design had no section listing the status sentences (only `statusSentence: string`), so the
  definition went directly under the `SessionView` interface.
- "Characters" means Unicode code points. A grapheme cluster made of several code points (for example
  an emoji with a skin-tone modifier) can still be cut between its code points, but never inside a
  surrogate pair. This is the simplest reading of the task.
- The cut command can still contain newlines from the first 60 characters. The task did not ask to
  change that, so the sentence keeps them as sent.

## For other agents and the reviewer

- No other test or README line quoted a Fails sentence built from a long command. The existing
  property test's regex `'.+'` still matches cut commands.
- `git diff` also shows changes to `.kiro/specs/push-gate/tasks.md`. Those were made by another agent,
  not by this run.
