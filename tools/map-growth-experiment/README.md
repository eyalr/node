# Node 26 Map growth experiment

This fork branch keeps three optional patches for Node v26.15.1 at
`941629326e97614302fbb7094fc4881da338ca26`. Checking out the branch
leaves the runtime unchanged. Apply only one patch to a clean checkout.

## Prefetching during ordinary growth

The [source branch](https://github.com/eyalr/node/commit/a50c253e6aca7a655132f29f165c06029636e434)
applies `patches/node-map-triple.patch` alone. On a large, dense Map it
reads the key 16 entries ahead and, for a heap object, asks the CPU to
bring it into cache. The normal V8 code still computes each hash and
rebuilds its chain. Lookup, insertion order, capacity and GC barriers
are unchanged. Tables smaller than 16,384 entries and tables with holes
skip prefetching. If the first, middle and last keys are small integers,
the loop also skips prefetching. The heuristic only affects speed.

A native addon ran in stock Node v26.15.1, Linux x64, V8 14.6.202.34.
It took the entries of real Maps in insertion order, retained local
handles during the callback and used V8's Value::GetHash on every key.
It copied the key and value and rebuilt the buckets and links in native
arrays. Every trial checked keys, values, links and bucket heads against
an independent construction. The timing excludes allocation, GC, write
barriers and validation. Handles and the public API add indirection.
These are kernel results. They do not measure patched Map.set latency.

CPU changes below are medians over nine fresh seeds, each the median
of 11 paired rounds in random order. A duplicate of the fused baseline
estimates measurement noise. Negative values mean less CPU time.

| Key set | Entries | Three samples | Duplicate baseline |
| --- | ---: | ---: | ---: |
| npm identifiers | 16,384 | −21.2% | −0.4% |
| Python library identifiers | 32,768 | −31.0% | −4.5% |
| Shuffled strings | 131,072 | −56.5% | −0.2% |
| Objects | 131,072 | −30.4% | −0.9% |
| Mixed | 131,072 | −47.3% | 0.0% |
| Small integers | 131,072 | +1.3% | +1.4% |
| Only the last key is a string | 131,072 | +4.7% | +3.2% |

Three integer samples can still hide many string keys. The deliberately
constructed gap case measured +3.9% with a +2.8% duplicate. A single
sampled string can enable extra work on a mostly integer table.
The optimized translation unit grew from 30,238 to 30,866 text bytes
with GCC 14.2 at -O3. A full linked patched runtime, native tests and
end-to-end measurements are still required.

### Reproduce the measurements

Use a clean CPython fixture checkout at
`f2aac12f7415999948d291f43b69e0c64c245aff`, the Node source tree on this
branch and UnicodeData.txt from Unicode 15.1. The fixture script checks
the source data hashes. NR must point to the extracted official Node
v26.15.1 Linux x64 release with bin/node and include/node. Choose an
available core for CPU. Run from this branch's root.

```sh
src=$PWD
cd tools/map-growth-experiment
mkdir -p results tmp
python3 tools/fixtures.py "$CPY" "$src" "$UNICODEDATA" data
bash tools/build-addon.sh "$NR"
CPU=0 bash tools/triple.sh "$NR" >results/node-triple.jsonl
python3 tools/summarize.py results/node-triple.jsonl
# After generating V8 headers as described below
python3 tools/opt-v8.py "$src" stock-v8 triple
```

The initial distance sweep and separate stock Map.set measurements
are available with `bash tools/run-node.sh "$NR"`. In that run the
stock growth operation is a single insertion at a capacity boundary.
The control pre-grows a separate Map and deletes the extra element.
Results for those operations are absolute nanoseconds, while the
fused baseline is reported in nanoseconds per entry.

## Earlier growth experiments

Keep eager rebuilding for now. The split variant copies a full dense table,
temporarily shares each pair of child chains, then partitions 128 bucket
pairs per 128 additions. Newly inserted keys stay at the front of each
chain. The bulk-copy control rebuilds every chain before returning.

A standalone C++ model with V8 string hashes showed the following median
changes across 25 paired samples. Negative values mean less CPU time.

| Work | Deferred split | Immediate rebuild |
| --- | ---: | ---: |
| Insert 131,072 entries | +53.3% | +0.7% |
| Slowest block of 64 inserts | −18.6% | −5.9% |
| 99th percentile block of 64 inserts | +319.5% | +1.9% |
| Hits immediately after growth | +51.7% | −6.0% |
| Misses immediately after growth | +63.0% | −2.0% |
| Count npm tokens | +17.7% | +5.0% |

The model uses integer identifiers and eight-byte slots. It excludes JS
execution, object access, write barriers and GC. These numbers describe
the model only. The data do not justify shipping either patch.

The original split implementation compiled as three translation units
and passed a relocatable link. The first bulk-copy control compiled
separately. A machine restart cleared the temporary build and raw traces.
The split patch was recovered from the recorded diff. The bulk patch was
reconstructed from the earlier design. Both apply to the pinned sources.
Both recovered patches were compiled again with the generated V8 headers.
The three split objects passed a relocatable link. Neither patch was linked
into a complete Node executable. Full Node regression tests remain open.

A second standalone model varied the batch size. With 8, 32 and 128 pairs
the median insertion cost rose by 66%, 32% and 65% respectively. The
32-pair case reduced the maximum block time by 23%, but its 99th percentile
rose by 81%. This reinforces the decision to keep eager rebuilding.

## Checks

Run the following from the root of this branch. The C++ check extracts
the same splitting function from the patch, creates 100,000 pairs of
chains and checks holes, private prefixes, order and repeated splitting.
It requires Bash and a C++20 compiler with UBSan. The JS check exercises
Map behavior and live iterators. It passed on stock Node v26.15.1.

```sh
lab=tools/map-growth-experiment
git apply --check "$lab/patches/node-map-split.patch"
git apply --check "$lab/patches/node-map-bulk.patch"
bash "$lab/tools/check-split.sh"
node --expose-gc "$lab/tools/test-map-growth.cjs"
```

For a compile-only check of both patches with GCC, first generate the
required headers using a separate Node build directory or checkout.
The script checks the diffs and compiles temporary copies of the changed
sources. The following uses the current checkout.

```sh
./configure --without-npm --without-intl
make -C out -j2 BUILDTYPE=Release CXXFLAGS="-O0 -g0" run_torque generate_bytecode_builtins_list
python3 tools/map-growth-experiment/tools/check-v8.py "$PWD" bulk split
```

To try the split on a dedicated build machine, use a clean checkout
and a normal Node build, then run both the native suite and the JS
check against the resulting executable. Use a separate clean tree for
the bulk control.

```sh
git apply tools/map-growth-experiment/patches/node-map-split.patch
./configure
make -j4
./node --expose-gc tools/map-growth-experiment/tools/test-map-growth.cjs
make test
```
