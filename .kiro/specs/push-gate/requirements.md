# Requirements Document

## Introduction

Séance (repository and command name `seance`, MIT licence) is a push gate for pairs of developers who each work with a coding agent. Before the author pushes, the reviewer's agent runs the author's change in its own clone, reports the exact input that breaks it, and approves one exact version of the change. If one byte of the change differs from the approved version, the approval no longer covers the code and Kiro refuses to push.

The feature has five parts: a change hash shared by Node and the browser (R1), a pure session model where coverage and status are computed, never stored (R2), local actions used by both a command line and a stdio MCP server (R3, R4), an in-memory relay (R5), the receipt and landing pages (R6), a Kiro kit that blocks `git push` (R7), and stated limits (R8).

This document supersedes the steering files in `.kiro/steering/` wherever they disagree (for example: there is no `hub/` directory, no `shared/change-id.js`, no per-file change ID and no Streamable HTTP MCP endpoint in this feature).

Constraints that apply to every requirement:

- TypeScript in strict mode, ES modules, Node 24, one npm package.
- Runtime dependencies: `@modelcontextprotocol/sdk` and `zod` only. Dev dependencies: `typescript`, `fast-check`, `@types/node` only.
- Tests use `node:test`, run either through Node's built-in TypeScript type stripping or on compiled output, whichever needs no extra dependency.
- `src/core/` is pure: the session reducer `(session, action) -> { session, event } | { refusal }`, the coverage predicate, the derived status and pairing-code normalisation. No I/O and no clock in `src/core/`; time is an argument.
- Scripts: `npm run build`, `npm test`, `npm start` (relay, on `PORT`), `npm run check` (typecheck plus tests).

## Glossary

- **Seance**: the whole system described here: Hash_Module, Core, Local_Actions, CLI, MCP_Server, Relay, pages and Kiro kit.
- **Author**: the developer whose change is reviewed and who pushes it.
- **Reviewer**: the developer whose agent runs and approves the Author's change in a separate clone.
- **Base**: the commit the change starts from, written as its 40-character lower-case hexadecimal commit id.
- **Diff**: the exact bytes printed by the Pinned_Diff_Command for the committed range `<Base>..HEAD`.
- **Pinned_Diff_Command**: the single git invocation that produces the Diff, with every output-affecting option fixed on the command line (see R1).
- **Change_Hash**: the value of `changeHash(base, diffBytes)`: the lower-case hexadecimal SHA-256 of the Base, one `\n` byte, then the Diff bytes.
- **Short_Hash**: the first 8 hexadecimal characters of a Change_Hash. Used for display only.
- **Hash_Module**: the file `web/hash.js`, a dependency-free ES module on Web Crypto that exports `changeHash`.
- **Session**: one review between one Author and one Reviewer, holding Versions, Run_Records, Approvals, Gate_Checks and Events.
- **Version**: one shared change in a Session: number (1, 2, 3, ...), Base, Diff, Change_Hash and time.
- **Latest_Version**: the Version with the highest number in a Session.
- **Run_Record**: the result of one command run by the Reviewer on one Change_Hash: command, exit code, duration, output tail, Change_Hash and time. Exit code 0 is a pass; any other result is a fail.
- **Approval**: the Reviewer's record that names exactly one Change_Hash, with an optional note and a time.
- **Gate_Check**: the record of one `check` by the Author: the Change_Hash being pushed, whether it was covered, and the time.
- **Event**: an entry in a Session's timeline, including Refusal events.
- **Refusal**: the Core's or Relay's rejection of an action, with a reason and a next step.
- **Covered**: a Change_Hash is Covered in a Session when `isCovered(session, hash)` is true.
- **Derived_Status**: one of `waiting`, `fails`, `approved`, `void`, computed from the Session on every read (see R2).
- **Unresolved_Failure**: a command that has a failing Run_Record on any Version and no passing Run_Record on the Latest_Version.
- **Core**: the pure modules in `src/core/`: Session_Reducer, `isCovered`, Derived_Status and pairing-code normalisation.
- **Session_Reducer**: the Core function `(session, action) -> { session, event } | { refusal }`.
- **Pairing_Code**: an 8-character single-use code, shown as `XXXX-XXXX`, that lets the Reviewer join one Session.
- **Author_Token**: the bearer token returned to the Author when a Session is created.
- **Reviewer_Token**: the bearer token returned to the Reviewer when a Pairing_Code is redeemed.
- **Session_File**: `.seance/session.json` in a clone: relay address, session id, role token, Base and, for the Reviewer, the applied Change_Hash.
- **Applied_Hash**: the Change_Hash of the Version the Reviewer's clone currently has applied, as recorded in the Reviewer's Session_File.
- **Local_Actions**: the single implementation of `preview`, `share`, `join`, `fetch`, `run`, `approve`, `status`, `check` and `install-hook`, used by both the CLI and the MCP_Server.
- **CLI**: the `seance` command line program (`src/cli.ts`).
- **MCP_Server**: the `seance-mcp` stdio MCP server (`src/mcp.ts`, started with `node dist/mcp.js`).
- **Relay**: the single Node `node:http` process that stores Sessions in memory and serves the API and pages.
- **Relay_Address**: the base URL of the Relay used by the Local_Actions.
- **Default_Relay_Address**: the production Relay_Address, defined in one constant.
- **Recorded_Session**: the read-only Session loaded at boot from `data/recorded-session.json` and served at a fixed id.
- **Receipt_Page**: the page at `/s/<id>` that shows one Session.
- **Landing_Page**: the page at `/`.
- **Edit_Box**: the textarea on the Landing_Page preloaded with the Recorded_Session's approved Diff.
- **Push_Gate_Hook**: the Kiro PreToolUse hook defined in `.kiro/hooks/push-gate.json` and its script `.kiro/hooks/push-gate.sh`.
- **Pre_Push_Hook**: the git `pre-push` hook written by `install-hook`.
- **Test_Suite**: the tests run by `npm test`.
- **README**: the file `README.md` at the repository root.

