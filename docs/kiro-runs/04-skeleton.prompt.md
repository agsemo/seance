You are the first Kiro agent building this project. Read `.kiro/steering/` and `.kiro/specs/push-gate/requirements.md` first. Another agent is still writing `design.md` and `tasks.md` in the same spec folder: do not wait for them and do not edit anything under `.kiro/`. Where a steering file and the requirements disagree, the requirements win.

Rules:

- Create or edit only the files you own, listed below.
- Never run `git commit`, `git checkout`, `git stash`, `git reset`, `git clean` or `git push`. Commits are made after review.
- No placeholder code and no TODO left behind. Shell scripts must pass `shellcheck --severity=warning`.

## Your task: the walking skeleton (the first task in tasks.md)

You are the first agent and you run alone, so you may install dependencies.

You own: `package.json`, `package-lock.json`, `tsconfig.json` and any tsconfig variant, `render.yaml`, `LICENSE`, `.gitignore`, `.node-version`, `README.md` (a stub of at most 25 lines), the minimal relay entry file `src/relay/main.ts`, and a placeholder `web/index.html`.

- Install exactly the runtime and dev dependencies the requirements allow, at current versions. Nothing else.
- `npm run build`, `npm test`, `npm run check` and `npm start` must all work now, on an empty test set, and keep working as other agents add files under `src/`, `web/` and `test/`. Choose the test command so that it picks up every test file the design names without being edited again.
- `npm start` runs the relay on `PORT` (default 8787). `/healthz` answers 200 with JSON holding the package version. `/` serves `web/index.html`.
- `render.yaml`: one free web service, Node, build `npm ci && npm run build`, start `npm start`, health check path `/healthz`.
- `LICENSE` is the unmodified MIT text, copyright 2026 "Séance contributors".
- `.gitignore`: `node_modules/`, `dist/`, `.seance/`. Never ignore `.kiro`.
- Start the relay, request `/healthz` and `/`, and include both responses in your report. Stop the relay before you finish.

## When you are done

1. Write your report to `docs/kiro-runs/04-skeleton.report.md` (you own this file too).
2. Then, as your very last action, run this shell command exactly: `echo 0 > <private-run-markers>/04-skeleton.done`
