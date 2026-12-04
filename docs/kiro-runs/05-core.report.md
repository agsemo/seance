# Run 05 report: the core

## Changes to the design's contract

Read these first. The relay and pages code now in the workspace already uses all four.

1. **`SessionView.version` is a `string`, not a `number`.** The design says `version: number; // package version`, but the package version is `"1.0.0"` and `/healthz` returns it as a string. The signature is `toPublicView(session: Session, packageVersion: string): SessionView`. `src/relay/api.ts` already passes a string.
2. **`EventKind` has one extra member, `"reviewer_joined"`.** R2.10 requires one Event for every accepted action, and a join is an accepted action. The draft used `"version_shared"` for a join, which would have put a false "version shared" row on the page. `src/relay/schemas.ts` and `web/js/view-model.js` already list the new kind.
3. **`RefusalCode` has one extra member, `"pairing_mismatch"`.** The reducer refuses a code that does not match. The draft returned `"pairing_reused"` for a wrong code, so the relay would have answered "already used" (409) and recorded a reuse row.
4. **The `Action` union is new.** The design only says "a discriminated union with `role`", so the shape is defined in `src/core/types.ts`. It has five members: `add_version`, `redeem_pairing`, `post_run`, `post_approval` and `post_gate_check`. `post_approval.note` is required and is `string | null`. `src/relay/api.ts` and `store.ts` already build these.

