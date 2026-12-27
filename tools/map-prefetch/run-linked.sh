#!/usr/bin/env bash
set -euo pipefail

base=3c69578dd95c831333c2233323794c10fb47e325
candidate_ref=73ae3d6a07cc140493945facb0d28035de79da9a
map_source=deps/v8/src/objects/ordered-hash-table.cc
stock_sha=fa3f79bacace3e54ad40485d9d3aa8563f25b4a35552d8a3d9be939852e633cb
candidate_sha=bf569bee3377ea4ebbe1a54535c43da44290dcb1e01dce237f13043be2ab6b6f
jobs=1
pairs=11
repo=.
results=

usage() {
  cat <<'HELP'
Usage: bash tools/map-prefetch/run-linked.sh [options]

Build and compare the pinned stock Node and gated candidate on Linux x64.
The repository must already contain both commits. The script uses a detached
temporary worktree and removes it afterward. It does not fetch or push.

  --repo PATH       Local Node Git repository (default: current directory)
  --jobs N          Make jobs (default: 1 to limit memory pressure)
  --pairs N         Paired benchmark rounds, 1 through 31 (default: 11)
  --output PATH     Empty result directory outside existing worktrees
                    (default: a new directory under TMPDIR)
  --help            Show this help

Set TMPDIR to a filesystem with room for a full Node build. Plan for roughly
10–15 GiB of free space, a modern supported C++ compiler, and an hour or more
depending on CPU, RAM and job count. Avoid a RAM-backed TMPDIR for the build.
Results contain logs, checksums, tests, and measurements. The temporary
binaries are removed along with the build tree.
HELP
}

fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

while (($#)); do
  case "$1" in
    --help|-h) usage; exit 0 ;;
    --repo|--jobs|--pairs|--output)
      (($# >= 2)) || fail "$1 requires a value"
      case "$1" in
        --repo) repo=$2 ;;
        --jobs) jobs=$2 ;;
        --pairs) pairs=$2 ;;
        --output) results=$2 ;;
      esac
      shift 2
      ;;
    *) fail "Unknown option: $1 (see --help)" ;;
  esac
done

[[ $jobs =~ ^[1-9][0-9]*$ ]] || fail "--jobs must be a positive integer"
[[ $pairs =~ ^([1-9]|[12][0-9]|3[01])$ ]] || fail "--pairs must be in 1..31"
[[ $(uname -s) == Linux && $(uname -m) == x86_64 ]] || fail "Use Linux x64 for this comparison"
for command in git make gcc g++ python3 sha256sum realpath; do
  command -v "$command" > /dev/null || fail "Missing command: $command"
done

harness=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
repo=$(realpath -- "$repo")
git -C "$repo" cat-file -e "$base^{commit}" 2>/dev/null ||
  fail "The local repository is missing stock commit $base"
candidate=$(git -C "$repo" rev-parse --verify "$candidate_ref^{commit}" 2>/dev/null) ||
  fail "The local repository is missing candidate commit $candidate_ref"
[[ $(git -C "$repo" rev-parse "$candidate^") == "$base" ]] ||
  fail "The candidate must be directly based on $base"

tmp_root=$(realpath -- "${TMPDIR:-/tmp}")
if [[ -n $results ]]; then
  results=$(realpath -m -- "$results")
fi
# Keep both the build and result directories out of every existing worktree.
while IFS= read -r -d '' entry; do
  [[ $entry == 'worktree '* ]] || continue
  checkout=$(realpath -- "${entry#worktree }")
  if [[ ( -n $results && ( $results == "$checkout" || $results == "$checkout/"* ) ) ||
        $tmp_root == "$checkout" || $tmp_root == "$checkout/"* ]]; then
    fail "TMPDIR and the output directory must be outside existing worktrees"
  fi
done < <(git -C "$repo" worktree list --porcelain -z)
if [[ -z $results ]]; then
  results=$(mktemp -d "$tmp_root/node-map-results.XXXXXXXX")
fi
mkdir -p -- "$results"
if [[ -n $(find "$results" -mindepth 1 -maxdepth 1 -print -quit) ]]; then
  fail "Results directory is not empty: $results"
fi