## Requirements

### Requirement 1: Change hash (R1)

**User Story:** As an Author or Reviewer, I want one hash that identifies one exact change on any machine and in the browser, so that an approval names exactly the bytes that were reviewed.

#### Acceptance Criteria

1. THE Hash_Module SHALL compute `changeHash(base, diffBytes)` as the lower-case hexadecimal SHA-256 of the 40-character Base, followed by one `\n` byte, followed by the Diff bytes exactly as given.
2. IF `changeHash` receives a Base that is not 40 lower-case hexadecimal characters, THEN THE Hash_Module SHALL throw an error that names the expected format.
3. THE Seance SHALL derive the Short_Hash as the first 8 hexadecimal characters of the Change_Hash.
4. WHEN Seance compares two Change_Hash values, THE Seance SHALL compare the full 64-character values.
5. THE Hash_Module SHALL be a dependency-free ES module at `web/hash.js` that uses only Web Crypto (`globalThis.crypto.subtle`) and web-standard globals.
6. THE Seance SHALL contain exactly one implementation of `changeHash`, in `web/hash.js`, imported by the Node code and by the browser pages.
7. THE Local_Actions SHALL produce the Diff with the Pinned_Diff_Command for the committed range `<Base>..HEAD`, with these options fixed on the command line: no colour, no external diff, no textconv, no rename detection, full index, binary patches, three lines of context, fixed source and destination prefixes, and git's default diff algorithm forced explicitly.
8. THE Local_Actions SHALL include only tracked, committed files in the Diff.
9. THE Local_Actions SHALL pass the standard output bytes of the Pinned_Diff_Command to `changeHash` unchanged, with no line-ending conversion and no text decoding and re-encoding.
10. FOR ALL Bases and Diffs, changing, inserting or deleting any single byte of the Diff SHALL change the Change_Hash (property-based test with fast-check).
11. FOR ALL pairs of distinct Bases and any Diff, the Change_Hash values SHALL differ (property-based test with fast-check).
12. FOR ALL Bases and Diffs, two calls of `changeHash` with equal inputs SHALL return equal Change_Hash values (property-based test with fast-check).
13. FOR ALL Bases and Diffs, the Change_Hash SHALL depend only on the Base and the Diff bytes, giving the same value regardless of call order, time, preceding calls or the runtime (Node or browser module copy) (property-based test with fast-check).

