#!/usr/bin/env python3
"""Compare two linked Node builds in interleaved four-process blocks."""

import argparse
from contextlib import ExitStack
import json
import math
import os
from pathlib import Path
import random
import shlex
import statistics
import subprocess
import sys


LAB = Path(__file__).resolve().parents[1]
BUILDS = ("upstream", "candidate")
ORDERS = ("AABB", "ABAB", "ABBA", "BAAB", "BABA", "BBAA")
DEFAULT_CASES = (
    "cjs cold 1",
    "real cold 1",
    "esm cold 1 512",
    "hot esm 40000 256",
    "hot cjs 800000",
)
METRICS = {
    "cycle_cpu_ms": lambda row: row["phases"]["cycle"]["cpuMS"],
    "load_cpu_ms": lambda row: row["phases"]["load"]["cpuMS"],
    "peak_rss_kib": lambda row: row["maxRSSKiB"],
}


def parse_args():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--blocks", type=int, default=12, help="blocks per case (default 12)")
    parser.add_argument("--case", action="append", help="quoted arguments, repeat to select multiple cases")
    parser.add_argument("--cpu", type=int, default=os.getenv("BENCH_CPU"), help="CPU affinity; defaults to BENCH_CPU or an available CPU")
    parser.add_argument("--seed", type=int, default=48161)
    parser.add_argument("--bootstrap", type=int, default=10000, help="block resamples per interval")
    parser.add_argument("--raw", type=Path, help="optional path for raw observations, in JSON Lines")
    args = parser.parse_args()
    if args.blocks < 2 or args.bootstrap < 1:
        parser.error("use at least two blocks and one bootstrap resample")
    allowed = os.sched_getaffinity(0)
    if args.cpu is None:
        args.cpu = 5 if 5 in allowed else min(allowed)
    if args.cpu not in allowed:
        parser.error(f"CPU {args.cpu} is outside the allowed affinity mask")
    return args


def case_command(case):
    driver, *arguments = shlex.split(case)
    if driver == "hot":
        return ["bench/hot.cjs", *arguments]
    if driver == "real":
        return ["--expose-internals", "bench/real.cjs", *arguments]
    if driver in {"cjs", "esm"}:
        return ["bench/run.cjs", driver, *arguments]
    raise ValueError(f"unknown workload {driver!r} in {case!r}")


def schedule(cases, count, rng):
    tasks = []
    complementary_orders = [(order, order.translate(str.maketrans("AB", "BA"))) for order in ORDERS if order.startswith("A")]
    for case in cases:
        case_orders = []
        for _ in range(math.ceil(count / len(ORDERS))):
            pairs = list(complementary_orders)
            rng.shuffle(pairs)
            for pair in pairs:
                batch = list(pair)
                rng.shuffle(batch)
                case_orders.extend(batch)
        tasks.extend((case, block, order) for block, order in enumerate(case_orders[:count]))
    rng.shuffle(tasks)
    return tasks


def run_block(case, command, block, order, cpu, env, raw):
    observations = {build: [] for build in BUILDS}
    for slot, label in enumerate(order):
        variant = BUILDS[label == "B"]
        invocation = [
            "taskset", "-c", str(cpu), f"./linked/{variant}/node",
            "--no-warnings", "--v8-pool-size=1", *command,
        ]
        output = subprocess.check_output(invocation, cwd=LAB, env=env, text=True)
        result = json.loads(output)
        observations[variant].append(result)
        if raw is not None:
            print(json.dumps(dict(result, case=case, block=block, order=order, slot=slot, variant=variant)), file=raw, flush=True)
    reference = observations["upstream"][0]
    for rows in observations.values():
        for result in rows:
            if (result.get("signature"), result["reloadedModules"]) != (
                reference.get("signature"), reference["reloadedModules"],
            ):
                raise ValueError(f"workload output mismatch for {case!r}, block {block + 1}")
    return observations


def interval(log_ratios, draws, rng):
    num_blocks = len(log_ratios)
    estimates = sorted(
        statistics.fmean(rng.choices(log_ratios, k=num_blocks)) for _ in range(draws)
    )
    return {
        "ratio": math.exp(statistics.fmean(log_ratios)),
        "ci95": [math.exp(estimates[round((draws - 1) * quantile)]) for quantile in (0.025, 0.975)],
    }


def summarize(blocks, accessor, draws, rng):
    between = []
    placebos = {build: [] for build in BUILDS}
    for block in blocks:
        build_means = {}
        for build, observations in block.items():
            first, second = (math.log(accessor(row)) for row in observations)
            placebos[build].append(second - first)
            build_means[build] = (first + second) / 2
        between.append(build_means["candidate"] - build_means["upstream"])
    return {
        "candidate_over_upstream": interval(between, draws, rng),
        "same_build_later_over_earlier": {
            build: interval(ratios, draws, rng) for build, ratios in placebos.items()
        },
        "same_build_larger_over_smaller": {
            build: interval([abs(ratio) for ratio in ratios], draws, rng)
            for build, ratios in placebos.items()
        },
    }


def main():
    args = parse_args()
    cases = args.case or DEFAULT_CASES
    commands = {case: case_command(case) for case in cases}
    if len(commands) != len(cases):
        sys.exit("Each case must be unique")
    plan = schedule(cases, args.blocks, random.Random(args.seed))
    env = dict(os.environ, UV_THREADPOOL_SIZE="1")
    for name in ("NODE_USE_ENV_PROXY", "NODE_OPTIONS"):
        env.pop(name, None)
    results = {case: [] for case in cases}
    order_counts = {case: dict.fromkeys(ORDERS, 0) for case in cases}

    with ExitStack() as stack:
        raw = stack.enter_context(args.raw.open("x", encoding="utf-8")) if args.raw else None
        for step, (case, block, order) in enumerate(plan, 1):
            print(f"[{step}/{len(plan)}] {case} block {block + 1} {order}", file=sys.stderr, flush=True)
            results[case].append(run_block(case, commands[case], block, order, args.cpu, env, raw))
            order_counts[case][order] += 1

    rng = random.Random(args.seed + 1)
    summary = {
        "cpu": args.cpu,
        "seed": args.seed,
        "blocks_per_case": args.blocks,
        "bootstrap_resamples": args.bootstrap,
        "cases": {
            case: {
                "order_counts": order_counts[case],
                **{
                    metric: summarize(blocks, accessor, args.bootstrap, rng)
                    for metric, accessor in METRICS.items()
                },
            }
            for case, blocks in results.items()
        },
    }
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
