#!/usr/bin/env bash
set -euo pipefail

readonly base_commit=c756b942166d24a001cc3a7842adce1e022356ac

usage() {
    cat <<'EOF'
Usage: validate.sh [--check] NODE_GIT_REPO BUNDLE_DIR NEW_OUTPUT_DIR

Build pinned Node.js main and the patched candidate, run make test on both,
and benchmark both default-snapshot Release builds.

Required environment:
  BENCH_NPM_ROOT      npm package root with node_modules/@npmcli/arborist
  BENCH_PDF_LIB_ROOT  pdf-lib package root with its dependencies installed

Optional environment:
  PATCH_FILE         patch path, relative to the bundle or absolute
  BUILD_JOBS         Ninja job limit (default: up to four available CPUs)
  TEST_JOBS          test.py job limit (default: BUILD_JOBS)
  BENCH_CPU          CPU in this process's affinity mask (default: 5 if allowed)
  CONTROL_BLOCKS     blocked repetitions per ordinary-import case (default: 36)

--check validates inputs and affinity without creating the worktree or building.
EOF
}

die() {
    printf 'Error: %s\n' "$*" >&2
    exit 1
}

check_only=false
case "${1-}" in
    --help|-h) usage; exit 0 ;;
    --check) check_only=true; shift ;;