### Requirement 2: Coverage is computed (R2)

**User Story:** As an Author, I want coverage and status to be computed from records, so that an approval can never be stretched to code it did not see.

#### Acceptance Criteria

1. THE Core SHALL represent a Session as its Versions (number, Base, Diff, Change_Hash, time), Run_Records, Approvals, Gate_Checks and Events.
2. THE Core SHALL store in each Approval exactly one Change_Hash.
3. THE Core SHALL compute `isCovered(session, hash)` as true if and only if the Session contains an Approval whose Change_Hash equals `hash` exactly.
4. THE Core SHALL store no field that marks an Approval as invalid and no stored "approved" state on a Session or Version.
5. THE Core SHALL compute the Derived_Status from the Session on every read and SHALL store no status value.
6. WHEN at least one Approval exists and either the Latest_Version's Change_Hash is not Covered or the most recent Gate_Check recorded after the newest Approval reported a Change_Hash that is not Covered, THE Core SHALL derive the status `void`. "After" is the order in which the Session recorded the Gate_Check and the Approval, not a comparison of their times; a Gate_Check recorded before the newest Approval does not count.
7. WHEN the status is not `void` and the Latest_Version's Change_Hash is Covered and no Gate_Check recorded after that Approval reported a Change_Hash that is not Covered, THE Core SHALL derive the status `approved`.
8. WHEN the status is neither `void` nor `approved` and the Latest_Version has a failing Run_Record for a command with no later passing Run_Record of the same command on the Latest_Version, THE Core SHALL derive the status `fails`.
9. WHEN the status is neither `void`, `approved` nor `fails`, THE Core SHALL derive the status `waiting`, which includes a Latest_Version with no Run_Records and a Latest_Version whose Run_Records all pass but that has no Approval.
10. WHEN the Session_Reducer receives a valid action, THE Session_Reducer SHALL return the new Session and one Event.
11. IF the Session_Reducer receives an invalid action, THEN THE Session_Reducer SHALL return a Refusal and leave the input Session unchanged.
12. IF an Approval names a Change_Hash that is not the Latest_Version's Change_Hash, THEN THE Session_Reducer SHALL return a Refusal.
13. IF an Approval is submitted while an Unresolved_Failure exists, THEN THE Session_Reducer SHALL return a Refusal that names the failing command.
14. IF an Approval is submitted while the Latest_Version has no passing Run_Record, THEN THE Session_Reducer SHALL return a Refusal.
15. IF a Run_Record names a Change_Hash that matches no Version in the Session, THEN THE Session_Reducer SHALL return a Refusal.
16. IF an action is presented with the Reviewer_Token for an Author action (add a Version, post a Gate_Check) or with the Author_Token for a Reviewer action (post a Run_Record, post an Approval), THEN THE Session_Reducer SHALL return a Refusal.
17. IF a Pairing_Code that has already been redeemed is presented again, THEN THE Session_Reducer SHALL return a Refusal.
18. THE Core SHALL normalise a Pairing_Code before comparison by removing the dash and converting letters to upper case.
19. FOR ALL random sequences of valid and invalid actions, an Approval SHALL cover no Change_Hash other than its own (property-based test with fast-check).
20. FOR ALL random sequences of valid and invalid actions, after a new Version whose Change_Hash differs from every approved Change_Hash, `isCovered` SHALL be false for that Change_Hash until an Approval for that Change_Hash is accepted (property-based test with fast-check).
21. FOR ALL random sequences of valid and invalid actions, the Session_Reducer SHALL accept no Approval for a Change_Hash other than the Latest_Version's (property-based test with fast-check).
22. FOR ALL random sequences of valid and invalid actions, the Session_Reducer SHALL accept no Approval while an Unresolved_Failure exists or while the Latest_Version has no passing Run_Record (property-based test with fast-check).
23. FOR ALL random sequences of valid and invalid actions, the Session_Reducer SHALL accept the Reviewer_Token for no Author action and the Author_Token for no Reviewer action (property-based test with fast-check).
24. FOR ALL random sequences of valid and invalid actions, a redeemed Pairing_Code SHALL never redeem again, in any letter case and with or without the dash (property-based test with fast-check).

