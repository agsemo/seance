#!/usr/bin/env bash
# Rebuild the two demo clones: an author and a reviewer, both at this repository's current HEAD.
#
# Usage: demo/reset.sh <target-dir>
#
# Creates, inside <target-dir>:
#   author/    a clone with its own bare "origin" (author-origin.git), so a push has somewhere to go
#   reviewer/  a clone with its own bare "origin" (reviewer-origin.git)
# The two clones share no remote and no files. They meet only through the relay.
# Each clone has a branch `main` at this repository's HEAD, `npm ci` and `npm run build` done,
# and no `.seance/` directory.
#
# Only commits are cloned. Uncommitted changes in this repository are not in the clones.
#
# Safety: the script writes a marker file (.seance-demo) into <target-dir> when it creates it.
# A <target-dir> that already exists without that marker is refused and left untouched. Run
# again on a directory the script made and it replaces author/, reviewer/ and the two bare
# origins, and nothing else.

set -euo pipefail

marker=".seance-demo"

fail() {
  echo "$1" >&2
  exit 1
}

if [ "$#" -ne 1 ] || [ -z "$1" ]; then
  fail "Usage: demo/reset.sh <target-dir>. Pass the directory to build the two clones in; it must not exist yet, or must have been created by this script."
fi

repo=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)
head=$(git -C "$repo" rev-parse --verify HEAD) ||
  fail "This repository has no commit to clone. Commit first, then run demo/reset.sh again."

target_arg=$1
if [ -e "$target_arg" ] || [ -L "$target_arg" ]; then
  if [ ! -d "$target_arg" ] || [ -L "$target_arg" ] || [ ! -f "$target_arg/$marker" ]; then
    fail "$target_arg already exists and was not created by demo/reset.sh, so it was left alone. Pass a directory that does not exist, for example /tmp/seance-demo."
  fi
else
  mkdir -p "$target_arg"
  printf 'Created by demo/reset.sh. It may replace author/, reviewer/ and the two *-origin.git directories here.\n' >"$target_arg/$marker"
fi
target=$(cd "$target_arg" && pwd -P)

for role in author reviewer; do
  rm -rf "${target:?}/$role" "${target:?}/$role-origin.git"
done

for role in author reviewer; do
  origin="$target/$role-origin.git"
  clone="$target/$role"
  echo "Building $role clone at $clone"
  git clone --quiet --bare --no-hardlinks "$repo" "$origin"
  git --git-dir="$origin" update-ref refs/heads/main "$head"
  git --git-dir="$origin" symbolic-ref HEAD refs/heads/main
  git clone --quiet --no-hardlinks "$origin" "$clone"
  rm -rf "${clone:?}/.seance"
  (
    cd "$clone"
    npm ci --no-audit --no-fund --loglevel=error
    npm run --silent build
  ) || fail "Building the $role clone failed. Read the npm output above, fix it, then run demo/reset.sh $target_arg again."
  rm -rf "${clone:?}/.seance"
done

cat <<EOF

Two clones are ready at commit ${head:0:12}:
  author:   $target/author
  reviewer: $target/reviewer

Next: start the relay (npm start in this repository), open the author clone in Kiro with
the seance-author agent, and open the reviewer clone in the reviewer's agent with
demo/reviewer.mcp.json.
EOF
