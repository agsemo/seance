# Structure: Séance

## Layout

```
.
├── .kiro/
│   ├── steering/            product.md, tech.md, structure.md, share-boundary.md
│   ├── specs/push-gate/     requirements.md, design.md, tasks.md
│   ├── hooks/               push-gate.json (PreToolUse hook) and push-gate.sh, the script it calls
│   ├── agents/              seance-author.md, the author agent
│   └── settings/mcp.json    registers seance-mcp for the author side
├── .node-version            24
├── package.json             one package; "type": "module"; bin "seance" -> dist/ build of src/cli.ts
├── package-lock.json
├── tsconfig.json            emit only: src/**/*.ts -> dist/
├── tsconfig.check.json      noEmit; checks src/, test/ and web/ (checkJs)
├── render.yaml              Render web service
├── README.md                five-minute setup: run the relay, connect two agents, first review
├── LICENSE                  MIT
├── src/
│   ├── cli.ts               parse argv, call local actions, print, map errors to exit codes
│   ├── mcp.ts               stdio MCP server; tool schemas (zod); calls the same local actions
│   ├── core/                pure rules
│   │   ├── types.ts         session, records, actions, refusals
│   │   ├── reducer.ts       state transitions: join, add version, run, approve, gate check
│   │   ├── coverage.ts      isCovered(session, hash)
│   │   ├── status.ts        deriveStatus: with coverage.ts, the one place these are decided
│   │   ├── pairing.ts       pairing code normalisation
│   │   └── view.ts          session view for readers; strips tokens and pairing codes
│   ├── relay/               HTTP API and static file serving
│   │   ├── main.ts          read config, load recorded session, start server, handle SIGTERM
│   │   ├── config.ts        parse and validate environment variables
│   │   ├── server.ts        node:http server, routing table, security headers
│   │   ├── api.ts           JSON routes; validates input with schemas.ts
│   │   ├── store.ts         in-memory Map, expiry sweep; owns all mutation
│   │   ├── ids.ts           page IDs, tokens, pairing codes, constant-time compare
│   │   ├── schemas.ts       zod schemas for request bodies and the recorded session
│   │   ├── recorded.ts      load and check data/recorded-session.json
│   │   ├── rate-limit.ts    per-IP limiter for pairing-code redemption
│   │   └── static.ts        web/ at /, one data file; fixed types; no listing
│   └── local/               the author's and reviewer's machine
│       ├── git.ts           every git call: the pinned diff command, numstat, merge-base, checkout, apply
│       ├── relay-client.ts  fetch with timeouts; turns relay errors into messages
│       ├── session-file.ts  read and write .seance/session.json
│       ├── actions.ts       preview, share, join, fetch, run, approve, status, check, install-hook
│       ├── describe.ts      plain-text lines for each result, shared by the CLI and MCP
│       ├── refusal.ts       the two-part error
│       └── run-check.ts     run the reviewer's command with a timeout; keep the output tail
├── web/                     static pages, served as is
│   ├── hash.js              the change hash: the one implementation, no imports (hash.d.ts: its types)
│   ├── index.html           landing page: recorded session, "edit this diff" box
│   ├── session.html         session page shell
│   ├── css/site.css         the only stylesheet: tokens, layout, stamp states, dark variant
│   └── js/
│       ├── dom.js           small element builders using text nodes only
│       ├── view-model.js    pure functions: parse the view, rows, labels
│       ├── session-view.js  the shared renderer used by both pages
│       ├── receipt.js       session page: poll the view every 2 s, announce changes
│       ├── landing.js       landing page: load the recording, mount the edit box
│       └── edit-box.js      the "edit this diff" box
├── data/recorded-session.json   one real session as the relay showed it; read-only; no secrets
├── demo/                    reviewer.mcp.json; reset.sh rebuilds two clones in a temp dir
├── docs/kiro-runs/          the prompt and report of each build run, numbered
└── test/
    ├── vectors/hash.json           golden vectors
    ├── fixtures/                   sample sessions for the page and recording tests
    ├── helpers/                    temp git repos, relay on a random port, fake clock, arbitraries
    ├── hash.property.test.ts       any changed byte or base changes the hash; CRLF kept
    ├── coverage.property.test.ts   covered iff exact hash; no inheritance
    ├── status / reducer / pairing  *.property.test.ts: status order, roles and limits, one-time code
    ├── view, pages, http, parity   *.test.ts: public view, pages, headers, served hash.js equals source
    ├── recorded-session.test.ts    file validates, hashes recompute, no tokens or codes
    ├── git-pin.test.ts             identical diff bytes under hostile git config
    ├── gate.test.ts                off without session file, fails closed
    ├── push-gate-hook.test.ts      the Kiro hook script
    ├── review.test.ts, mcp.test.ts join, fetch, run, approve; the stdio server
    └── e2e.test.ts                 two stdio MCP clients through a full review round
```

`dist/` is build output and is git-ignored. `.seance/` (the session file) is git-ignored too, and
`share` refuses to run if it is not.

## Module boundaries

- `web/hash.js` imports nothing and uses only web-standard globals. `src/` imports it by relative path;
  the browser imports it as `/hash.js`. Nothing else computes a change hash.
- `src/core/` imports only itself and `web/hash.js`. No `node:`, no I/O. It receives the current time
  and random values as arguments. It is the only place that decides "covered" and the status.
- `src/relay/` imports `src/core/`, `node:` built-ins and `zod`. Never `src/local/`.
  - `store.ts` is the only module that holds or mutates session state.
  - Nothing outside `core/view.ts` builds an object that leaves the relay. Views never include tokens
    or pairing codes.
  - Only `ids.ts` touches `node:crypto` randomness. Only `config.ts` reads `process.env`.
  - `static.ts` serves from `web/` and `data/` in the package, never from `dist/`.
  - No `child_process`, no file writes on payload content.
- `src/local/` imports `node:` built-ins, `src/core/` and `web/hash.js`. No npm packages, never
  `src/relay/`. `child_process` appears only in `git.ts` and `run-check.ts`. `git.ts` also reads the
  `process.env` it needs to pass to git.
- `src/cli.ts` and `src/mcp.ts` hold no logic beyond input parsing and output formatting. `src/mcp.ts` is
  the only file that imports the MCP SDK.
- `web/js/` imports its own modules and `../hash.js`. Never `src/`. It holds no approval rules.
- `demo/` and `docs/` contain no secrets and are never imported by `src/`.

## File and code conventions

- One job per module. If a file needs "and" to describe it, split it.
- File names in kebab-case. Named exports only; no default exports.
- Imports in `src/` and `test/` use `.ts` extensions; `web/` uses real `.js` names.
- Errors carry two parts: what happened and what to do next. The CLI prints both and exits 1.
- No `any`. Unknown input is `unknown` until a `zod` schema narrows it.
- Tests sit in `test/`, named after the module or behaviour they cover. Property tests end in
  `.property.test.ts`.
- No secrets, keys, tokens or pairing codes in the repository, fixtures and the recorded session included.
- Kiro files stay under `.kiro/`. Specs are `.kiro/specs/<feature>/{requirements,design,tasks}.md`.
- Where a steering file and the spec disagree, the spec wins.
