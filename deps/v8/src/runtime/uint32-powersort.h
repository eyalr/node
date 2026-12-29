// Copyright 2026 the V8 project authors. All rights reserved.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef V8_RUNTIME_UINT32_POWERSORT_H_
#define V8_RUNTIME_UINT32_POWERSORT_H_

#include <immintrin.h>

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>

namespace v8 {
namespace internal {
namespace uint32_powersort {

// The caller checks CPU support before entering the AVX2 routines.
#define V8_UINT32_PS_AVX2 __attribute__((target("avx2")))

constexpr size_t kMinRun = 32;

// Each half of a split merge needs to save at most half its keys.
inline size_t ScratchSize(size_t length) {
  return length <= kMinRun ? 0 : length / 4 + (length % 4 != 0);
}

namespace detail {

using Key = std::uint32_t;
using Block = __m256i;
constexpr size_t kLanes = 8;

V8_UINT32_PS_AVX2 inline Block Load(const Key* keys) {
  return _mm256_loadu_si256(reinterpret_cast<const Block*>(keys));
}

V8_UINT32_PS_AVX2 inline void Store(Key* keys, Block block) {
  _mm256_storeu_si256(reinterpret_cast<Block*>(keys), block);
}

V8_UINT32_PS_AVX2 inline Block ReverseBlock(Block block) {
  return _mm256_permutevar8x32_epi32(
      block, _mm256_setr_epi32(7, 6, 5, 4, 3, 2, 1, 0));
}

V8_UINT32_PS_AVX2 inline void Reverse(Key* first, Key* last) {
  while (last - first >= static_cast<ptrdiff_t>(2 * kLanes)) {
    last -= kLanes;
    const Block low = Load(first);
    Store(first, ReverseBlock(Load(last)));
    Store(last, ReverseBlock(low));
    first += kLanes;
  }
  std::reverse(first, last);
}

template <int distance, int upper_lanes>
V8_UINT32_PS_AVX2 inline Block Exchange(Block block) {
  Block other;
  static_assert(distance == 4 || distance == 2 || distance == 1, "");
  if (distance == 4) {
    other = _mm256_permute2x128_si256(block, block, 0x01);
  } else if (distance == 2) {
    other = _mm256_shuffle_epi32(block, 0x4e);
  } else {
    other = _mm256_shuffle_epi32(block, 0xb1);
  }
  return _mm256_blend_epi32(_mm256_min_epu32(block, other),
                            _mm256_max_epu32(block, other), upper_lanes);
}

V8_UINT32_PS_AVX2 inline Block FinishBitonic(Block block) {
  return Exchange<1, 0xaa>(Exchange<2, 0xcc>(Exchange<4, 0xf0>(block)));
}

V8_UINT32_PS_AVX2 inline Block SortBlock(Block block) {
  block = Exchange<1, 0x66>(block);
  block = Exchange<2, 0x3c>(block);
  block = Exchange<1, 0x5a>(block);
  return FinishBitonic(block);
}

V8_UINT32_PS_AVX2 inline void Split(Block& low, Block& high) {
  const Block opposite = ReverseBlock(high);
  const Block top = _mm256_max_epu32(low, opposite);
  low = FinishBitonic(_mm256_min_epu32(low, opposite));
  high = FinishBitonic(top);
}

V8_UINT32_PS_AVX2 inline void SortLeaf(Key* keys) {
  Block a = SortBlock(Load(keys));
  Block b = SortBlock(Load(keys + 8));
  Block c = SortBlock(Load(keys + 16));
  Block d = SortBlock(Load(keys + 24));
  Split(a, b);
  Split(c, d);
  Split(a, c);
  Split(b, d);
  Split(b, c);
  Store(keys, a);
  Store(keys + 8, b);
  Store(keys + 16, c);
  Store(keys + 24, d);
}

// The caller has already checked the first i keys of the run.
V8_UINT32_PS_AVX2 inline size_t RunLength(const Key* keys, size_t count,
                                         size_t i, bool descending) {
  // Flip the sign bit to use signed lane comparisons for unsigned keys.
  const Block sign = _mm256_set1_epi32(std::numeric_limits<int32_t>::min());
  for (; count - i >= kLanes; i += kLanes) {
    const Block before = _mm256_xor_si256(Load(keys + i - 1), sign);
    const Block after = _mm256_xor_si256(Load(keys + i), sign);
    const Block disorder = descending ? _mm256_cmpgt_epi32(after, before)
                                      : _mm256_cmpgt_epi32(before, after);
    const unsigned mask = _mm256_movemask_ps(_mm256_castsi256_ps(disorder));
    if (mask != 0) return i + __builtin_ctz(mask);
  }
  while (i < count &&
         (descending ? keys[i - 1] >= keys[i] : keys[i - 1] <= keys[i])) {
    ++i;
  }
  return i;
}

V8_UINT32_PS_AVX2 inline size_t MakeRun(Key* keys, size_t count) {
  if (count < 2) return count;
  const bool descending = keys[0] > keys[1];
  size_t length = RunLength(keys, count, 2, descending);
  constexpr size_t target = kMinRun;
  const size_t end = std::min(count, target);
  if (end == target && length < target / 2) {
    SortLeaf(keys);
    return end;
  }
  if (descending) Reverse(keys, keys + length);
  for (; length < end; ++length) {
    const Key value = keys[length];
    size_t i = length;
    while (i != 0 && keys[i - 1] > value) {
      keys[i] = keys[i - 1];
      --i;
    }
    keys[i] = value;
  }
  return length;
}

// A backward stream complements its keys to preserve unsigned ascending
// comparisons within the merge. Its pointer always stays within its buffer.
template <bool backward>
struct Input {
  const Key* edge;
  size_t remaining;

