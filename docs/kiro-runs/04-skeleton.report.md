# Run 04 report: walking skeleton

## Result

`npm run build`, `npm test`, `npm run check` and `npm start` all work on an empty test set. The relay was started, `/healthz` and `/` were requested, and the relay was stopped (SIGTERM, process gone, port 8787 free).

## Files written

`package.json`, `package-lock.json`, `tsconfig.json`, `tsconfig.check.json`, `render.yaml`, `LICENSE`, `.gitignore`, `.node-version`, `README.md` (21 lines), `src/relay/main.ts`, `web/index.html`, and this report. Nothing under `.kiro/` was touched. No git command that changes state was run. There are no shell scripts, so shellcheck had nothing to check.

## Dependencies (exact versions, pinned)

| Kind | Package | Version |
|---|---|---|
| runtime | `@modelcontextprotocol/sdk` | 1.32.2 |
| runtime | `zod` | 4.6.7 (the SDK accepts `^3.25 \|\| ^4.0`) |
| dev | `typescript` | 7.0.2 |
| dev | `fast-check` | 4.11.0 |
| dev | `@types/node` | 24.19.4 |

`@types/node` is the 24.x line, not the newest (26.x), because the runtime is Node 24 and the types should describe it. Nothing else is installed.

## Scripts

| Script | Command |
|---|---|
| `build` | `tsc -p tsconfig.json` (emit only) |
| `start` | `node dist/relay/main.js` |
| `dev` | `node --watch src/relay/main.ts` |
| `typecheck` | `tsc -p tsconfig.check.json` |
| `test` | `node --test "test/**/*.test.ts"` |
| `check` | `npm run typecheck && npm test` |

The test glob matches every `*.test.ts` under `test/` at any depth, which includes `*.property.test.ts`. Helpers such as `test/helpers/*.ts` do not match, so they are not run as tests. An empty match exits 0. If the design puts tests outside `test/`, the glob needs one more pattern.

## Decisions other agents need to know

1. **Output layout is `dist/<file>.js`, not `dist/src/...`.** `tsconfig.json` has `rootDir: "src"`, so `src/mcp.ts` builds to `dist/mcp.js` and `src/cli.ts` to `dist/cli.js`, as R4.9 requires. `package.json` has `bin.seance = dist/cli.js`, which does not exist until `src/cli.ts` does.
2. **`web/hash.js` is imported by relative path and stays in place at runtime.** From `src/core/` and from `dist/core/` the path `../../web/hash.js` points at the same file, so source runs and built runs both work. The requirements put the file at `web/hash.js`, not `web/js/hash.js`.
3. **`build` does not type-check; `typecheck` does.** The build config cannot type `web/hash.js` because that file is outside `rootDir`. I tried `allowJs` (fails with TS5055/TS6059) and project references (fails while `web/hash.js` does not exist yet, TS18003). So `tsconfig.json` sets `noCheck: true` and only emits. `tsconfig.check.json` extends it with `noCheck: false`, `noEmit`, `allowJs`, `checkJs` and `lib: ["es2023", "dom"]`, and covers `src/**/*.ts`, `test/**/*.ts` and `web/**/*.js`. All strict flags from the tech steering are set in both. Render's build therefore does not fail on type errors. `npm run check` is the type gate.
4. **Compiler flags.** `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `erasableSyntaxOnly`, `verbatimModuleSyntax`, `rewriteRelativeImportExtensions`. Relative imports use `.ts` extensions in `src/` and `test/`. This was verified with a scratch test importing a `.ts` file, through both `node --test` and `tsc`.
5. **`web/**/*.js` imports of an absolute URL such as `/js/hash.js` will not resolve for `tsc`.** The requirements put the module at `web/hash.js`, so pages can import it relative to the page. If a page needs the absolute form, `tsconfig.check.json` needs a `paths` entry.
6. **`src/relay/main.ts` is a minimal entry.** It reads `process.env["PORT"]` itself, which the structure steering assigns to `config.ts`. Move that when `config.ts` exists. It sets the three security headers from the tech steering on every response. It answers only GET and HEAD. It logs one JSON line at start. SIGTERM and SIGINT close the server.
7. `render.yaml` sets only what the task listed (free plan, Node, build, start, health check). Render picks up Node 24 from `.node-version`.
8. `private: true` is set in `package.json` to prevent an accidental `npm publish`.

## Evidence

Started with `npm start`; log line: `{"event":"listening","port":8787,"version":"0.1.0"}`.

`GET /healthz`

```
HTTP/1.1 200 OK
Content-Security-Policy: default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'
Referrer-Policy: no-referrer
X-Content-Type-Options: nosniff
Content-Type: application/json; charset=utf-8
Content-Length: 29

{"ok":true,"version":"0.1.0"}
```

`GET /`

```
HTTP/1.1 200 OK
Content-Security-Policy: default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'
Referrer-Policy: no-referrer
X-Content-Type-Options: nosniff
Content-Type: text/html; charset=utf-8
Content-Length: 296

<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Séance</title>
</head>
<body>
  <main>
    <h1>Séance</h1>
    <p>An approval should not outlive the code it approved.</p>
  </main>
</body>
</html>
```

Other checks:

- `GET /nope` returns 404.
- `PORT=abc node src/relay/main.ts` exits 1 and prints what to change.
- `PORT=9123 node src/relay/main.ts` (running the source directly) serves `/healthz`.
- `npm ci --dry-run` succeeds against the lockfile.
- `.kiro` and `docs` are not ignored by `.gitignore`.
- The relay processes were stopped. `pgrep` finds none and nothing listens on 8787.

## Not done

- Scratch directories in `/tmp` (`exp2-*`, `exp3-*`, `glob`) were left behind. A `rm -rf` on a scratch directory was denied by a permission rule, and I did not work around it. They hold no project files.
