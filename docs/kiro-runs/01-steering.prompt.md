Create the steering files for a new project in this empty workspace. Write exactly three files and nothing else: `.kiro/steering/product.md`, `.kiro/steering/tech.md`, `.kiro/steering/structure.md`. Do not write application code yet.

## The product

Working name: Séance (repository and command name: `seance`).

Problem. Two developers each work with their own coding agent. Today the author pushes a branch, opens a pull request, waits for review, fixes, pushes again, asks for re-review and then pings the colleague in a messenger so the request is noticed. Every round creates GitHub events and a manual hand-off. And an approval given to one version of the change silently stays attached after the author edits the code.

What the product does. The colleague's agent reviews the change before the author's first push:

1. The author picks the files of a local change. A local command prints the exact text that will leave the machine and its change ID. Nothing is sent until the author confirms.
2. The author's agent opens a review session on a hub and gets a one-time invite code.
3. The colleague gives the code to their own agent. It may be a different agent product: the author uses Kiro, the reviewer uses Claude Code. Both talk to the hub through the same MCP server, over Streamable HTTP, with no local install on the reviewer side.
4. The reviewer's agent applies the change to its own working copy, runs it, and posts a finding with the exact input that makes it fail.
5. The author fixes the code and submits a new revision. The reviewer repeats the same input and approves.
6. Every approval is bound to the change ID of one exact revision. Any later edit, even one character, produces a different change ID, and the approval no longer counts. A local check command, used from a git pre-push hook and from a Kiro PreToolUse hook, refuses the push and says which revision the approval covers and what the change is now.
7. The hub serves a public web page per session: the requirement, the shared change, the findings with their failing inputs, every revision and which approval covers which revision. It updates live.
8. The landing page has a playground with no install: a sample change with an approval on it. The visitor edits one line and watches the approval stop counting, then asks for a re-check.

Audience: developers who work with coding agents in pairs or small teams and want review rounds to happen before the first push.

Not in scope: a general agent chat hub, a pull request replacement, accounts and login, organisations, long-term storage, self-improving agent harnesses.

Privacy rules that are product requirements, not nice-to-haves: only the files the author chose leave the machine; the author sees the exact payload first; sessions expire; a session page is reachable only by its unguessable link; the hub never executes shared code.

## Technical choices

- Node.js 24, TypeScript in strict mode, ES modules, one npm package.
- Hub: one Node process that serves the MCP endpoint at `/mcp` (Streamable HTTP, official `@modelcontextprotocol/sdk`), a small JSON HTTP API, Server-Sent Events for live updates and the static web UI. Input validation with `zod`.
- State: in memory, with sessions that expire. One recorded real session is bundled as a read-only JSON file so the public page always has something to show after a restart.
- Local side: a dependency-free Node script `bin/seance.mjs` using only Node built-ins. Commands: preview the exact payload and change ID for chosen paths, check whether the current local change is covered by a valid approval (exit code 0 or 1), install the git pre-push hook.
- Change ID: must come out identical on two machines regardless of git configuration, diff algorithm, line-ending settings or file order. Derive it from the base commit and the content of the touched files, not from the text of a patch. The same function must run in the hub, in the local script and in the browser playground, and the three must be proven equal by tests.
- Web UI: plain HTML, CSS and browser JavaScript modules served by the hub. No framework, no build step for the UI. It must look finished: one deliberate visual direction, readable type, a clear state for "approval counts" versus "approval no longer counts", keyboard access, good contrast, works on a phone.
- Tests: Node's built-in test runner plus `fast-check` for property-based tests. Every invariant in the requirements gets a property test.
- Deployment: Render web service, `npm ci && npm run build` then `npm start`, health check at `/healthz`, port from the `PORT` environment variable.
- Licence: MIT.

## Conventions

- Small modules with one job each. The change-ID function and the approval rules are pure functions with no I/O.
- No secrets in the repository. No analytics. No third-party fonts or scripts loaded from other hosts.
- Error messages say what happened and what to do next.
- Plain English in the UI and docs. No marketing adjectives.
- The repository is public and will be judged: the README must let a stranger run the hub locally and connect two agents in under five minutes.

Write the three steering files so that they capture the above precisely: `product.md` for the problem, users, behaviour, scope limits and privacy rules; `tech.md` for the stack, constraints, commands and testing rules; `structure.md` for the directory layout and module boundaries you choose. Keep each file under 120 lines.