  Key Head() const {
    if (backward) return ~edge[-1];
    return *edge;
  }

  Key Pop() {
    --remaining;
    if (backward) return ~*--edge;
    return *edge++;
  }

  V8_UINT32_PS_AVX2 Block Take() {
    remaining -= kLanes;
    if (backward) {
      edge -= kLanes;
      return _mm256_xor_si256(ReverseBlock(Load(edge)), _mm256_set1_epi32(-1));
    } else {
      const Block block = Load(edge);
      edge += kLanes;
      return block;
    }
  }
};

template <bool backward>
struct Output {
  Key* edge;

  void Push(Key key) {
    if (backward) {
      *--edge = ~key;
    } else {
      *edge++ = key;
    }
  }

  V8_UINT32_PS_AVX2 void Push(Block block) {
    if (backward) {
      edge -= kLanes;
      Store(edge, ReverseBlock(_mm256_xor_si256(block, _mm256_set1_epi32(-1))));
    } else {
      Store(edge, block);
      edge += kLanes;
    }
  }

  void Append(Input<backward> input) {
    if (input.remaining == 0 || edge == input.edge) return;
    if (backward) {
      std::memmove(edge - input.remaining, input.edge - input.remaining,
                   input.remaining * sizeof(Key));
    } else {
      std::memmove(edge, input.edge, input.remaining * sizeof(Key));
    }
  }
};

template <bool backward>
inline Input<backward>& Earlier(Input<backward>& left, Input<backward>& right) {
  if (right.remaining == 0 ||
      (left.remaining != 0 && left.Head() <= right.Head())) {
    return left;
  }
  return right;
}

template <bool backward>
V8_UINT32_PS_AVX2 inline void MergeStreams(Input<backward> saved,
                                           Input<backward> in_place,
                                           Output<backward> out) {
  if (saved.remaining >= kLanes && in_place.remaining >= kLanes) {
    Block low = saved.Take();
    Block carry = in_place.Take();
    Split(low, carry);
    out.Push(low);

    // Carry contains the largest eight keys already loaded. Choose the
    // next block by the two unread heads. Output cannot overtake the
    // unread in-place stream while there are eight keys in carry.
    for (;;) {
      auto& next = Earlier(saved, in_place);
      if (next.remaining < kLanes) break;
      Block incoming = next.Take();
      Split(carry, incoming);
      out.Push(carry);
      carry = incoming;
    }

    alignas(32) Key tail[kLanes];
    Store(tail, carry);
    size_t at = 0;
    while (at < kLanes && (saved.remaining || in_place.remaining)) {
      auto& next = Earlier(saved, in_place);
      if (tail[at] <= next.Head()) {
        out.Push(tail[at++]);
      } else {
        out.Push(next.Pop());
      }
    }
    while (at < kLanes) out.Push(tail[at++]);
  }

  while (saved.remaining && in_place.remaining) {
    out.Push(Earlier(saved, in_place).Pop());
  }
  out.Append(saved.remaining ? saved : in_place);
}

V8_UINT32_PS_AVX2 inline void MergeBuffered(Key* first, Key* middle, Key* last,
                                            Key* scratch) {
  if (first == middle || middle == last || middle[-1] <= *middle) return;
  const size_t left = middle - first;
  const size_t right = last - middle;
  if (left <= right) {
    std::memcpy(scratch, first, left * sizeof(Key));
    MergeStreams<false>({scratch, left}, {middle, right}, {first});
  } else {
    std::memcpy(scratch, middle, right * sizeof(Key));
    MergeStreams<true>({scratch + right, right}, {middle, left}, {last});
  }
}

V8_UINT32_PS_AVX2 inline void Rotate(Key* first, Key* middle, Key* last,
                                     Key* scratch, size_t capacity) {
  const size_t left = middle - first;
  const size_t right = last - middle;
  if (left == 0 || right == 0) return;
  if (left <= right && left <= capacity) {
    std::memcpy(scratch, first, left * sizeof(Key));
    std::memmove(first, middle, right * sizeof(Key));
    std::memcpy(first + right, scratch, left * sizeof(Key));
  } else if (right <= capacity) {
    std::memcpy(scratch, middle, right * sizeof(Key));
    std::memmove(first + right, first, left * sizeof(Key));
    std::memcpy(first, scratch, right * sizeof(Key));
  } else {
    Reverse(first, middle);
    Reverse(middle, last);
    Reverse(first, last);
  }
}

V8_UINT32_PS_AVX2 inline void Merge(Key* first, Key* middle, Key* last,
                                    Key* scratch, size_t capacity) {
  if (middle[-1] <= *middle) return;
  if (last[-1] <= *first) {
    Rotate(first, middle, last, scratch, capacity);
    return;
  }
  if (last - first >= 128) {
    first = std::upper_bound(first, middle, *middle);
    last = std::lower_bound(middle, last, middle[-1]);
  }
  const size_t left = middle - first;
  const size_t right = last - middle;
  if (std::min(left, right) <= capacity) {
    MergeBuffered(first, middle, last, scratch);
    return;
  }

  // Find how many left keys belong in the first half of the merged output.
  // Rotate the left suffix past the right prefix. The two halves then merge
  // independently and both fit the scratch budget.
  const size_t half = (left + right) / 2;
  size_t lower = half > right ? half - right : 0;
  size_t upper = std::min(half, left);
  while (lower < upper) {
    const size_t cut = lower + (upper - lower) / 2;
    if (first[cut] <= middle[half - cut - 1]) {
      lower = cut + 1;
    } else {
      upper = cut;
    }
  }
  const size_t right_prefix = half - lower;
  Rotate(first + lower, middle, middle + right_prefix, scratch, capacity);
  MergeBuffered(first, first + lower, first + half, scratch);
  MergeBuffered(first + half, middle + right_prefix, last, scratch);
}

// First differing base-4 digit of the normalized run midpoints.
inline int Power(size_t left, size_t middle, size_t right, size_t count) {
  size_t a = left + middle;
  size_t b = middle + right;
  if (count <= (uint64_t{1} << 32)) {
    const auto digits_a = static_cast<Key>((uint64_t{a} << 31) / count);
    const auto digits_b = static_cast<Key>((uint64_t{b} << 31) / count);
    const Key different = digits_a ^ digits_b;
    if (different != 0) return (2 + __builtin_clz(different)) / 2;
  }
  // Extract bits from a / (2 * count) and b / (2 * count). The array's
  // uint32_t elements ensure doubled remainders and index sums fit size_t.
  for (int bit = 0;; ++bit) {
    if (a >= count) {
      a -= count;
      b -= count;
    } else if (b >= count) {
      return bit / 2 + 1;
    }
    a *= 2;
    b *= 2;
  }
}

struct Boundary {
  size_t start;
  int power;
};

V8_UINT32_PS_AVX2 inline size_t PopRuns(
    Key* keys, Boundary*& top, const Boundary* base, size_t left, size_t middle,
    Key* scratch, size_t capacity) {
  const size_t c = left;
  const size_t b = (--top)->start;
  const int power = top->power;
  if (top == base || top[-1].power != power) {
    Merge(keys + b, keys + c, keys + middle, scratch, capacity);
    return b;
  }
  const size_t a = (--top)->start;
  if (top == base || top[-1].power != power) {
    if (b - a <= middle - c) {
      Merge(keys + a, keys + b, keys + c, scratch, capacity);
      Merge(keys + a, keys + c, keys + middle, scratch, capacity);
    } else {
      Merge(keys + b, keys + c, keys + middle, scratch, capacity);
      Merge(keys + a, keys + b, keys + middle, scratch, capacity);
    }
    return a;
  }
  const size_t start = (--top)->start;
  Merge(keys + start, keys + a, keys + b, scratch, capacity);
  Merge(keys + b, keys + c, keys + middle, scratch, capacity);
  Merge(keys + start, keys + b, keys + middle, scratch, capacity);
  return start;
}

}  // namespace detail

// Accept a monotone array, reversing it when needed. On failure, the array
// stays untouched. This lets callers defer scratch allocation.
V8_UINT32_PS_AVX2 inline bool TrySortSingleRun(uint32_t* keys, size_t count) {
  if (count < 2) return true;
  const bool descending = keys[0] > keys[1];
  const size_t run = detail::RunLength(keys, count, 2, descending);
  if (run == count) {
    if (descending) detail::Reverse(keys, keys + count);
    return true;
  }
  if (descending || keys[0] != keys[run - 1]) return false;
  // A nonincreasing array can start with equal keys.
  if (detail::RunLength(keys, count, run + 1, true) != count) return false;
  detail::Reverse(keys, keys + count);
  return true;
}

// The caller provides ScratchSize(count) writable words disjoint from keys.
V8_UINT32_PS_AVX2 inline void Sort(uint32_t* keys, size_t count,
                                   uint32_t* scratch) {
  if (count < 2) return;
  // Each radix-4 node contributes at most three adjacent run boundaries.
  constexpr size_t kMaxPower = (std::numeric_limits<size_t>::digits + 1) / 2;
  detail::Boundary pending[3 * kMaxPower];
  detail::Boundary* top = pending;
  const size_t capacity = ScratchSize(count);
  size_t left = 0;
  size_t middle = detail::MakeRun(keys, count);
  while (middle < count) {
    const size_t right =
        middle + detail::MakeRun(keys + middle, count - middle);
    const int level = detail::Power(left, middle, right, count);
    while (top != pending && top[-1].power > level) {
      left =
          detail::PopRuns(keys, top, pending, left, middle, scratch, capacity);
    }
    *top++ = {left, level};
    left = middle;
    middle = right;
  }
  while (top != pending) {
    left = detail::PopRuns(keys, top, pending, left, middle, scratch, capacity);
  }
}

#undef V8_UINT32_PS_AVX2

}  // namespace uint32_powersort
}  // namespace internal
}  // namespace v8

#endif  // V8_RUNTIME_UINT32_POWERSORT_H_
