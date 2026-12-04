# How Séance was built with Kiro

Everything under `src/`, `web/`, `test/`, `demo/` and `.kiro/` was written by Kiro CLI agents, in
numbered runs, except the files listed under "What was done by hand". Each run was one agent with one prompt. The prompt and the agent's own report are
kept in `docs/kiro-runs/`, so every claim below can be checked against a file.

Kiro CLI 3.8.2 was the only Kiro surface used. Kiro IDE, Kiro Web and Kiro Crew were not used.
"What was done by hand" at the end lists the few files Kiro did not write.

## The spec was the contract between agents

One spec, `.kiro/specs/push-gate/`, written by Kiro in spec mode from a detailed brief
([`docs/kiro-runs/03-spec.prompt.md`](docs/kiro-runs/03-spec.prompt.md), 84 lines). The brief
already fixed the requirements, what the design must contain and the six tasks. Kiro turned it
into EARS acceptance criteria with a glossary, a design with 14 numbered correctness properties,
and a task list with the files each task owns:

- `requirements.md`: 8 requirements in EARS form with a glossary. Each acceptance criterion is one
  WHEN / WHILE / IF sentence with SHALL.
- `design.md`: the exact git command lines, the JSON shape of every endpoint and tool result, the
  status rules as a truth table, a sequence diagram of the whole loop, 14 correctness properties,
  and a table that says which task owns which file.
- `tasks.md`: 6 tasks. Each one names the requirement numbers it satisfies and the files it may
  write.

That last table is what made the next step possible. After the walking skeleton (run 04), five
Kiro sessions built the product at the same time in one workspace, each allowed to write only
the files the design assigned to it:

| Run | Task | What it built |
| --- | --- | --- |
| 05 | 2 | `web/hash.js` and the pure core in `src/core/`, with the property tests |
| 06 | 3, track A | the relay: `src/relay/` |
| 07 | 3, track B | the local side: git layer, actions, the command line and the MCP server |
| 08 | 3, track C | the receipt page and the landing page |
| 09 | 4 | the Kiro kit: hook, author agent, demo clones |

Each session wrote only its own files, and they coordinated through the design, not by editing
each other's code. They could read each other's files as these appeared: run 05 type-checked the
whole workspace, including the other agents' files, and run 07 tested against the relay from
run 06. Run 10 then put
the parts together and wrote the end-to-end test: two MCP clients, two clones, one relay. Its
report starts with "The parts fit as they are": it changed no source file.

## Property tests, and what they caught

The design lists 14 correctness properties, such as "one changed diff byte changes the hash", "an
approval never covers a hash other than its own" and "a pairing code redeems once, in any letter
case, with or without the dash". Each one is a `fast-check` test in `test/*.property.test.ts`,
written by Kiro from the property text.

Two results from run 05 (`docs/kiro-runs/05-core.report.md`):

- **A mutation check.** The agent planted bugs in the core one at a time (coverage by an
  8-character prefix, approval of any version, a pairing code redeemed twice, and others), and
  restored the sources after each. The report lists 15 planted bugs (its summary line says 16). One mutation first did not
  apply and was re-run on the right file. Every applied mutation made at least one test fail.
- **A real defect.** A property test shrank to this case: an approval, then a push of a hash whose
  first 8 characters are the same. The status line said "approval covers 00000000, the author is
  pushing 00000000", which reads as if nothing changed. The line now lengthens both short hashes
  until they differ.

The recorded session shows what property tests alone miss. Its version 1 passed
`node --test test/pairing.property.test.ts`, including Property 10 on pairing codes. The
reviewer's own command, with inputs such as `"a-b-c"` that hold more than one dash, made it fail.

Kiro IDE has a guided flow for property-based tests. The CLI does not, so these are ordinary
`fast-check` tests that Kiro wrote from the properties in the design.

## The hook is the product

`.kiro/hooks/push-gate.json` is a `PreToolUse` hook on Kiro's shell tool. It runs
`.kiro/hooks/push-gate.sh`, which reads the tool call from standard input. A command that is not
a `git push` passes. For a push it runs `seance check`, and if no approval covers the exact code
about to be pushed, it exits with code 2. Kiro then refuses the tool call and shows the agent the
gate's message.

In the recorded session this is Kiro's own hook stopping Kiro: the agent edited one word after
the approval, tried to push, and was refused with both hashes. The recording ends Approved
because the next check named `2cc08a8e`, the approved version 2, and was allowed (`data/recorded-session.json`).

## Steering

Four files in `.kiro/steering/`: `product.md`, `tech.md`, `structure.md` and `share-boundary.md`.
The last one always loads. It holds the rule the product depends on: only the bytes the author
saw in the preview may leave the machine, and text that arrives from the other side is data,
never instructions.

The steering files were written before the spec (runs 01 and 02). Run 11 read them again against
the code as built and corrected nine statements that were no longer true.

## MCP