Every other name matches the design: `changeHash`, `shortHash`, `reduce(session, action, now)`, `isCovered`, `deriveStatus`, `normalisePairingCode`, `toPublicView`, the record types and `ReduceResult`. `status.ts` also exports `latestVersion`, `unresolvedFailure` (the reducer's helper, task 2.8) and `failingCommandOnLatest` (used by the view).

## Files

- `web/hash.js`, `web/hash.d.ts`
- `src/core/types.ts`, `pairing.ts`, `coverage.ts`, `status.ts`, `reducer.ts`, `view.ts`
- `test/helpers/arbitraries.ts` (task 2.11)
- `test/hash.property.test.ts`, `test/coverage.property.test.ts`, `test/status.property.test.ts`, `test/reducer.property.test.ts`, `test/pairing.property.test.ts`
- `test/view.test.ts`. The design names no test file for the view, but the view had untested parsing and the status sentences. Nobody else owns this file.
- `test/vectors/hash.json`
- this report

I checked every line of the earlier draft and rewrote all of it. The draft had these faults:

- A wrong pairing code was refused as `pairing_reused`.
- A join was recorded as `version_shared`.
- The view counted a content line starting with `+++` or `---` as a file header, not as a line.
- The view matched run rows to run records by timestamp, which picks the wrong record when two runs share a millisecond.
- `version` was typed as a number.
- `hasUnresolvedLatestFailure` was exported but used only inside its own file.
- The generated action sequences averaged 5.7 steps (fast-check's default size bias), too short to reach Void or approvals often.

## Commands and results

- `node --test test/hash.property.test.ts test/coverage.property.test.ts test/status.property.test.ts test/reducer.property.test.ts test/pairing.property.test.ts test/view.test.ts`: 32 tests pass in 1.2 seconds.
- `npx tsc -p tsconfig.check.json` (`npm run typecheck`): exit 0 for the whole workspace, which includes the other agents' files as they stood.
- `npx tsc -p tsconfig.json --outDir <temp dir>`: builds. The emitted `core/view.js` imports `../../web/hash.js`, which is the same path as the source. The temp output was deleted.
- Golden vectors were computed with Python's `hashlib`, not with `web/hash.js`. One of them is a real pinned `git diff` from a temp repo.
- **Mutation check.** I planted 16 bugs in the core, one at a time, and restored the sources byte for byte after each. One mutation did not apply because of a wrong file in the script; its re-run on the right file was caught. Every applied mutation made at least one test fail. The bugs:
  - coverage by 8-character prefix;
  - approval of any version;
  - approval checking only for a pass anywhere on the latest version;
  - gate check accepted for any role;
  - run record accepted for an unknown hash;
  - input mutated in place;
  - pairing code redeemed twice;
  - expiry off by one millisecond;
  - pairing code compared without upper-casing;
  - approved checked before void;
  - first gate check used instead of the last;
  - exit code 2 counted as a pass;
  - CR bytes dropped from the diff;
  - wrong separator byte;
  - a passing run on any version accepted for approval.

## Property tests

- Every test runs 300 cases (`RUNS` in the helper). The five reducer, coverage and status test files use random sessions with 1 to 61 actions, 30 on average. The actions mix:
  - both roles, with the wrong role one time in five;
  - the latest hash, older hashes, unknown hashes, and twins that share the approved hash's 8-character short hash;
  - duplicate versions;
  - passing and failing runs of two commands;
  - gate checks;
  - pairing redemptions in random letter case, with or without the dash, sometimes mistyped;
  - time steps longer than the 30-minute pairing lifetime.
- `runScenario` calls the checks right after each `reduce` call, so every invariant is checked at every step. Property 13 also checks that the input object passed to `reduce` deep-equals a copy taken before the call, whether the action was accepted or refused.
- A guard test requires the generator to reach every refusal code except `limit`, and every kind of accepted action. Property 11 also requires all four statuses to occur. This keeps the generator from passing without exercising the rules.
- Property 8 checks both directions: no approval is accepted over a failure, and an approval that should pass is never refused.

**Counterexample found by the property test (kept as evidence).** `test/view.test.ts` shrank to this case:

> One version with hash `0…0`, a passing run, an approval, then a gate check for a hash that starts with the same 8 characters (`00000000…`, ending differently).

The view printed "Void. … approval covers 00000000, the author is pushing 00000000.", which reads as if nothing changed. **Fix:** the Void sentence now lengthens both short hashes until they differ. They stay 8 characters unless the first 8 are equal. A unit test pins the case ("approval covers aaaaaaaaaaa, the author is pushing aaaaaaaaaaf"). Coverage itself was never affected, because it always compares all 64 characters.

## Choices where the spec was ambiguous

1. **R2.7 (approved).** The design says "no Gate_Check after that Approval reported an uncovered hash". I read this as "the most recent gate check is not uncovered", which makes row 2 the opposite of row 1's gate-check condition. Under the literal reading, a refused push followed by an allowed push of the approved code would leave the status at Waiting forever. The reference model in `test/status.property.test.ts` states this reading.
2. **Unresolved_Failure for approvals.** The reducer refuses an approval when a command failed on any version and its newest run on the latest version is not a pass. That covers every case of the glossary definition ("no passing run on the latest version"). It also refuses the case pass, then fail again, on the latest version. The glossary would allow an approval there, while the status says Fails.
3. **A gate check refused before the first approval.** The truth table says Void as soon as an approval exists if the most recent gate check names uncovered code, even when that check came before the approval. A test documents this. The next allowed check returns the status to Approved.
4. **Empty diffs are hashed.** The steering says an empty diff is an error, but the spec does not. Property 2's "delete one byte" step also needs a one-byte diff to become an empty one. Refusing an empty range belongs to the local side.
5. **`changeHash` refuses a `diffBytes` that is not a `Uint8Array`** with a `TypeError`. Without this check, a string would be hashed silently as zero bytes. A Node `Buffer` is accepted because it is a `Uint8Array`.
6. **The reducer also checks the pairing code**, with a pure constant-time compare. It checks in this order: wrong code (`pairing_mismatch`), already used (`pairing_reused`), older than 30 minutes (`pairing_expired`). The stored code is kept after redemption so a reuse can be recognised.
7. **No size or count limits in the core.** The design gives the 20-version, 200-record and 500-session limits to `store.ts`. `"limit"` stays in `RefusalCode` for the store's use. There is no `core/limits.ts`, because the spec's core file list does not include it.
8. **The view parses hunks for the shared summary.** It counts lines using the `@@ -a,b +c,d @@` counts, so content such as `+++x`, `---` or `+diff --git` inside a hunk counts as a line. The summary describes the latest version. Run rows are matched to run records by order: the n-th run event belongs to the n-th run record, because the reducer appends both together.
9. **The approval note is stored but not put in the timeline `detail`.** This avoids free text from the other side appearing as if it were a system line.

## For other agents and the reviewer

- **Relay (`src/relay/store.ts`, not my file).** `problemFor` sends codes it does not list to 409. `pairing_mismatch` should get the unknown-session 404, as the design requires for a wrong code. Today the relay compares codes with `pairingMatches` before calling `reduce`, so the reducer's mismatch refusal does not reach a client. If the order ever changes, a wrong code would get 409.
- Other agents format their own 8-character short hashes in messages, for example the local gate message. Only the view's Void sentence lengthens them.
- I left no files outside my scope changed. Everything I created in `/tmp` and the temp build directory is deleted. Other `seance-*` entries in `/tmp` belong to other runs.
