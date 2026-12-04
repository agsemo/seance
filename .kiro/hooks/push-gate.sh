#!/usr/bin/env bash
# Push gate for Kiro: a PreToolUse hook that refuses `git push` unless `seance check` passes.
#
# Input:  one JSON event on standard input (Kiro PreToolUse).
# Output: exit 0 lets the tool call through (for a push, with the gate's result on standard error).
#         exit 2 denies it; the text on standard error is shown to the agent.
#
# What it does:
#   - Not a shell call, or a shell command without `git push` as a command: exit 0.
#   - Otherwise runs the gate from the repository root and passes the result on:
#     the gate exits 0 -> exit 0 with the gate's one-line result on standard error;
#     anything else -> exit 2 with the gate's own message. A call that is not a push prints nothing.
#   - Malformed input, a missing `node`, or a missing build also deny, with the next step.
#
# Environment:
#   SEANCE_GATE_CMD  Path of an executable to run instead of `node dist/cli.js`. It is called
#                    as `"$SEANCE_GATE_CMD" check`. Tests use it to stub the gate; leave it
#                    unset in real use.
#
# Limits: the command is read as words, not run through a shell. A quoted `git push` inside an
# `echo` counts as a push (the gate then runs; it passes when no session is open). A push hidden
# behind a git alias, a script or an `eval` of built text is not seen. The git pre-push hook
# (`seance install-hook`) is the second line.

set -u

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P) || {
  echo "Push gate could not find the repository root. Run seance check by hand before pushing." >&2
  exit 2
}

if ! command -v node >/dev/null 2>&1; then
  echo "Push gate needs Node.js and could not find it. Install Node 24 or newer, then try the push again." >&2
  exit 2
fi

# The Node program that reads the event. It prints "pass" when the call is not a push, "gate" when
# it is one and "bad" when the event is unreadable. (A function, because the macOS bash 3.2 cannot
# parse a heredoc inside $( ).)
classifier() {
  cat <<'JS'
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);

const shellTools = new Set(["execute_bash", "shell", "bash", "execute_shell"]);
// Options of git that take their value as the next word.
const optionsWithValue = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env", "--exec-path"]);

function words(command) {
  return command
    .replace(/\$\(/g, " ; ")
    .replace(/[;&|(){}`\n\r]/g, " ; ")
    .split(/\s+/)
    .map((word) => word.replace(/^["']+|["']+$/g, ""))
    .filter((word) => word !== "");
}

function isGitPush(command) {
  const list = words(command);
  for (let i = 0; i < list.length; i += 1) {
    const name = (list[i] ?? "").split("/").pop();
    if (name !== "git") continue;
    let j = i + 1;
    while (j < list.length) {
      const word = list[j] ?? "";
      if (word === ";") break;
      if (!word.startsWith("-")) {
        if (word === "push") return true;
        break;
      }
      j += optionsWithValue.has(word) ? 2 : 1;
    }
  }
  return false;
}

let event;
try {
  event = JSON.parse(Buffer.concat(chunks).toString("utf8"));
} catch {
  console.log("bad");
  process.exit(0);
}
if (event === null || typeof event !== "object" || Array.isArray(event)) {
  console.log("bad");
  process.exit(0);
}
if (!shellTools.has(event.tool_name)) {
  console.log("pass");
  process.exit(0);
}
const command = event.tool_input?.command;
if (typeof command !== "string") {
  console.log("bad");
  process.exit(0);
}
console.log(isGitPush(command) ? "gate" : "pass");
JS
}

program=$(classifier)
verdict=$(node --input-type=module -e "$program" 2>/dev/null) || verdict="bad"

case "$verdict" in
  pass)
    exit 0
    ;;
  gate) ;;
  *)
    echo "Push gate could not read the tool event, so it cannot tell whether this is a push. Run seance check by hand, then try again." >&2
    exit 2
    ;;
esac

cd "$root" || exit 2

if [ -n "${SEANCE_GATE_CMD:-}" ]; then
  gate=("$SEANCE_GATE_CMD" check)
else
  if [ ! -f dist/cli.js ]; then
    echo "Push blocked. The seance command line is not built (dist/cli.js is missing). Run npm run build, then try the push again." >&2
    exit 2
  fi
  gate=(node dist/cli.js check)
fi

output=$("${gate[@]}" 2>&1 </dev/null)
code=$?

if [ "$code" -eq 0 ]; then
  # Say why the push may go ahead, so the agent and the terminal can show it.
  if [ -z "$output" ]; then
    output="Push allowed. seance check exited 0."
  fi
  printf '%s\n' "$output" >&2
  exit 0
fi

if [ -z "$output" ]; then
  output="Push blocked. seance check exited with code $code and printed nothing. Run npm run build, then seance check, to see why."
fi
printf '%s\n' "$output" >&2
exit 2
