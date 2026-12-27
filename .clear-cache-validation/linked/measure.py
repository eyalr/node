#!/usr/bin/env python3
"""Run the reload and ordinary-import benchmarks in randomized pairs."""

import argparse
import json
import os
from pathlib import Path
import random
import subprocess
import sys


LAB = Path(__file__).resolve().parents[1]
CASES = (
    ("cjs cold 1", 21),
    ("real cold 1", 21),
    ("esm cold 1 512", 25),
    ("hot esm 40000 256", 25),
    ("hot cjs 800000", 25),
    ("real full 5", 9),
    ("esm full 1 1024", 9),
    ("mixed full 1", 9),
)
VARIANTS = (("upstream", "main"), ("candidate", "chosen"))


def parse_args():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cpu", type=int, default=os.getenv("BENCH_CPU"),
                        help="CPU affinity; defaults to BENCH_CPU or an available CPU")
    parser.add_argument("--raw", type=Path, default=LAB / "linked/pairs.jsonl",
                        help="new file for raw observations, in JSON Lines")
    args = parser.parse_args()
    allowed = os.sched_getaffinity(0)
    if args.cpu is None:
        args.cpu = 5 if 5 in allowed else min(allowed)
    if args.cpu not in allowed:
        parser.error(f"CPU {args.cpu} is outside the allowed affinity mask")
    return args


def case_command(case):
    driver, *arguments = case.split()
    if driver == "hot":
        return ["bench/hot.cjs", *arguments]
    if driver == "real":
        return ["--expose-internals", "bench/real.cjs", *arguments]
    if driver == "mixed":
        return ["bench/mixed.cjs", "cjs", *arguments]
    return ["bench/run.cjs", driver, *arguments]


def main():
    args = parse_args()
    schedule = [(case, pair) for case, count in CASES for pair in range(count)]
    random.Random(343).shuffle(schedule)
    env = dict(os.environ, UV_THREADPOOL_SIZE="1")
    for name in ("NODE_USE_ENV_PROXY", "NODE_OPTIONS"):
        env.pop(name, None)

    with args.raw.open("x", encoding="utf-8") as out:
        for step, (case, pair) in enumerate(schedule, 1):
            print(f"[{step}/{len(schedule)}] {case} pair {pair + 1}", file=sys.stderr, flush=True)
            variants = VARIANTS if pair % 2 == 0 else VARIANTS[::-1]
            for build, variant in variants:
                invocation = [
                    "taskset", "-c", str(args.cpu), f"./linked/{build}/node",
                    "--no-warnings", "--v8-pool-size=1", *case_command(case),
                ]
                output = subprocess.check_output(invocation, cwd=LAB, env=env, text=True)
                row = json.loads(output)
                print(json.dumps(dict(row, variant=variant, case=case, pair=pair)), file=out, flush=True)


if __name__ == "__main__":
    main()
