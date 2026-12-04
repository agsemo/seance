# Séance

An approval should not outlive the code it approved, and Kiro will not push without a live one.

Séance is a push gate for two developers who each work with a coding agent. A reviewer's agent runs
the author's change in its own clone and approves one exact version. If one byte of the change
differs from the approved version, the approval no longer covers it and the push is refused.

This is the walking skeleton: the relay starts and answers `/healthz` and `/`. The rest is being built.

## Run the relay

Needs Node 24.

```sh
npm ci
npm run build
npm start          # http://localhost:8787, set PORT to change it
```

`npm run check` type-checks and runs the tests. Licence: MIT.
