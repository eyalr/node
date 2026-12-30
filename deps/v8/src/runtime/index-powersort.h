// Copyright 2026 the V8 project authors. All rights reserved.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef V8_RUNTIME_INDEX_POWERSORT_H_
#define V8_RUNTIME_INDEX_POWERSORT_H_

#include <algorithm>
#include <cstdint>
#include <memory>
#include <new>
#include <string_view>

#include "src/runtime/uint32-powersort.h"

namespace v8::internal::index_powersort {

// Sort a permutation, never raw pointers. An original index breaks key ties
// and lets us apply the result without allocating a second array of objects.
inline uint64_t Record(uint32_t key, uint32_t index) {
  return (uint64_t{key} << 32) | index;
}

inline uint32_t Prefix(std::string_view s) {
  uint32_t key = 0;
  for (size_t i = 0; i < 4 && i < s.size(); ++i) {
    key |= uint32_t{static_cast<uint8_t>(s[i])} << (24 - 8 * i);
  }
  return key;
}

// Repeated prefixes can force an expensive second sort. Probe a small
// sample before allocating anything. A false positive only skips the fast path.
template <class KeyAt>
bool HasDistinctPrefixes(uint32_t n, KeyAt key_at) {
  constexpr uint32_t kSample = 128;
  if (n < kSample) return true;
  uint32_t sample[kSample];
  for (uint32_t i = 0; i < kSample; ++i) {
    if (!key_at(i * (n / kSample), &sample[i])) return false;
  }
  std::sort(sample, sample + kSample);
  unsigned repeats = 0;
  for (uint32_t i = 1; i < kSample; ++i) {
    if (sample[i] == sample[i - 1] && ++repeats >= 3) return false;
  }
  return true;
}

// A padded prefix can tie even for unequal strings ("a" and "a\0").
// Resolve ties stably. Bound the extra work on common-prefix inputs. The
// original array is untouched if the caller needs to resume ordinary sort.
template <class StringAt>
bool ResolveTies(uint64_t* records, uint32_t n, StringAt string_at) {
  size_t budget = n;
  size_t byte_budget = 32 * static_cast<size_t>(n);
  for (uint32_t i = 1; i < n; ++i) {
    const uint64_t entry = records[i];
    uint32_t j = i;
    while (j && (records[j - 1] >> 32) == (entry >> 32)) {
      if (budget-- == 0) return false;
      auto left = string_at(static_cast<uint32_t>(records[j - 1]));
      auto right = string_at(static_cast<uint32_t>(entry));
      if (left.data() == right.data() && left.size() == right.size()) break;
      const size_t bytes = std::min(left.size(), right.size());
      if (bytes > byte_budget) return false;
      byte_budget -= bytes;
      if (left <= right) break;
      records[j] = records[j - 1];
      --j;
    }
    records[j] = entry;
  }
  return true;
}

template <class Read, class Write>
void ApplyPermutation(uint64_t* records, uint32_t n, Read read, Write write) {
  for (uint32_t start = 0; start < n; ++start) {
    if (static_cast<uint32_t>(records[start]) == start) continue;
    auto saved = read(start);
    uint32_t dest = start;
    for (;;) {
      const uint32_t src = static_cast<uint32_t>(records[dest]);
      records[dest] = dest;
      if (src == start) break;
      write(dest, read(src));
      dest = src;
    }
    write(dest, saved);
  }
}

// The caller has checked CPU support and bounded n. Keep the algorithm for
// discovering, scheduling and merging runs shared with numeric typed arrays.
template <class KeyAt, class Refine, class Read, class Write>
bool TrySort(uint32_t n, KeyAt key_at, Refine refine, Read read, Write write) {
  // Ordered inputs already take a linear path in V8. Skip allocating a
  // permutation for those, or for strings with a single sampled prefix.
  if (n >= 1024) {
    uint32_t previous;
    if (!key_at(0, &previous)) return false;
    bool rises = false, falls = false;
    for (uint32_t j = 1; j <= 16; ++j) {
      uint32_t key;
      if (!key_at(j * ((n - 1) / 16), &key)) return false;
      rises |= key > previous;
      falls |= key < previous;
      if (rises && falls) break;
      previous = key;
    }
    if (!rises || !falls) return false;
  }
  std::unique_ptr<uint64_t[]> records(new (std::nothrow)
      uint64_t[n + uint32_powersort::ScratchSize(n)]);
  if (!records) return false;
  for (uint32_t i = 0; i < n; ++i) {
    uint32_t key;
    if (!key_at(i, &key)) return false;
    records[i] = Record(key, i);
  }
  if (!uint32_powersort::TrySortSingleRun(records.get(), n)) {
    uint32_powersort::Sort(records.get(), n, records.get() + n);
  }
  if (!refine(records.get(), n)) return false;
  ApplyPermutation(records.get(), n, read, write);
  return true;
}

}  // namespace v8::internal::index_powersort
#endif  // V8_RUNTIME_INDEX_POWERSORT_H_
