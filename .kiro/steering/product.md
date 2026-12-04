# Product: Séance

Repository and command name: `seance`. Licence: MIT.

## Pitch

An approval should not outlive the code it approved, and Kiro will not push without a live one.

Agents keep editing after approval, so approvals end up covering code nobody checked. An approval that
outlived its code is a **ghost approval**. It is the only themed word in the product; every label stays
plain. The README, the landing page and the demo tell the story in this order:

1. **The gate.** Kiro refuses `git push` unless an approval covers exactly the code about to be pushed.
2. **The witness.** A second agent, in its own clone that the author does not control, runs the change
   and reports an input that breaks it, or approves.
3. **The record.** One page per session shows what was shared, what ran and what was approved.

Say "relay" for the server. Never "hub", "channel" or "chat": nothing here is a conversation.

## Users

Two developers, each with a coding agent, who want a review round before the first push. The agents may
be different products (Kiro for the author, Claude Code for the reviewer). Both sides run the same local
MCP server from a checkout of this repository; the relay is the only shared machine.

## Terms

- **Change**: the committed range `base..HEAD` in the author's clone.
- **Change hash**: SHA-256 of the base commit id, a newline, and the exact bytes of the diff of that
  range. Same change, same hash on any machine. One changed byte gives a different hash.
- **Version**: one change submitted to a session. Numbered 1, 2, 3 and never edited.
- **Run record**: the reviewer's machine ran a command on one version. It holds the command, the exit
  code and the tail of the output. Reviewer output is only run records and approvals.
- **Approval**: a record that names the change hash of one version.
- **Pairing code**: 8 characters shown as `XXXX-XXXX`, redeemed once for the reviewer token.
- **Session**: one review between one author and one reviewer on the relay. It expires.
- **Session file**: `.seance/session.json` at the top of a clone (git-ignored, mode 0600). While an
  author session file exists, the gate is on.

## Behaviour

1. **Preview.** `seance preview` prints the exact diff bytes that will leave the machine, the change
   hash, and a summary such as "1 file, 14 lines". Nothing is sent. The author confirms to their agent.
   The `share` tool tells the agent to show the preview and wait for an explicit yes. The README tells
   authors not to auto-approve it.
2. **Open.** The author's local server re-derives the diff, refuses if its hash differs from the
   previewed one, and sends it with one requirement text. The relay recomputes the hash and refuses a
   mismatch. The author gets a link and a pairing code.
3. **Join.** The reviewer gives the code to their agent. The code works once and for 30 minutes.
4. **Review.** The reviewer's local server downloads the version, hashes the bytes it got, and applies
   them with git on a new branch `seance/<short hash>` at the stated base in the reviewer's clone, and
   commits them there. It never recomputes from its own tree. It runs the reviewer's chosen command
   itself and posts the run record, or posts an approval.
5. **Fix.** The author commits, previews, confirms, adds a version. The reviewer runs the same command on
   it and approves, or posts another failing run record.
6. **Gate.** `seance check` recomputes the hash of `base..HEAD` and asks the relay whether an approval
   covers exactly that hash. It exits 0 only if one does. It is active only while a session file
   exists, and it fails closed when the relay cannot be reached. A Kiro PreToolUse hook runs it before
   any shell command that contains `git push` and denies the call when it fails. A git pre-push hook is
   the second line. The relay records every gate check, so a refused push turns the page to Void.
7. **Session page.** One large status: Waiting, Fails, Approved or Void. Then the two parties, what was
   shared ("1 file, 14 lines; nothing else left the author's machine") with the diff, and a timeline:
   one row per version, run, approval and gate check, each with the short hash (8 characters) of the
   version it concerns. Refusals are rows too: a reused pairing code, an approval for an old version.
   No chat bubbles, no JSON, no tool names. The page polls every 2 seconds. It never shows a token or a
   pairing code. Run records are labelled "reported by the reviewer's machine".
8. **Landing page.** It opens one recorded real session from a committed JSON file, labelled with its
   date as a recording. Below it, an "edit this diff" box: the visitor changes a character, the page
   hashes the text in the browser with the same module as everything else, and shows the approval no
   longer covering it, with both short hashes. Nothing in the box is sent anywhere.

## Status and approval rules

- A version is covered if and only if an approval record exists for exactly its change hash.
  Approvals are never copied, moved or carried over. "The approval died" is a failed lookup, not an
  event: nothing stores or invalidates it.
- Status is computed from the session's records by one pure function, in this order:
  **Void**: an approval exists and either the latest version is not covered or the latest gate check
  recorded after the newest approval named a hash no approval covers. **Approved**: an approval covers the latest version. **Fails**: the
  newest run of some command on the latest version has a non-zero exit code. **Waiting**: anything else.
- The CLI uses the same four words, plus "Approval covers version 2 (3f9a1c2b)".
- Adding a version whose hash equals an existing version is refused: nothing changed.
- The relay accepts an approval only for the latest version, after a passing run and with no failing
  command left unresolved; otherwise it refuses and records a row.
- Roles: one author token and one reviewer token per session. Only the reviewer token posts run
  records and approvals. Only the author token adds versions and gate checks. Wrong role is refused.
- An expired session has no approvals that count and is no longer served.

## Privacy rules

- Only the diff of `base..HEAD` and one requirement text leave the author's machine, and only after the
  author has seen the preview. The relay stores the text as sent. Reviewer run output leaves the
  reviewer's machine as captured.
- Sessions expire 72 hours after the last accepted write. Expired sessions are deleted from memory. A
  restart deletes all sessions; the recorded session is a committed file and survives.
- A session is reachable only at its unguessable link (128 random bits): "anyone with this link". Never
  say "public". No listing, no search, `noindex`, `Referrer-Policy: no-referrer`.
- The relay never executes, imports, evaluates or writes shared code to disk, and makes no model calls.
- No accounts, no analytics, no third-party scripts or fonts. Logs never hold diffs, run output,
  pairing codes or tokens.

## Honest limits (the README and the page footer say these plainly)

- The gate stops accidents and agent edits, not a determined author: `--no-verify` skips a git hook, and
  deleting the session file turns the gate off.
- The relay cannot prove a run happened. The page says "reported by the reviewer's machine". The run
  record makes it re-runnable by the author.
- The pairing code proves "whoever the author gave it to", not who the reviewer is.
- A leaked link leaks the diff.

## Not in scope

Free-text messages or chat between agents. A pull request replacement. Accounts, organisations, login.
Long-term storage. Self-improving agent harnesses. Binary changes (refused with a clear message in v1).
Uncommitted changes. More than one reviewer per session.

## Writing rules

Plain English in the UI and docs. No marketing adjectives. Every error says what happened and what to do
next, for example: "Approval covers version 2 (3f9a1c2b). The code to push is now 7c21d0e4.
Run `seance preview`, add a new version and ask the reviewer to re-run it."

The repository is public and will be judged. The README must let a stranger run the relay locally and
connect two agents in under five minutes.