### Requirement 3: Local actions shared by the command line and the MCP server (R3)

**User Story:** As an Author or Reviewer, I want a small set of local actions that compute, share, apply, run, approve and check one exact change, so that the review loop happens before the first push without manual hand-offs.

#### Acceptance Criteria

1. THE Local_Actions SHALL be implemented once and called by both the CLI and the MCP_Server.
2. THE Local_Actions SHALL resolve the Relay_Address from `--relay`, then the `SEANCE_RELAY` environment variable, then the Session_File, then the Default_Relay_Address, using the first one present.
3. THE Local_Actions SHALL resolve the Base from `--base <ref>`, then the Base in the Session_File, then the merge base of `HEAD` with `main`, using the first one present.
4. WHEN `preview [--base <ref>]` is run, THE Local_Actions SHALL compute the Diff of `<Base>..HEAD` and print the Base, the files changed, the added and removed line counts, the Change_Hash and the Diff.
5. WHEN `preview` is run, THE Local_Actions SHALL send nothing to the Relay.
6. IF `preview` or `share` is run while the working tree has uncommitted changes to tracked files, THEN THE Local_Actions SHALL refuse, list those files, and state that only commits are shared and pushed.
7. IF the Base cannot be resolved to a commit, THEN THE Local_Actions SHALL refuse and state which ref failed and how to pass `--base <ref>`.
8. WHEN `share --requirement <text> [--base <ref>] --hash <hash>` is run and `--hash` equals the Change_Hash that `preview` would print now, THE Local_Actions SHALL send the Base, the Diff and the requirement to the Relay.
9. IF `share` is run with a `--hash` that differs from the Change_Hash that `preview` would print now, THEN THE Local_Actions SHALL send nothing, print the current Short_Hash, and tell the user to run `preview` again.
10. WHEN `share` succeeds in a clone that has no Session_File, THE Local_Actions SHALL open a Session and print the Receipt_Page address and the Pairing_Code.
11. WHEN `share` succeeds in a clone whose Session_File holds an Author_Token, THE Local_Actions SHALL add a Version to that Session and print the Version number and its Short_Hash.
12. WHEN `share` succeeds, THE Local_Actions SHALL write the Session_File with the Relay_Address, the session id, the Author_Token and the Base.
13. IF `share` is run while `.seance/` is not ignored by git in the clone, THEN THE Local_Actions SHALL refuse and state how to add `.seance/` to `.gitignore`.
14. WHEN `join <pairing-code>` is run, THE Local_Actions SHALL redeem the Pairing_Code with the Relay and download the Latest_Version.
15. WHEN `join` or `fetch` downloads a Version, THE Local_Actions SHALL recompute the Change_Hash of the downloaded Base and Diff bytes and compare the result with the Version's Change_Hash.
16. IF the recomputed Change_Hash of a downloaded Version differs from the Version's Change_Hash, THEN THE Local_Actions SHALL refuse to apply the Version and state the mismatch.
17. IF the Base of a downloaded Version does not exist in the Reviewer's clone, THEN THE Local_Actions SHALL refuse and tell the Reviewer to fetch that commit from the shared remote.
18. IF `join` is run while the Reviewer's working tree has uncommitted changes to tracked files, THEN THE Local_Actions SHALL refuse and list those files.
19. WHEN `join` has verified the Version, THE Local_Actions SHALL check out the Base on a new local branch named after the Version's Short_Hash and apply the Diff with git.
20. WHEN `join` succeeds, THE Local_Actions SHALL write the Session_File with the Relay_Address, the session id, the Reviewer_Token, the Base and the Applied_Hash.
21. WHEN `fetch` is run and the Relay holds a Version newer than the Applied_Hash's Version, THE Local_Actions SHALL download, verify and apply the Latest_Version in the same way as `join` and update the Applied_Hash in the Session_File.
22. WHEN `fetch` is run and the Applied_Hash is the Latest_Version's Change_Hash, THE Local_Actions SHALL print that the applied Version is the latest and change nothing.
23. WHEN `run -- <command>` is run, THE Local_Actions SHALL run the command in the clone with a limit of 120 seconds and capture the exit code, the duration and the last 4000 characters of combined standard output and standard error.
24. IF the command started by `run` exceeds 120 seconds, THEN THE Local_Actions SHALL stop the command and record the run as a fail.
25. WHEN the command started by `run` finishes or is stopped, THE Local_Actions SHALL post a Run_Record for the Applied_Hash, with exit code 0 recorded as a pass and any other result recorded as a fail.
26. WHEN `approve [--note <text>]` is run, THE Local_Actions SHALL post an Approval for the Applied_Hash with the note, when given.
27. IF the Relay refuses an Approval, THEN THE Local_Actions SHALL print the Relay's reason and next step.
28. WHEN `status` is run, THE Local_Actions SHALL print the Derived_Status, the Versions, the Run_Records and the Version number and Short_Hash that the latest Approval covers.
29. WHEN `check` is run by the Author, THE Local_Actions SHALL recompute the Change_Hash of `<Base>..HEAD` and post a Gate_Check with that Change_Hash to the Relay.
30. WHEN `check` finds the recomputed Change_Hash Covered, THE Local_Actions SHALL exit with code 0.
31. IF `check` finds the recomputed Change_Hash not Covered and at least one Approval exists, THEN THE Local_Actions SHALL exit with code 1 and print `Push blocked. Approval covers <short>; you are pushing <short>.`, with the latest Approval's Short_Hash and the recomputed Short_Hash, followed by the next command to run.
32. IF `check` finds the recomputed Change_Hash not Covered and no Approval exists, THEN THE Local_Actions SHALL exit with code 1 and print `Push blocked. No approval covers <short>.`, with the recomputed Short_Hash, followed by the next command to run.
33. IF `check` is run in a clone with no Session_File, THEN THE Local_Actions SHALL exit with code 0 and print that the gate is not active here.
34. IF `check` cannot reach the Relay, THEN THE Local_Actions SHALL exit with code 2, print that the push is blocked because the Relay is unreachable, and name the Relay_Address it tried.
35. WHEN `install-hook` is run, THE Local_Actions SHALL write a git `pre-push` hook that runs `check` into the hooks directory reported by git.
36. IF `install-hook` is run without `--force` while a `pre-push` hook already exists, THEN THE Local_Actions SHALL leave the existing hook unchanged, exit with code 1, and state that `--force` replaces it.