esac
if (( $# != 3 )); then
    usage >&2
    exit 2
fi

[[ $(uname -s) == Linux ]] || die "Linux is required."
for command in git make "${NINJA:-ninja}" python3 realpath sha256sum taskset nproc; do
    command -v "$command" >/dev/null || die "Missing command: $command"
done

repo=$(realpath -e -- "$1") || die "Node Git repository does not exist: $1"
bundle=$(realpath -e -- "$2") || die "Validation bundle does not exist: $2"
output=$(realpath -m -- "$3")
[[ ! -e "$output" && ! -L "$output" && ! -L "$3" ]] ||
    die "Choose a new output directory: $output"
git -C "$repo" cat-file -e "$base_commit^{commit}" 2>/dev/null ||
    die "The Node repository must contain commit $base_commit."
git -C "$repo" cat-file -e "$base_commit:configure" 2>/dev/null ||
    die "The pinned revision is missing Node's configure script."

patch_path=${PATCH_FILE:-Node-clearCache.patch}
if [[ $patch_path != /* ]]; then patch_path=$bundle/$patch_path; fi
[[ -r "$patch_path" ]] || die "Missing patch: $patch_path"

for file in results.py linked/measure.py linked/control.py \
    bench/generate.cjs bench/hot.cjs bench/mixed.cjs bench/real.cjs bench/run.cjs \
    tests/load-cache-edge-cases.mjs tests/state-machine.cjs; do
    [[ -r "$bundle/$file" ]] || die "Missing bundle file: $file"
done

: "${BENCH_NPM_ROOT:?Set BENCH_NPM_ROOT to the npm package root.}"
: "${BENCH_PDF_LIB_ROOT:?Set BENCH_PDF_LIB_ROOT to the pdf-lib package root.}"
BENCH_NPM_ROOT=$(realpath -e -- "$BENCH_NPM_ROOT")
BENCH_PDF_LIB_ROOT=$(realpath -e -- "$BENCH_PDF_LIB_ROOT")
export BENCH_NPM_ROOT BENCH_PDF_LIB_ROOT
for package in "$BENCH_NPM_ROOT" "$BENCH_NPM_ROOT/node_modules/@npmcli/arborist" "$BENCH_PDF_LIB_ROOT"; do
    [[ -r "$package/package.json" ]] || die "Missing package.json under $package"
done

available_jobs=$(nproc)
default_jobs=$(( available_jobs < 4 ? available_jobs : 4 ))
build_jobs=${BUILD_JOBS:-$default_jobs}
test_jobs=${TEST_JOBS:-$build_jobs}
control_blocks=${CONTROL_BLOCKS:-36}
for value in "$build_jobs" "$test_jobs" "$control_blocks"; do
    [[ $value =~ ^[1-9][0-9]*$ ]] || die "Job and block counts must be positive integers."
done
(( control_blocks >= 2 )) || die "CONTROL_BLOCKS must be at least two."
bench_cpu=$(python3 - "${BENCH_CPU-}" <<'PY'
import os
import sys

allowed = os.sched_getaffinity(0)
try:
    cpu = int(sys.argv[1]) if sys.argv[1] else (5 if 5 in allowed else min(allowed))
except ValueError:
    sys.exit("BENCH_CPU must be a CPU number.")
if cpu not in allowed:
    sys.exit(f"CPU {cpu} is outside the allowed affinity mask.")
print(cpu)
PY
)
taskset -c "$bench_cpu" true

if "$check_only"; then
    printf 'Preflight passed for %s\nBuild jobs %s, test jobs %s, benchmark CPU %s, control blocks %s\n' \
        "$base_commit" "$build_jobs" "$test_jobs" "$bench_cpu" "$control_blocks"
    exit 0
fi

unset NODE NODE_OPTIONS NODE_PATH NODE_USE_ENV_PROXY NODE_V8_COVERAGE NODE_COMPILE_CACHE
unset NODE_DEBUG NODE_DEBUG_NATIVE OUT_NODE BUILDTYPE MAKEFLAGS GNUMAKEFLAGS MAKEOVERRIDES MFLAGS
unset NINJA_ARGS JS_SUITES NATIVE_SUITES CI_SKIP_TESTS TEST_CI_ARGS GTEST_FILTER
mkdir -- "$output"
source_tree=$output/source
lab=$output/benchmark
logs=$output/logs
mkdir -- "$lab" "$logs" "$lab/bench" "$lab/linked" "$lab/linked/upstream" "$lab/linked/candidate"
cp -- "$bundle"/bench/*.cjs "$lab/bench/"
cp -- "$bundle/linked/measure.py" "$bundle/linked/control.py" "$lab/linked/"
cp -- "$bundle/results.py" "$lab/"
cp -- "$patch_path" "$output/applied.patch"
status_file=$output/status.tsv
printf 'stage\texit_status\n' > "$status_file"

run_stage() {
    local stage=$1 logfile=$2 status=0
    shift 2
    printf '%s  %s (%s)\n' "$(date -u +'%FT%TZ')" "$stage" "$logfile" >&2
    "$@" > "$logfile" 2>&1 || status=$?
    printf '%s\t%s\n' "$stage" "$status" >> "$status_file"
    if (( status != 0 )); then
        printf '%s exited %s\n' "$stage" "$status" >&2
        tail -30 "$logfile" >&2
    fi
    return "$status"
}

in_source() {
    (cd "$source_tree" && "$@")
}

in_lab() {
    (cd "$lab" && "$@")
}

{
    printf 'Patch: %s\n' "$patch_path"
    printf 'Pinned main: %s\nBuild jobs: %s\nTest jobs: %s\nBenchmark CPU: %s\nControl blocks: %s\n' \
        "$base_commit" "$build_jobs" "$test_jobs" "$bench_cpu" "$control_blocks"
    uname -a
    python3 --version
    "${NINJA:-ninja}" --version
    if command -v lscpu >/dev/null; then lscpu; fi
    python3 - "$BENCH_NPM_ROOT" "$BENCH_NPM_ROOT/node_modules/@npmcli/arborist" "$BENCH_PDF_LIB_ROOT" <<'PY'
import json
from pathlib import Path
import sys

for directory in sys.argv[1:]:
    path = Path(directory) / "package.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    print(f'{data["name"]} {data["version"]}: {path.parent}')
PY
} > "$output/environment.txt"

run_stage worktree "$logs/worktree.log" git -C "$repo" worktree add --detach "$source_tree" "$base_commit"
run_stage patch-check "$logs/patch-check.log" in_source git apply --check --index "$output/applied.patch"
run_stage configure "$logs/configure.log" in_source ./configure --ninja
cp -- "$source_tree/config.gypi" "$output/"
test_status=0

cat > "$lab/probe.cjs" <<'JS'
'use strict';

const assert = require('node:assert/strict');
const { isMainThread, Worker, workerData } = require('node:worker_threads');
const { internalBinding } = require('internal/test/binding');
const { LoadCache } = require('internal/modules/esm/module_map');
const { clearCache } = require('node:module');

const [variant, expected] = isMainThread ? process.argv.slice(2) : workerData;
assert(['upstream', 'candidate'].includes(variant));
assert(process.config.variables.node_use_node_snapshot);
const builtins = [...internalBinding('builtins').getCacheUsage().compiledInSnapshot];
assert(builtins.includes('internal/streams/readable'));
const deleteAll = LoadCache.prototype.deleteAll.toString();
const loader = deleteAll.includes('loadCacheClearState') ? 'lazy-weakmap' :
  deleteAll.includes('#urlsByFilename') ? 'private-fields' : 'upstream';
assert.equal(loader, expected);
assert.equal(clearCache.toString().includes('deleteLoadCacheEntries('), variant === 'upstream');
console.log(JSON.stringify({
  variant,
  thread: isMainThread ? 'main' : 'worker',
  compiledInSnapshot: builtins.length,
  loader,
  version: process.version,
  versions: process.versions,
}));
if (isMainThread) new Worker(__filename, { workerData: [variant, expected] });
JS

build_variant() {
    local variant=$1 loader=$2
    run_stage "build-$variant" "$logs/build-$variant.log" in_source make "JOBS=$build_jobs" all
    cp -p -- "$source_tree/out/Release/node" "$lab/linked/$variant/node"
    run_stage "probe-$variant" "$logs/probe-$variant.jsonl" \
        "$lab/linked/$variant/node" --no-warnings --expose-internals "$lab/probe.cjs" "$variant" "$loader"
}

run_tests() {
    local variant=$1
    local tap=out/clear-cache-validation.tap status=0
    if ! run_stage "test-$variant" "$logs/test-$variant.log" in_source \
        make -j1 "JOBS=$test_jobs" "TEST_CI_ARGS=-p tap --logfile $tap" test; then
        status=1
        if [[ ! -e "$source_tree/$tap" ]]; then
            # make test stops on its first error. Collect later stages separately.
            run_stage "retry-tooltest-$variant" "$logs/retry-tooltest-$variant.log" \
                in_source make -j1 "JOBS=$test_jobs" tooltest || :
            run_stage "retry-cctest-$variant" "$logs/retry-cctest-$variant.log" \
                in_source make -j1 "JOBS=$test_jobs" cctest || :
            run_stage "retry-jstest-$variant" "$logs/retry-jstest-$variant.log" \
                in_source make -k -j1 "JOBS=$test_jobs" "TEST_CI_ARGS=-p tap --logfile $tap" jstest || :
            if [[ ! -e "$source_tree/$tap" ]]; then
                run_stage "default-js-$variant" "$logs/default-js-$variant.log" in_source \
                    python3 tools/test.py -j "$test_jobs" --mode=release -p tap --logfile "$tap" default || :
            fi
        fi
    fi
    if [[ -f "$source_tree/$tap" ]]; then
        mv -- "$source_tree/$tap" "$logs/test-$variant.tap"
    else
        printf 'No TAP file produced for %s. See the per-stage logs.\n' "$variant" >&2
        status=1
    fi
    # The test target must have used the same build subsequently benchmarked.
    if ! cmp -s -- "$source_tree/out/Release/node" "$lab/linked/$variant/node"; then
        die "make test rebuilt a different $variant executable."
    fi
    return "$status"
}

build_variant upstream upstream
run_tests upstream || test_status=1
run_stage verify-upstream-source "$logs/verify-upstream-source.log" in_source git diff --exit-code HEAD --
run_stage patch "$logs/patch.log" in_source git apply --index "$output/applied.patch"
run_stage patch-files "$logs/patch-files.log" in_source git diff --cached --stat
candidate_loader=private-fields
if grep -q '^let loadCacheClearState;' "$source_tree/lib/internal/modules/esm/module_map.js"; then
    candidate_loader=lazy-weakmap
fi
build_variant candidate "$candidate_loader"
run_tests candidate || test_status=1
run_stage verify-candidate-source "$logs/verify-candidate-source.log" in_source git diff --exit-code --
if cmp -s -- "$lab/linked/upstream/node" "$lab/linked/candidate/node"; then
    die "The two node executables are identical."
fi

for variant in upstream candidate; do
    run_stage "edge-cases-$variant" "$logs/edge-cases-$variant.log" "$lab/linked/$variant/node" \
        --no-warnings "$bundle/tests/load-cache-edge-cases.mjs" || test_status=1
done
run_stage state-machine-candidate "$logs/state-machine-candidate.log" "$lab/linked/candidate/node" \
    --no-warnings --expose-internals "$bundle/tests/state-machine.cjs" || test_status=1
(
    cd "$output"
    sha256sum applied.patch benchmark/linked/upstream/node benchmark/linked/candidate/node > SHA256SUMS
)

run_stage generate-benchmark-graphs "$logs/generate-benchmark-graphs.log" in_lab \
    ./linked/upstream/node bench/generate.cjs 256 512 1024
run_stage paired-benchmarks "$logs/paired-benchmarks.log" in_lab \
    python3 linked/measure.py --cpu "$bench_cpu" --raw "$output/pairs.jsonl"
run_stage paired-summary "$output/pairs-summary.txt" in_lab python3 results.py "$output/pairs.jsonl"

# Preserve a clean JSON summary on stdout and progress or errors in the log.
control_status=0
in_lab python3 linked/control.py --blocks "$control_blocks" --cpu "$bench_cpu" \
    --raw "$output/control.jsonl" > "$output/control-summary.json" 2> "$logs/control.log" ||
    control_status=$?
printf 'blocked-benchmarks\t%s\n' "$control_status" >> "$status_file"
if (( control_status != 0 )); then tail -30 "$logs/control.log" >&2; fi
printf 'Results: %s\n' "$output"
if (( test_status != 0 || control_status != 0 )); then exit 1; fi
