# Structure: Séance

## Layout

```
.
├── .kiro/
│   ├── steering/            product.md, tech.md, structure.md, share-boundary.md
│   ├── specs/               one folder per feature: requirements, design, tasks
│   ├── hooks/               PreToolUse hook definition (JSON) and the script it calls
│   ├── agents/              the author agent
│   └── settings/mcp.json    local server config for the author side
├── .node-version            24
├── package.json             one package; "type": "module"; bin "seance" -> dist/ build of src/cli.ts
├── package-lock.json
├── tsconfig.json            build: src/**/*.ts + web/js/hash.js -> dist/
├── tsconfig.check.json      noEmit, checkJs: web/js/
├── render.yaml              Render web service
├── README.md                five-minute setup: run the relay, connect two agents, first review
├── LICENSE                  MIT
├── src/
│   ├── cli.ts               parse argv, call local actions, print, map errors to exit codes
│   ├── mcp.ts               stdio MCP server; tool schemas (zod); calls the same local actions
│   ├── core/                pure rules
│   │   ├── session.ts       state transitions: open, join, add version, run, approve, gate check
│   │   ├── coverage.ts      covered(version, approvals); status(...): the one place they are decided
│   │   ├── view.ts          session view for readers; strips tokens and pairing codes
│   │   ├── wording.ts       status words and error texts (what happened / what to do next)
│   │   ├── limits.ts        size and count limits
│   │   └── errors.ts        typed errors with two parts
│   ├── relay/               HTTP API and static file serving
│   │   ├── main.ts          read config, load recorded session, start server, handle SIGTERM
│   │   ├── config.ts        parse and validate environment variables
│   │   ├── server.ts        node:http server, routing table, security headers
│   │   ├── api.ts           JSON routes; validates input with schemas.ts
│   │   ├── store.ts         in-memory Map, expiry sweep; owns all mutation
│   │   ├── ids.ts           page IDs, tokens, pairing codes, constant-time compare
│   │   ├── schemas.ts       zod schemas for request bodies and the recorded session
│   │   ├── rate-limit.ts    per-IP limiter for pairing-code redemption
│   │   └── static.ts        web/ at /, one data file; fixed types; no listing
│   └── local/               the author's and reviewer's machine
│       ├── git.ts           every git call: the pinned diff command, numstat, merge-base, worktree
│       ├── relay-client.ts  fetch with timeouts; turns relay errors into messages
│       ├── session-file.ts  read and write .git/seance/session.json
│       ├── actions.ts       preview, open, add version, check, join, fetch, run, approve, end
│       ├── run-check.ts     run the reviewer's command with a timeout; keep the output tail
│       └── hooks.ts         install the pre-push hook; parse the Kiro PreToolUse event
├── web/                     static pages, served as is
│   ├── index.html           landing page: recorded session, "edit this diff" box
│   ├── session.html         session page shell
│   ├── css/site.css         the only stylesheet: tokens, layout, stamp states, dark variant
│   └── js/
│       ├── hash.js          the change hash: the one implementation, no imports
│       ├── dom.js           small element builders using textContent only
│       ├── session-page.js  poll the view every 2 s, render, announce changes
│       └── edit-box.js      the "edit this diff" box
├── data/recorded-session.json   one real session as the relay showed it; read-only; no secrets
├── demo/                    reviewer MCP config; script that rebuilds two clones in a temp dir
├── docs/kiro-runs/          the prompts this project was built from, one numbered file per run
└── test/
    ├── vectors/hash.json           golden vectors
    ├── helpers/                    temp git repos, relay on a random port, fake clock, arbitraries
    ├── hash.property.test.ts
    ├── coverage.property.test.ts   covered iff exact hash; status order; no inheritance
    ├── session.property.test.ts    roles, one-time pairing code, expiry
    ├── parity.test.ts              served hash.js equals source; all checkpoints agree
    ├── git-pin.test.ts             identical diff bytes under hostile git config
    ├── gate.test.ts                off without session file, fails closed, hook parsing
    ├── http.test.ts                headers, /healthz, no tokens or diff text in HTML
    ├── e2e.test.ts                 two stdio MCP clients through a full review round
    └── recorded-session.test.ts    file validates, hashes recompute, no tokens or codes
```

`dist/` is build output and is git-ignored. `.git/seance/` (session file, previews, scratch worktrees)
lives inside `.git`, so it is never committed.

## Module boundaries

- `web/js/hash.js` imports nothing and uses only web-standard globals. `src/` imports it by relative path;
  the browser imports it as `/js/hash.js`. Nothing else computes a change hash.
- `src/core/` imports only itself and `web/js/hash.js`. No `node:`, no I/O. It receives the current time
  and random values as arguments. It is the only place that decides "covered" and the status.
- `src/relay/` imports `src/core/`, `node:` built-ins and `zod`. Never `src/local/`.
  - `store.ts` is the only module that holds or mutates session state.
  - Nothing outside `core/view.ts` builds an object that leaves the relay. Views never include tokens
    or pairing codes.
  - Only `ids.ts` touches `node:crypto` randomness. Only `config.ts` reads `process.env`.
  - `static.ts` serves from `web/` and `data/` in the package, never from `dist/`.
  - No `child_process`, no file writes on payload content.
- `src/local/` imports `node:` built-ins, `src/core/` and `web/js/hash.js`. No npm packages, never
  `src/relay/`. `child_process` appears only in `git.ts` and `run-check.ts`. `git.ts` also reads the
  `process.env` it needs to pass to git.
- `src/cli.ts` and `src/mcp.ts` hold no logic beyond input parsing and output formatting. `src/mcp.ts` is
  the only file that imports the MCP SDK.
- `web/js/` imports its own modules and `/js/hash.js`. Never `src/`. It holds no approval rules.
- `demo/` and `docs/` contain no secrets and are never imported by `src/`.

## File and code conventions

- One job per module. If a file needs "and" to describe it, split it.
- File names in kebab-case. Named exports only; no default exports.
- Imports in `src/` and `test/` use `.ts` extensions; `web/js/` uses real `.js` names.
- Errors carry two parts: what happened and what to do next. The CLI prints both and exits 1.
- No `any`. Unknown input is `unknown` until a `zod` schema narrows it.
- Tests sit in `test/`, named after the module or behaviour they cover. Property tests end in
  `.property.test.ts`.
- No secrets, keys, tokens or pairing codes in the repository, fixtures and the recorded session included.
- Kiro files stay under `.kiro/`. Specs are `.kiro/specs/<feature>/{requirements,design,tasks}.md`.