### Requirement 4: MCP server (R4)

**User Story:** As an Author or Reviewer using any MCP-capable agent, I want the local actions as MCP tools, so that my agent can run the review loop without me copying text between windows.

#### Acceptance Criteria

1. THE MCP_Server SHALL be a stdio MCP server named `seance-mcp` built on `@modelcontextprotocol/sdk`.
2. THE MCP_Server SHALL expose exactly the tools `preview`, `share`, `join`, `fetch`, `run_check`, `approve`, `status` and `check`, each calling the matching Local_Action (`run_check` calls `run`).
3. THE MCP_Server SHALL validate every tool input with a `zod` schema.
4. IF a tool input fails `zod` validation, THEN THE MCP_Server SHALL return a refusal that names the invalid field and the expected form.
5. THE MCP_Server SHALL define no tool input field and no tool result field that carries a free-text message addressed to the other side.
6. THE MCP_Server SHALL define no tool input field that carries Diff text.
7. THE MCP_Server SHALL return each tool result as short plain text that states the outcome and the Short_Hash it concerns.
8. IF a tool refuses, THEN THE MCP_Server SHALL return text that states what happened and what to do next.
9. THE MCP_Server SHALL start for both roles with the command `node dist/mcp.js` and SHALL use its working directory as the clone.

