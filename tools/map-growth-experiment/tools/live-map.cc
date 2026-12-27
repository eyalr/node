// Node 26 benchmark only. All Local handles expire before returning to JS.
// Benchmark the copy and chain rebuild separately from GC and allocation.
#include <node.h>
#include <algorithm>
#include <array>
#include <cstdint>
#include <cstring>
#include <random>
#include <time.h>
#include <type_traits>
#include <vector>

namespace {
using namespace v8;
using Clock = uint64_t;
Clock cpu() {
  timespec t{};
  if (clock_gettime(CLOCK_THREAD_CPUTIME_ID, &t)) std::abort();
  return uint64_t(t.tv_sec) * 1000000000 + t.tv_nsec;
}
#ifdef V8_ENABLE_DIRECT_HANDLE
#error Benchmark requires indirect Local handles
#endif
struct Entry {
  Local<Value> key, value;
  intptr_t next;
};
static_assert(std::is_trivially_copyable_v<Entry>);
static_assert(sizeof(Entry) == 3 * sizeof(intptr_t));

template<int Ahead, bool Bulk = false, int Batch = 1, int Guard = 0>
void rebuild(int n, const Entry* src, Entry* dst, intptr_t* buckets) {
  int limit = n - Ahead;
  if constexpr (Guard) {
    auto heap_key = [src](int i) {
      return internal::ValueHelper::ValueAsAddress(*src[i].key) & 1;
    };
    if (n < 16384 || !(heap_key(0) || heap_key(Guard == 1 ? 1 : n - 1) ||
                       (Guard == 3 && heap_key(n / 2)))) limit = 0;
  }
  if constexpr (Bulk) std::memcpy(dst, src, n * sizeof(Entry));
  for (int i = 0; i < n; i += Batch) {
    uint32_t hashes[Batch];
    for (int j = 0; j < Batch; ++j) {
      int k = i + j;
      if constexpr (Ahead) {
        if (k < limit) {
          auto p = internal::ValueHelper::ValueAsAddress(*src[k + Ahead].key);
          if (p & 1) __builtin_prefetch(reinterpret_cast<const void*>(p), 0, 3);
        }
      }
      hashes[j] = src[k].key->GetHash();
    }
    for (int j = 0; j < Batch; ++j) {
      int k = i + j;
      int bucket = hashes[j] & (n - 1);
      auto link = buckets[bucket];
      buckets[bucket] = k;
      if constexpr (!Bulk) {
        dst[k].key = src[k].key;
        dst[k].value = src[k].value;
      }
      dst[k].next = link;
    }
  }
}

void select_loop(int n, const Entry* src, Entry* dst, intptr_t* buckets) {
  auto heap_key = [src](int i) {
    return internal::ValueHelper::ValueAsAddress(*src[i].key) & 1;
  };
  if (n >= 16384 && (heap_key(0) || heap_key(1))) {
    rebuild<16>(n, src, dst, buckets);
  } else {
    rebuild<0>(n, src, dst, buckets);
  }
}

void Measure(const FunctionCallbackInfo<Value>& args) {
  auto isolate = args.GetIsolate();
  HandleScope scope(isolate);
  auto ctx = isolate->GetCurrentContext();
  if (args.Length() < 3 || !args[0]->IsMap() || !args[1]->IsUint32() ||
      !args[2]->IsUint32()) return;
  Local<Map> map = args[0].As<Map>();
  if (map->Size() < 256 || map->Size() > (1 << 19)) return;
  int n = static_cast<int>(map->Size());
  if (n & (n - 1)) return;
  auto runs = args[1].As<Uint32>()->Value();
  if (runs > 100 || !runs) return;
  std::mt19937 rng(args[2].As<Uint32>()->Value());
  Local<Array> data = map->AsArray();
  std::vector<Entry> src(n), dst(n), expected(n);
  std::vector<intptr_t> heads(n, -1), ref(n, -1);
  for (int i = 0; i < n; ++i) {
    auto key = data->Get(ctx, i * 2).ToLocalChecked();
    auto value = data->Get(ctx, i * 2 + 1).ToLocalChecked();
    auto hash = key->GetHash();
    int old = hash & (n / 2 - 1), fresh = hash & (n - 1);
    src[i] = {key, value, heads[old]};
    heads[old] = i;
    expected[i] = {key, value, ref[fresh]};
    ref[fresh] = i;
  }
  using Kernel = void (*)(int, const Entry*, Entry*, intptr_t*);
  constexpr Kernel impl[] = {rebuild<0>, rebuild<0,true>, rebuild<0,false,16>,
                             rebuild<8>, rebuild<16>, rebuild<32>, rebuild<64>};
  constexpr Kernel guarded[] = {rebuild<0>, rebuild<0>, rebuild<16,false,1,1>,
                                select_loop};
  constexpr Kernel endpoints[] = {rebuild<0>, rebuild<0>, rebuild<16,false,1,1>,
                                  rebuild<16,false,1,2>};
  constexpr Kernel triple[] = {rebuild<0>, rebuild<0>, rebuild<16,false,1,2>,
                               rebuild<16,false,1,3>};
  const bool three = args.Length() > 5 && args[5]->IsTrue();
  const bool second = args.Length() > 3 && args[3]->IsTrue();
  const bool last = args.Length() > 4 && args[4]->IsTrue();
  const Kernel* selected = second ? (last ? (three ? triple : endpoints) : guarded) : impl;
  const int count = second ? std::size(guarded) : std::size(impl);
  std::vector<int> order(count);
  for (int i = 0; i < count; ++i) order[i] = i;
  std::vector<double> result(runs * count);
  for (int r = -1; r < static_cast<int>(runs); ++r) {
    std::shuffle(order.begin(), order.end(), rng);
    for (int id : order) {
      std::fill(heads.begin(), heads.end(), -1);
      Clock start = cpu();
      selected[id](n, src.data(), dst.data(), heads.data());
      Clock elapsed = cpu() - start;
      if (heads != ref) std::abort();
      for (int i=0; i<n; ++i) {
        if (dst[i].next != expected[i].next ||
            dst[i].key != expected[i].key ||
            dst[i].value != expected[i].value) std::abort();
      }
      if (r >= 0) result[r * count + id] = double(elapsed);
    }
  }
  auto out = Array::New(isolate, static_cast<int>(result.size()));
  for (unsigned i=0; i<result.size(); ++i)
    out->Set(ctx, i, Number::New(isolate, result[i])).Check();
  args.GetReturnValue().Set(out);
}

void Insert(const FunctionCallbackInfo<Value>& args) {
  if (args.Length() != 2 || !args[0]->IsMap()) return;
  auto isolate = args.GetIsolate();
  auto ctx = isolate->GetCurrentContext();
  Local<Map> map = args[0].As<Map>();
  Local<Value> k = args[1];
  auto start = cpu();
  auto outcome = map->Set(ctx, k, k);
  auto elapsed = cpu() - start;
  if (!outcome.IsEmpty()) args.GetReturnValue().Set(double(elapsed));
}
}  // namespace
NODE_MODULE_INIT() {
  NODE_SET_METHOD(exports, "measure", Measure);
  NODE_SET_METHOD(exports, "insert", Insert);
}
