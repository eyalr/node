# HTTP/1 first-write experiment

The [candidate](https://github.com/eyalr/node/commit/bb5a6554d3febe5077dafda04a18145364c2ab10) is one commit above nodejs/node main at 1083142e4894beb5806100513770aabcba93f52b. GitHub verified eight added runtime lines and a new 50-line test. No earlier changes are required. The patch applies cleanly.

A large first UTF-8 string passed to response.write() can be flattened together with the HTTP header and retained while the connection drains. The change sends the header through the existing cork first. It keeps the body callback on the original write. The guard checks for a response, an unsent header, a non-chunked body, a string longer than 65,535 UTF-16 code units, and effective UTF-8 encoding. The threshold is a heuristic. Direct end(body), Buffer, client, already corked and chunked paths retain the old behavior. The new test inspects socket writes, validates wire bytes for a non-ASCII header and checks write-before-end callback order.

## Scope

Full source builds failed when GCC was killed, including one-job builds with reduced compiler memory use. The source tree used the official Dec 22 nightly source archive plus the 140 file differences reported by GitHub up to pinned main, with the version header restored from main. The build used system ICU and shared OpenSSL, with LIEF and Temporal disabled. No linked main executable or cctest was produced.

For the fallback, the exact main outgoing.js and the fork version were compiled into separate C++ modules that register the builtin using Node's own BuiltinLoader. Both ran on the checksum-verified v28.0.0-nightly20261222c3a70ab0ab Linux x64 binary, 20 commits behind pinned main. The outgoing file has the same Git blob as main, 41929e3ca18445b24f7dbd45077e9b0785b23f32. Other code differs, including the ignored-upgrade parser fix. This comparison isolates the outgoing module.

The initial loader used the original cache. Modified source triggered a cache miss. The benchmark loader builds a matching V8 code cache for each source through RefreshCodeCache. Both variants used identical harnesses. The included build-module.py documents this environment-specific experiment and depends on private Node APIs. No harness code is in the fork.

## Performance

Each observation used an independent server process with paired stock and duplicate stock controls. Order rotates across all six permutations. data/observations.csv contains the observed medians of within-round percentage changes relative to stock. Negative means lower. CPU measures server CPU time per completed request. Peak RSS includes startup and warmup. Heap is sampled heapUsed and can miss brief peaks. Client latency runs from wave start to last byte. A machine restart erased the original per-process logs. The CSV was transcribed from the printed summaries. The scripts reproduce the protocol, with the initial and warmed series combined into one driver.

The 4,754,187-byte cached Fastify string used less CPU than both stock runs in all 12 triplets. Initial CPU savings were 48.2%, with 25.0% lower peak RSS and 81.1% lower sampled heap. On different cores after extra warmup, CPU fell 32.1%, median peak RSS went from 225.5 to 170.6 MiB and sampled heap from 66.4 to 12.5 MiB. Generated JSON improved 11.5% on CPU against the primary stock run with a stock control shift of −5.7%. Its RSS fell 18.9% and sampled heap fell 52.4%. These are application models using Node documentation fixtures, not production traces.

Timing varied widely. The cached-string p95 increased 13.5% initially while the stock control increased 33.6%. Warmed p95 was essentially unchanged. The +19.7% initial paced Buffer CPU result reversed on retest. An initial +14.7% unpaced Buffer CPU change shrank to +0.3% with longer runs. In that final test p99 was +19.0% while stock versus stock was +19.7%. The initial +6.6% CPU for 65,535 characters also failed to repeat. No speedup should be inferred for paths outside the guard. Small regressions remain possible.

Fastify 5.6.2, Express 5.1.0 and native HTTP used loopback, a separate C client, a 96 MiB V8 old-space limit and a sampled 256 MiB RSS cutoff. Paced connections targeted 16 MiB/s each with eight simultaneous clients. The two small cases used 32 clients. Initial CPU affinity was server/client 6/7, then 1/5. One process was killed during the first series. The run resumed at the missing observation. The 432 completed processes matched request counts, response lengths and sample hashes within triplets.

## Tests

The focused test failed on stock at the expected separate-write assertion and passed on the candidate. All 192 fixtures had identical response hashes, return values and callback or event sequences. Cases cover both sides of the threshold, encodings, malformed surrogates, response.write and response.end, plus custom socket defaults.

The default suite with the initial loader recorded 6,051 passes, 347 skips and 1,262 failures in 7,660 cases. Of these, 1,013 failure records mentioned network-interface access. Some tests block loading native addons. Snapshot and embedding tests require unavailable build products. Stock module replay reproduced 1,236 of 1,256 failures in the main replay. Six additional failures shared labels with passing cases and reproduced separately with both loaders. Of the remaining 20, 19 passed on repeat, including trace tests after installing the matching Perfetto processor. The stale-cache failure passed with the corrected loader. A separate diagnostic on a copy of the tests used a loopback probe for IPv6 in place of unavailable interface enumeration. The same 47 of 94 HTTP-related cases passed in both arms. This did not alter the original suite counts.

All five addon fixture groups built. The native runner recorded 196 passes, 2 skips and 39 failures. Stock reproduced 31 and the other eight passed on repeat. The Python tools suite passed 127 of 128 tests. The SBOM catalog scope test rejected the value optional for igname. No complete C++ or upstream CI result is available.

## Full build reproduction

Fetch the fork branch into a local Node repository, then run the following from the extracted archive on Linux with Node main build dependencies, npm, a C compiler, Python 3, taskset, nine accessible logical CPUs and enough RAM and disk for two source builds.

```sh
git -C /path/to/node fetch https://github.com/eyalr/node.git perf/http-corked-header-main:refs/remotes/eyalr/perf/http-corked-header-main
JOBS=4 bash verify-main.sh /path/to/node
```

The script builds detached scratch clones, compares wire fixtures, runs all benchmark series and requests make test on each tree. It was syntax checked only. Dedicated-host measurements, matched full builds, green CI, human review and sign-off are outstanding. No upstream PR was opened.

## Verification after the machine restart

Both compiled HTTP modules were rebuilt from the two verified Git blobs. The 192-case wire logs in data are byte-identical, including to the SHA-256 recorded before restart. The focused test failed on stock and passed on the candidate. The repeated code-cache tests passed on both. The 1,077-case comparison covers the parallel HTTP and HTTPS tests, selected stream, TCP and TLS write tests, code cache and client-proxy tests. The candidate had 963 passes, 4 skips and 110 failures. Every failure also occurred on stock. Stock additionally failed the new regression test. The failure signatures include 95 network-interface errors and 11 permission errors. See data/stock.csv and data/candidate.csv. These results are a separate comparison and do not replace any earlier counts.

A further source build attempt after restart was killed in Perfetto. The restored benchmark driver was used for a new six-triplet confirmation on the same nightly with both compiled builtin variants. data/confirmation.jsonl retains individual observations. Run python3 stats.py data/confirmation.jsonl to see the per-variant medians, median paired change and the stock-versus-stock change in parentheses. The auxiliary scripts build-module.py and focused.py document the fallback setup and depend on the scratch build paths. verify-main.sh is the portable entry point for testing the actual fork with full source builds.

The fresh confirmation measured −36.8% CPU, −25.2% RSS and −81.2% sampled heap on the cached string. Its p95 changed by +1.7% with a +26.4% stock control. Generated JSON again used less RSS (−19.1%) and heap (−52.4%). Its CPU difference (−5.5%) was smaller than the magnitude of the stock control (+27.6%). CPU results for that second workload remain inconclusive.
Both cached and generated JSON beat both stock controls on CPU in every one of the six fresh triplets. The magnitude remains less certain for generated JSON.