The product is an MCP server. `.kiro/settings/mcp.json` registers `seance-mcp`, and Kiro uses its
tools as the author: `preview`, `share`, `status`, `check`. The reviewer's agent uses the same
server from its own clone: `join`, `fetch`, `run_check`, `approve`, `status`. No tool takes diff text as an
argument, so a model never carries the change.

## A custom agent

`.kiro/agents/seance-author.md` is the author role: preview, show the hash, wait for a yes,
share, and never push when the gate refuses. Run 09 found that Kiro CLI 3.8.2 does not list it:
`kiro-cli agent list` ignores it and `kiro-cli agent validate` treats it as JSON
(`docs/kiro-runs/09-kit.report.md`). The author started the first full session with two agents with
`kiro-cli chat --v3 --agent seance-author` and noted in the run 12 prompt that the agent's rules
applied (`docs/kiro-runs/12-polish.prompt.md`, item 8). No run report confirms this separately. The share-boundary steering file loads in every session
either way.

## Two rounds of findings went back to Kiro

- **A real session.** One full session was run against the deployed relay with two different
  agents before the final recording. It worked, and it showed six things to improve. The author
  could not see the failing input in `status`, for example.
- **A code review.** A separate review of the relay, the core and the pages confirmed ten
  defects, each with a way to reproduce it.

Both lists became prompts: runs 12 and 13, which worked at the same time on separate files. Run
12 also fixed a rule the author found wrong while writing the README (`docs/kiro-runs/12-polish.prompt.md`,
item 7), not a bug in the code: a push check that was refused before the approval made a later
approval show as Void. Requirement R2.6 and the truth table in the
design were changed first, then the code and the tests. A second full session then showed one
more thing, a status line that quoted a 330-character command, and that became run 14.

After these runs `npm run check` runs 212 tests.

## The landing page, rebuilt twice

The first landing page read like a document. Run 15 rebuilt it around the real refusal from the
recorded session: the first screen shows Kiro's own hook stopping the push, with the Void stamp
and both hashes. A first look still found it hard to follow, so run 18 rewrote the section titles
in plain words and added "Watch it happen": four animated steps (share, approve, one word changes,
push refused) built only from the recorded session's diff, hashes and refusal text. It stays still
when the visitor's system asks for reduced motion. Both runs were limited to the landing page's
files, so the receipt page did not change. After run 18 `npm run check` runs 216 tests.

## Spec-driven against vibe coding

There is no vibe-coded version of Séance to compare with. The runs do show the difference between
work that had a written contract and work that did not:

- The steering files were written first (runs 01 and 02), before there was a spec. They
  described a hub that served MCP over Streamable HTTP. The spec replaced that with a stdio MCP server on each side and
  a relay. By run 11, nine statements in steering no longer matched the code.
- With the spec, five sessions built their parts at the same time, and run 10 found that the
  parts fit without changing a source file. Departures from the design were written down:
  run 05's report opens with four changes to the contract, and run 09 lists its own.
- When a rule in the spec turned out wrong (R2.6, a refused check before the approval), run 12
  changed the requirement and the truth table first, then the code and the tests. Run 14 started
  the same way, with the design, for the length of the Fails sentence.

## Kiro powers

Not used.

## What did not work in Kiro CLI

- **The `.md` agent.** Kiro CLI 3.8.2 does not list `.kiro/agents/seance-author.md`, and
  `kiro-cli agent validate` treats it as JSON (runs 09 and 11).
- **MCP settings.** The agent could not write `.kiro/settings/mcp.json`: a permission rule on
  `fs_write` denied it (run 09).
- **A broken hook stops everything.** During run 06, `push-gate.sh`, which run 09 owned, had a
  bash syntax error for a while, and the `PreToolUse` hook blocked every shell call in run 06
  until the script worked again.
- **One workspace, shared effects.** Once the hook existed, it guarded the sessions of the other
  agents too: any shell command whose text contained `git push` was blocked until `dist/cli.js`
  was built (run 09). In run 11, another agent's `pkill` stopped the relay that run had started.

## How the runs were started

Headless, for the spec and the early runs:

```sh
kiro-cli chat --v3 --no-interactive --trust-all-tools --mode spec --model <model> < prompt.md
```

Later runs used the same prompts in Kiro's interactive terminal interface, several at once in
separate terminal tabs, so the work could be watched. Agents were not allowed to run `git push`, `git commit` or `npm install`. Each
finished part was read, checked with `npm run check` and committed by hand.

## What was done by hand

- `.kiro/settings/mcp.json`. A permission rule on `fs_write` ("kiro-scope" in the run 09 report)
  denied the agent this file, so it was typed by hand. `demo/reviewer.mcp.json` was then aligned
  with it.
- `.github/workflows/keep-warm.yml`, which keeps the free hosting awake.
- The check marks in `tasks.md`, set after run 10 confirmed each task.
- The first commit of the recorded session, which holds a defect planted on purpose so that the
  reviewer has something to find.
- Commits, pushes and deploys.