### Requirement 5: Relay (R5)

**User Story:** As an Author and a Reviewer on two machines, I want a small relay that stores one session in memory and enforces the rules, so that the two agents meet without accounts and nothing is kept longer than needed.

#### Acceptance Criteria

1. THE Relay SHALL run as one Node process on `node:http`, with no web framework, listening on the port given by `PORT`.
2. THE Relay SHALL serve a JSON API under `/api`, static files from `web/`, and `/healthz`.
3. WHEN `/healthz` is requested, THE Relay SHALL respond with status 200 and a JSON body that includes the package version.
4. THE Relay SHALL provide endpoints to create a Session with its first Version, add a Version (Author_Token), redeem a Pairing_Code, read a Session by id, post a Run_Record (Reviewer_Token), post an Approval (Reviewer_Token) and post a Gate_Check (Author_Token).
5. THE Relay SHALL read role tokens only from a bearer token in the `Authorization` header.
6. WHEN a Session is read by id, THE Relay SHALL return the Session without any Author_Token, Reviewer_Token or Pairing_Code.
7. IF a request carries a token that does not belong to the Session or the endpoint's role, THEN THE Relay SHALL return the same status and body as for an unknown session id.
8. WHEN the Relay receives a Version, THE Relay SHALL recompute the Change_Hash from the received Base and Diff with the Hash_Module.
9. IF the recomputed Change_Hash differs from the Change_Hash sent with a Version, THEN THE Relay SHALL refuse the Version and state the mismatch.
10. IF a Run_Record names a Change_Hash that matches no Version of the Session, THEN THE Relay SHALL refuse the Run_Record.
11. WHEN the Relay receives an Approval, THE Relay SHALL apply the rules of R2 through the Session_Reducer.
12. WHEN the Relay creates a Session, THE Relay SHALL generate a Pairing_Code of 8 characters from an alphabet without look-alike characters and return the Pairing_Code formatted as `XXXX-XXXX`.
13. WHEN the Relay receives a Pairing_Code, THE Relay SHALL normalise the Pairing_Code with the Core and compare the normalised value with stored codes in constant time.
14. IF a Pairing_Code is presented more than 30 minutes after creation, THEN THE Relay SHALL refuse the redemption.
15. IF one address has made 10 failed Pairing_Code attempts within the last minute, THEN THE Relay SHALL refuse further redemption attempts from that address until the oldest of those attempts is more than one minute old.
16. IF a Diff exceeds 100 KB, THEN THE Relay SHALL refuse the Version and name the limit.
17. IF a request body exceeds 256 KB, THEN THE Relay SHALL refuse the request and name the limit.
18. IF a Session already holds 20 Versions, THEN THE Relay SHALL refuse a further Version and name the limit.
19. IF a Session already holds 200 records, THEN THE Relay SHALL refuse a further record and name the limit.
20. IF 500 live Sessions exist, THEN THE Relay SHALL refuse to create a Session and name the limit.
21. WHEN 72 hours have passed since a Session's last activity, THE Relay SHALL delete the Session from memory.
22. WHEN the Relay refuses a reused Pairing_Code, an Approval for an old Change_Hash, or a token used for the wrong role, and the Session is known, THE Relay SHALL record the Refusal as an Event on that Session.
23. THE Relay SHALL keep all Sessions in memory only.
24. WHEN the Relay starts and `data/recorded-session.json` is present, THE Relay SHALL load the file as the Recorded_Session and serve the Recorded_Session at a fixed id.
25. IF a write request targets the Recorded_Session, THEN THE Relay SHALL refuse the request and leave the Recorded_Session unchanged.
26. THE Relay SHALL write logs as one-line JSON records that contain no Diff contents and no tokens.
27. THE Relay SHALL treat shared content as data only, with no execution of shared content and no calls to any language model.

