"""Run randomized paired fresh-process Map benchmarks."""

import argparse
import json
import platform
import random
import statistics
import subprocess
from pathlib import Path

CASES = (
    "shuffled-object", "nearby-object", "shuffled-string", "smi",
    "mixed", "small-object", "holey-object", "lookup",
)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stock", type=Path)
    parser.add_argument("gated", type=Path)
    parser.add_argument("results", type=Path)
    parser.add_argument("--pairs", type=int, default=11)
    args = parser.parse_args()
    if not 1 <= args.pairs <= 31:
        parser.error("--pairs must be in 1..31")
    stock, gated = Path.resolve(args.stock), Path.resolve(args.gated)
    bench = Path(__file__).with_name("benchmark.cjs").resolve()
    args.results.mkdir(parents=True, exist_ok=True)
    rng = random.Random(931037)
    observations = {case: [] for case in CASES}
    with (args.results / "benchmark.jsonl").open("w", encoding="utf-8") as raw:
        for pair in range(args.pairs):
            cases = list(CASES)
            rng.shuffle(cases)
            for case in cases:
                seed = 11 + pair * 73
                order = [("stock_a", stock), ("stock_b", stock), ("gated", gated)]
                rng.shuffle(order)
                samples = {}
                for variant, binary in order:
                    command = [binary, f"--hash-seed={seed}", "--expose-gc", bench, case, str(seed)]
                    result = json.loads(subprocess.check_output(command, text=True, timeout=120))
                    samples[variant] = result
                    raw.write(json.dumps(dict(pair=pair, variant=variant, **result)) + "\n")
                    raw.flush()
                signatures = {(r["operations"], r["checksum"], r["node"], r["v8"], r["seed"])
                              for r in samples.values()}
                if len(signatures) != 1:
                    raise RuntimeError(f"Output mismatch for {case}, pair {pair}: {signatures}")
                observations[case].append(samples)
            print(f"Completed pair {pair + 1}/{args.pairs}", flush=True)

    def change(candidate, control):
        return 100 * (candidate / control - 1)

    def metrics(record):
        timing = tuple(statistics.median(sample[name] for sample in record["samples"])
                       for name in ("wallNs", "cpuUs", "threadUs"))
        return (*timing, record["peakRssKiB"])

    def render(values):
        return " / ".join(f"{value:+.1f}%" for value in values)

    lines = [
        "# Node Map prefetch comparison",
        "",
        f"{args.pairs} paired rounds per workload on {platform.platform()}.",
        "Each process warms up twice and reports three measurements.",
        "Effects are median paired differences. Negative values mean reduced cost.",
        "Peak RSS includes process startup, key allocation and warm-up.",
        "",
        "| Workload | Gated vs stock wall / process CPU / thread CPU / peak RSS | Stock B vs A wall / process CPU / thread CPU / peak RSS |",
        "|---|---:|---:|",
    ]
    for case in CASES:
        candidate, control = [], []
        for row in observations[case]:
            a, b, test = (metrics(row[key]) for key in ("stock_a", "stock_b", "gated"))
            candidate.append(tuple(change(t, (x + y) / 2) for t, x, y in zip(test, a, b)))
            control.append(tuple(change(y, x) for x, y in zip(a, b)))
        lines.append(f"| {case} | {render(map(statistics.median, zip(*candidate)))} | "
                     f"{render(map(statistics.median, zip(*control)))} |")
    summary = "\n".join(lines) + "\n"
    (args.results / "benchmark.md").write_text(summary, encoding="utf-8")
    print(summary)


if __name__ == "__main__":
    main()
