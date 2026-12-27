# Node 26 Map growth experiment

This fork branch keeps two optional patches for Node v26.15.1 at
`941629326e97614302fbb7094fc4881da338ca26`. Checking out the branch
leaves the runtime unchanged. Apply only one patch to a clean checkout.

## Findings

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