### Requirement 6: Pages (R6)

**User Story:** As anyone holding a session link, and as a first-time visitor, I want a receipt that shows what was shared, what failed, what was approved and whether the push was allowed, so that I can see in one look whether the approval covers the code.

#### Acceptance Criteria

1. WHEN `/s/<id>` is requested, THE Receipt_Page SHALL show at the top one large status, `Waiting`, `Fails`, `Approved` or `Void`, matching the Derived_Status, with one sentence.
2. WHILE the Derived_Status is `approved`, THE Receipt_Page SHALL show a sentence of the form "Approved. Covers version 2 (a3f9c2d1)." with the covered Version number and Short_Hash.
3. WHILE the Derived_Status is `void`, THE Receipt_Page SHALL show a sentence of the form "Void. The code changed after approval: approval covers a3f9c2d1, the author is pushing 7c21b0e4." with the covered Short_Hash and the Short_Hash of the newer Version or Gate_Check.
4. THE Receipt_Page SHALL show the two parties with the agent name each side reported.
5. THE Receipt_Page SHALL show what was shared: the file count, the line count, the text "nothing else left the author's machine", and the Diff with added and removed lines marked.
6. THE Receipt_Page SHALL show a timeline, newest last, with rows for: Version shared, run failed (command, exit code, output tail), run passed, approved, push check allowed or refused, and Refusals.
7. THE Receipt_Page SHALL show on every timeline row the Short_Hash the row concerns.
8. THE Receipt_Page SHALL assign each Version one colour and use that colour on every row of that Version.
9. THE Receipt_Page and THE Landing_Page SHALL render all Session text as text, with no interpretation as HTML.
10. WHILE the tab is visible, THE Receipt_Page SHALL poll the Relay every 2 seconds.
11. WHILE the tab is hidden, THE Receipt_Page SHALL stop polling.
12. THE Landing_Page SHALL show, in this order: the claim in one sentence; the Recorded_Session rendered with the same component as the Receipt_Page and labelled "Recorded on <date> by one developer: two clones, two different agents"; the Edit_Box; the three commands to start; the stated limits of R8; and the repository link.
13. THE Edit_Box SHALL be a textarea preloaded with the Diff of the Recorded_Session's approved Version.
14. WHEN the Edit_Box text changes, THE Landing_Page SHALL recompute the Change_Hash in the browser with `web/hash.js`, using the approved Version's Base and the UTF-8 bytes of the text, and show both Short_Hashes.
15. WHEN the recomputed Change_Hash equals the approved Change_Hash, THE Landing_Page SHALL show the stamp "Approved".
16. WHEN the recomputed Change_Hash differs from the approved Change_Hash, THE Landing_Page SHALL show the stamp "Void: this text is no longer what was approved".
17. WHEN the reset control is activated, THE Landing_Page SHALL restore the Edit_Box text to the approved Diff.
18. THE Landing_Page SHALL show under the Edit_Box a line stating that nothing typed there is sent anywhere, and the Landing_Page SHALL send no Edit_Box content over the network.
19. THE Receipt_Page and THE Landing_Page SHALL use paper and ink colours, system font stacks, and one accent colour used only for the stamp, with no gradients, glows, emoji or illustrations.
20. WHILE the system colour scheme is dark, THE Receipt_Page and THE Landing_Page SHALL use the dark variant.
21. THE Receipt_Page and THE Landing_Page SHALL lay out without horizontal page scrolling at 1280 px and at 390 px viewport width.
22. THE Receipt_Page and THE Landing_Page SHALL show a visible focus indicator on every focusable element and meet WCAG 2.2 AA contrast ratios in both colour schemes.