scratch=$(mktemp -d "$tmp_root/node-map-linked.XXXXXXXX")
worktree="$scratch/worktree"
cleanup() {
  local status=$?
  trap - EXIT
  cd -- "$tmp_root" || exit 1
  if [[ -f $worktree/.git ]]; then
    if ! git -C "$repo" worktree remove --force "$worktree"; then
      printf 'Build worktree remains at %s\n' "$worktree" >&2
      exit 1
    fi
  fi
  rm -f -- "$scratch/node-stock" "$scratch/candidate.cc"
  if ! rmdir -- "$scratch"; then
    printf 'Temporary directory remains at %s\n' "$scratch" >&2
    if ((status == 0)); then status=1; fi
  fi
  printf 'Results: %s\n' "$results"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

git -C "$repo" show "$candidate:$map_source" > "$scratch/candidate.cc"
printf '%s  %s\n' "$candidate_sha" "$scratch/candidate.cc" | sha256sum -c
git -C "$repo" diff "$base" "$candidate" -- "$map_source" > "$results/gated-dispatch.patch"
printf 'stock %s\ngated %s\n' "$base" "$candidate" > "$results/revisions.txt"
printf 'Results: %s\nBuild: %s\n' "$results" "$worktree"
git -C "$repo" worktree add --detach "$worktree" "$base"
cd -- "$worktree"
export LC_ALL=C

[[ $(git rev-parse HEAD) == "$base" ]] || fail "Unexpected stock checkout"
printf '%s  %s\n' "$stock_sha" "$map_source" | sha256sum -c | tee "$results/stock-source.log"
{
  uname -a
  gcc --version
  g++ --version
  df -h "$worktree"
  free -h
} > "$results/runner.txt"
./configure --without-npm 2>&1 | tee "$results/configure.log"

build() {
  local variant=$1
  printf 'Building %s with %s make job(s)\n' "$variant" "$jobs"
  if ! python3 - "$jobs" "$results/build-$variant.time" \
      > "$results/build-$variant.log" 2>&1 <<'PY'
import json
import resource
import subprocess
import sys
import time
from pathlib import Path

start = time.monotonic()
completed = subprocess.run(["make", "-j" + sys.argv[1], "CFLAGS=-g0", "CXXFLAGS=-g0"])
usage = resource.getrusage(resource.RUSAGE_CHILDREN)
Path(sys.argv[2]).write_text(json.dumps({
    "wall_seconds": time.monotonic() - start,
    "child_user_seconds": usage.ru_utime,
    "child_system_seconds": usage.ru_stime,
    "peak_child_rss_kib": usage.ru_maxrss,
    "exit_code": completed.returncode,
}) + "\n", encoding="utf-8")
sys.exit(completed.returncode)
PY
  then
    tail -80 "$results/build-$variant.log" >&2
    fail "Failed to build $variant Node"
  fi
  find out/Release -type f -name '*.o' -print0 | sort -z |
    xargs -0 -r sha256sum > "$results/objects-$variant.sha256"
}

build stock
cp out/Release/node "$scratch/node-stock"
cp "$scratch/candidate.cc" "$map_source"
printf '%s  %s\n' "$candidate_sha" "$map_source" | sha256sum -c | tee "$results/gated-source.log"
touch "$map_source"
build gated
python3 "$harness/verify-objects.py" "$results" | tee "$results/changed-objects.txt"
if cmp -s "$scratch/node-stock" out/Release/node; then
  fail "The gated executable is byte-identical to stock"
fi
sha256sum "$scratch/node-stock" out/Release/node > "$results/binaries.sha256"

export V8_MJSUNIT_DIR="$worktree/deps/v8/test/mjsunit"
for variant in stock gated; do
  node="$scratch/node-stock"
  if [[ $variant == gated ]]; then node="$worktree/out/Release/node"; fi
  {
    "$node" --version
    "$node" --expose-gc "$harness/growth-test.cjs"
    "$node" --allow-natives-syntax --expose-gc "$harness/run-v8-tests.cjs"
  } 2>&1 | tee "$results/test-$variant.log"
done

python3 "$harness/run.py" "$scratch/node-stock" "$worktree/out/Release/node" "$results" --pairs "$pairs"