### Requirement 7: Kiro kit (R7)

**User Story:** As an Author using Kiro, I want a hook, an agent and an MCP registration in the repository, so that Kiro refuses to push code that no approval covers.

#### Acceptance Criteria

1. THE Push_Gate_Hook SHALL be defined in `.kiro/hooks/push-gate.json` as a PreToolUse hook on the shell tool that calls `.kiro/hooks/push-gate.sh`.
2. WHEN the Push_Gate_Hook fires, THE Push_Gate_Hook SHALL read the event JSON from standard input.
3. WHEN the shell command in the event does not contain `git push`, THE Push_Gate_Hook SHALL let the tool call through.
4. WHEN the shell command in the event contains `git push`, THE Push_Gate_Hook SHALL run `seance check`.
5. IF `seance check` exits with a non-zero code, THEN THE Push_Gate_Hook SHALL deny the tool call with the gate's message.
6. THE Seance SHALL provide `.kiro/agents/seance-author.md`, a custom agent for the Author role that previews, shows the Author the Change_Hash and the Diff summary, shares, reports the Pairing_Code, and does not push when the gate refuses.
7. THE Seance SHALL provide `.kiro/settings/mcp.json` that registers `seance-mcp` for this workspace.
8. THE Seance SHALL provide `demo/reviewer.mcp.json` that registers `seance-mcp` for the Reviewer's agent.
9. WHEN `demo/reset.sh` is run, THE Seance SHALL rebuild two clean clones of this repository in a temporary directory that are linked only through the Relay.

### Requirement 8: Honest limits (R8)

**User Story:** As a team deciding whether to rely on Séance, I want its limits stated plainly, so that I do not trust it for more than it does.

#### Acceptance Criteria

1. THE README and THE Landing_Page SHALL state that the gate stops accidents and agent edits, not a determined author.
2. THE README and THE Landing_Page SHALL state that the Relay cannot prove the Reviewer's machine ran the command, and that the record makes the run re-runnable.
3. THE README and THE Landing_Page SHALL state that the Pairing_Code proves "whoever the author gave it to".
4. THE README and THE Landing_Page SHALL state that a leaked link leaks the Diff.

## Interpretation Notes

These points fill gaps or resolve tensions in the brief. The design's "Decisions" section confirms or replaces each one.

- **Status precedence (R2.6 to R2.9).** The four statuses in the brief overlap and leave some sessions uncovered (for example, all runs pass and no approval exists yet). The status is therefore evaluated in the order `void`, `approved`, `fails`, `waiting`, and `waiting` is the fallback.
- **Base resolution (R3.3).** `preview`, `share` and `check` must agree on the Base, or `--hash` and the gate would compare different ranges. The Base in the Session_File therefore comes before the merge base with `main`.
- **Branch on join (R3.19).** The brief says "detached HEAD on a new local branch". A checkout on a branch is not detached, so the requirement uses a new local branch at the Base, named after the Short_Hash. The exact branch name is fixed in the design.
- **Applied_Hash (R3.20).** `run` and `approve` act on "the hash that is currently applied". The Reviewer's Session_File therefore also stores the Applied_Hash.
- **Free text over MCP (R4.5).** The `share` tool's `requirement` describes the change and is shown on the Receipt_Page. It is not treated as a message to the other side. The CLI's `approve --note` has no counterpart in the MCP `approve` tool, which takes no note.
- **Agent names (R6.4).** Session creation and Pairing_Code redemption carry the agent name each side reports. The MCP_Server uses the MCP client's name from initialisation; the CLI reports a fixed name chosen in the design.
- **Units (R5.16, R5.17).** The design fixes whether 100 KB and 256 KB mean 1000 or 1024 bytes per KB.
