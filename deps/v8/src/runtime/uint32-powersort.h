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
#include <type_traits>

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

using Block = __m256i;

template <typename Key>
constexpr size_t kLanes = sizeof(Block) / sizeof(Key);

template <typename Key>
V8_UINT32_PS_AVX2 inline Block Load(const Key* keys) {
  return _mm256_loadu_si256(reinterpret_cast<const Block*>(keys));
}

template <typename Key>
V8_UINT32_PS_AVX2 inline void Store(Key* keys, Block block) {
  _mm256_storeu_si256(reinterpret_cast<Block*>(keys), block);
}

template <typename Key>
V8_UINT32_PS_AVX2 inline Block ReverseBlock(Block block) {
  if constexpr (sizeof(Key) == 4) {
    return _mm256_permutevar8x32_epi32(
        block, _mm256_setr_epi32(7, 6, 5, 4, 3, 2, 1, 0));
  } else {
    return _mm256_permute4x64_epi64(block, 0x1b);
  }
}

template <typename Key>
V8_UINT32_PS_AVX2 inline void Reverse(Key* first, Key* last) {
  while (last - first >= static_cast<ptrdiff_t>(2 * kLanes<Key>)) {
    last -= kLanes<Key>;
    const Block low = Load(first);
    Store(first, ReverseBlock<Key>(Load(last)));
    Store(last, ReverseBlock<Key>(low));
    first += kLanes<Key>;
  }
  std::reverse(first, last);
}

template <typename Key>
V8_UINT32_PS_AVX2 inline Block GreaterThan(Block left, Block right) {
  // Flip the sign bit to use signed lane comparisons for unsigned keys.
  if constexpr (sizeof(Key) == 4) {
    const Block sign = _mm256_set1_epi32(std::numeric_limits<int32_t>::min());
    return _mm256_cmpgt_epi32(_mm256_xor_si256(left, sign),
                             _mm256_xor_si256(right, sign));
  } else {
    const Block sign = _mm256_set1_epi64x(std::numeric_limits<int64_t>::min());
    return _mm256_cmpgt_epi64(_mm256_xor_si256(left, sign),
                             _mm256_xor_si256(right, sign));
  }
}

template <typename Key>
V8_UINT32_PS_AVX2 inline void MinMax(Block left, Block right, Block& low,
                                     Block& high) {
  if constexpr (sizeof(Key) == 4) {
    low = _mm256_min_epu32(left, right);
    high = _mm256_max_epu32(left, right);
  } else {
    const Block swap = GreaterThan<Key>(left, right);
    low = _mm256_blendv_epi8(left, right, swap);
    high = _mm256_blendv_epi8(right, left, swap);
  }
}

template <typename Key, int distance, int upper_lanes>
V8_UINT32_PS_AVX2 inline Block Exchange(Block block) {
  Block other;
  if constexpr (distance == 4 || (sizeof(Key) == 8 && distance == 2)) {
    other = _mm256_permute2x128_si256(block, block, 0x01);
  } else if constexpr (distance == 2 || sizeof(Key) == 8) {
    other = _mm256_shuffle_epi32(block, 0x4e);
  } else {
    other = _mm256_shuffle_epi32(block, 0xb1);
  }
  Block low, high;
  MinMax<Key>(block, other, low, high);
  return _mm256_blend_epi32(low, high, upper_lanes);
}

template <typename Key>
V8_UINT32_PS_AVX2 inline Block FinishBitonic(Block block) {
  if constexpr (sizeof(Key) == 4) {
    return Exchange<Key, 1, 0xaa>(
        Exchange<Key, 2, 0xcc>(Exchange<Key, 4, 0xf0>(block)));
  } else {
    return Exchange<Key, 1, 0xcc>(Exchange<Key, 2, 0xf0>(block));
  }
}

template <typename Key>
V8_UINT32_PS_AVX2 inline Block SortBlock(Block block) {
  if constexpr (sizeof(Key) == 4) {
    block = Exchange<Key, 1, 0x66>(block);
    block = Exchange<Key, 2, 0x3c>(block);
    block = Exchange<Key, 1, 0x5a>(block);
  } else {
    block = Exchange<Key, 1, 0x3c>(block);
  }
  return FinishBitonic<Key>(block);
}

template <typename Key>
V8_UINT32_PS_AVX2 inline void Split(Block& low, Block& high) {
  MinMax<Key>(low, ReverseBlock<Key>(high), low, high);
  low = FinishBitonic<Key>(low);
  high = FinishBitonic<Key>(high);
}

template <typename Key>
V8_UINT32_PS_AVX2 inline void SortFourBlocks(Key* keys, Block& a, Block& b,
                                             Block& c, Block& d) {
  a = SortBlock<Key>(Load(keys));
  b = SortBlock<Key>(Load(keys + kLanes<Key>));
  c = SortBlock<Key>(Load(keys + 2 * kLanes<Key>));
  d = SortBlock<Key>(Load(keys + 3 * kLanes<Key>));
  Split<Key>(a, b);
  Split<Key>(c, d);
  Split<Key>(a, c);
  Split<Key>(b, d);
  Split<Key>(b, c);
}

template <typename Key>
V8_UINT32_PS_AVX2 inline void SortLeaf(Key* keys) {
  Block a, b, c, d;
  SortFourBlocks(keys, a, b, c, d);
  if constexpr (sizeof(Key) == 8) {
    Block e, f, g, h;
    SortFourBlocks(keys + 4 * kLanes<Key>, e, f, g, h);
    // Merge the even and odd blocks from the two sorted halves, then
    // compare neighboring blocks where the two groups meet.
    Split<Key>(a, e);
    Split<Key>(c, g);
    Split<Key>(c, e);
    Split<Key>(b, f);
    Split<Key>(d, h);
    Split<Key>(d, f);
    Split<Key>(b, c);
    Split<Key>(d, e);
    Split<Key>(f, g);
    Store(keys + 4 * kLanes<Key>, e);
    Store(keys + 5 * kLanes<Key>, f);
    Store(keys + 6 * kLanes<Key>, g);
    Store(keys + 7 * kLanes<Key>, h);
  }
  Store(keys, a);
  Store(keys + kLanes<Key>, b);
  Store(keys + 2 * kLanes<Key>, c);
  Store(keys + 3 * kLanes<Key>, d);
}

// The caller has already checked the first i keys of the run.
template <typename Key>
V8_UINT32_PS_AVX2 inline size_t RunLength(const Key* keys, size_t count,
                                         size_t i, bool descending) {
  for (; count - i >= kLanes<Key>; i += kLanes<Key>) {
    const Block before = Load(keys + i - 1);
    const Block after = Load(keys + i);
    const Block disorder = descending ? GreaterThan<Key>(after, before)
                                      : GreaterThan<Key>(before, after);
    unsigned mask;
    if constexpr (sizeof(Key) == 4) {
      mask = _mm256_movemask_ps(_mm256_castsi256_ps(disorder));
    } else {
      mask = _mm256_movemask_pd(_mm256_castsi256_pd(disorder));
    }
    if (mask != 0) return i + __builtin_ctz(mask);
  }
  while (i < count &&
         (descending ? keys[i - 1] >= keys[i] : keys[i - 1] <= keys[i])) {
    ++i;
  }
  return i;
}

template <typename Key>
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
template <typename Key, bool backward>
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
    remaining -= kLanes<Key>;
    if (backward) {
      edge -= kLanes<Key>;
      return _mm256_xor_si256(ReverseBlock<Key>(Load(edge)),
                              _mm256_set1_epi32(-1));
    } else {
      const Block block = Load(edge);
      edge += kLanes<Key>;
      return block;
    }
  }
};

template <typename Key, bool backward>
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
      edge -= kLanes<Key>;
      const Block restored = _mm256_xor_si256(block, _mm256_set1_epi32(-1));
      Store(edge, ReverseBlock<Key>(restored));
    } else {
      Store(edge, block);
      edge += kLanes<Key>;
    }
  }

  void Append(Input<Key, backward> input) {
    if (input.remaining == 0 || edge == input.edge) return;
    if (backward) {
      std::memmove(edge - input.remaining, input.edge - input.remaining,
                   input.remaining * sizeof(Key));
    } else {
      std::memmove(edge, input.edge, input.remaining * sizeof(Key));
    }
  }
};

template <typename Key, bool backward>
inline Input<Key, backward>& Earlier(Input<Key, backward>& left,
                                     Input<Key, backward>& right) {
  if (right.remaining == 0 ||
      (left.remaining != 0 && left.Head() <= right.Head())) {
    return left;
  }
  return right;
}

template <typename Key, bool backward>
V8_UINT32_PS_AVX2 inline void MergeStreams(Input<Key, backward> saved,
                                           Input<Key, backward> in_place,
                                           Output<Key, backward> out) {
  if (saved.remaining >= kLanes<Key> && in_place.remaining >= kLanes<Key>) {
    Block low = saved.Take();
    Block carry = in_place.Take();
    Split<Key>(low, carry);
    out.Push(low);

    // Carry contains the largest keys already loaded. Choose the next block
    // by the two unread heads. Output cannot overtake the unread in-place
    // stream while carry is full.
    for (;;) {
      auto& next = Earlier(saved, in_place);
      if (next.remaining < kLanes<Key>) break;
      Block incoming = next.Take();
      Split<Key>(carry, incoming);
      out.Push(carry);
      carry = incoming;
    }

    alignas(32) Key tail[kLanes<Key>];
    Store(tail, carry);
    size_t at = 0;
    while (at < kLanes<Key> && (saved.remaining || in_place.remaining)) {
      auto& next = Earlier(saved, in_place);
      if (tail[at] <= next.Head()) {
        out.Push(tail[at++]);
      } else {
        out.Push(next.Pop());
      }
    }
    while (at < kLanes<Key>) out.Push(tail[at++]);
  }

  while (saved.remaining && in_place.remaining) {
    out.Push(Earlier(saved, in_place).Pop());
  }
  out.Append(saved.remaining ? saved : in_place);
}

template <typename Key>
V8_UINT32_PS_AVX2 inline void MergeBuffered(Key* first, Key* middle, Key* last,
                                            Key* scratch) {
  if (first == middle || middle == last || middle[-1] <= *middle) return;
  const size_t left = middle - first;
  const size_t right = last - middle;
  if (left <= right) {
    std::memcpy(scratch, first, left * sizeof(Key));
    MergeStreams<Key, false>({scratch, left}, {middle, right}, {first});
  } else {
    std::memcpy(scratch, middle, right * sizeof(Key));
    MergeStreams<Key, true>({scratch + right, right}, {middle, left}, {last});
  }
}

template <typename Key>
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

template <typename Key, bool bounded_scratch>
V8_UINT32_PS_AVX2 inline void Merge(Key* first, Key* middle, Key* last,
                                    Key* scratch, size_t capacity) {
  if constexpr (bounded_scratch) {
    // Recursive splits can leave either input run empty.
    if (first == middle || middle == last) return;
  }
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
  // independently. With quarter-length scratch they both fit immediately.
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
  if constexpr (bounded_scratch) {
    Merge<Key, true>(first, first + lower, first + half, scratch, capacity);
    Merge<Key, true>(first + half, middle + right_prefix, last, scratch,
                     capacity);
  } else {
    MergeBuffered(first, first + lower, first + half, scratch);
    MergeBuffered(first + half, middle + right_prefix, last, scratch);
  }
}

// First differing base-4 digit of the normalized run midpoints.
inline int Power(size_t left, size_t middle, size_t right, size_t count) {
  size_t a = left + middle;
  size_t b = middle + right;
  if (count <= (uint64_t{1} << 32)) {
    const auto digits_a = static_cast<uint32_t>((uint64_t{a} << 31) / count);
    const auto digits_b = static_cast<uint32_t>((uint64_t{b} << 31) / count);
    const uint32_t different = digits_a ^ digits_b;
    if (different != 0) return (2 + __builtin_clz(different)) / 2;
  }
  // Extract bits from a / (2 * count) and b / (2 * count). The array's
  // Array element widths ensure doubled remainders and index sums fit size_t.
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

template <typename Key, bool bounded_scratch>
V8_UINT32_PS_AVX2 inline size_t PopRuns(
    Key* keys, Boundary*& top, const Boundary* base, size_t left, size_t middle,
    Key* scratch, size_t capacity) {
  const size_t c = left;
  const size_t b = (--top)->start;
  const int power = top->power;
  if (top == base || top[-1].power != power) {
    Merge<Key, bounded_scratch>(keys + b, keys + c, keys + middle,
                                scratch, capacity);
    return b;
  }
  const size_t a = (--top)->start;
  if (top == base || top[-1].power != power) {
    if (b - a <= middle - c) {
      Merge<Key, bounded_scratch>(keys + a, keys + b, keys + c,
                                  scratch, capacity);
      Merge<Key, bounded_scratch>(keys + a, keys + c, keys + middle,
                                  scratch, capacity);
    } else {
      Merge<Key, bounded_scratch>(keys + b, keys + c, keys + middle,
                                  scratch, capacity);
      Merge<Key, bounded_scratch>(keys + a, keys + b, keys + middle,
                                  scratch, capacity);
    }
    return a;
  }
  const size_t start = (--top)->start;
  Merge<Key, bounded_scratch>(keys + start, keys + a, keys + b,
                              scratch, capacity);
  Merge<Key, bounded_scratch>(keys + b, keys + c, keys + middle,
                              scratch, capacity);
  Merge<Key, bounded_scratch>(keys + start, keys + b, keys + middle,
                              scratch, capacity);
  return start;
}

template <typename Key, bool bounded_scratch>
V8_UINT32_PS_AVX2 inline void SortImpl(Key* keys, size_t count, Key* scratch,
                                       size_t capacity) {
  static_assert(std::is_same_v<Key, uint32_t> || std::is_same_v<Key, uint64_t>);
  if (count < 2) return;
  // Each radix-4 node contributes at most three adjacent run boundaries.
  constexpr size_t kMaxPower = (std::numeric_limits<size_t>::digits + 1) / 2;
  Boundary pending[3 * kMaxPower];
  Boundary* top = pending;
  size_t left = 0;
  size_t middle = MakeRun(keys, count);
  while (middle < count) {
    const size_t right =
        middle + MakeRun(keys + middle, count - middle);
    const int level = Power(left, middle, right, count);
    while (top != pending && top[-1].power > level) {
      left = PopRuns<Key, bounded_scratch>(keys, top, pending, left, middle,
                                           scratch, capacity);
    }
    *top++ = {left, level};
    left = middle;
    middle = right;
  }
  while (top != pending) {
    left = PopRuns<Key, bounded_scratch>(keys, top, pending, left, middle,
                                         scratch, capacity);
  }
}

}  // namespace detail

// Accept a monotone array, reversing it when needed. On failure, the array
// stays untouched. This lets callers defer scratch allocation.
template <typename Key>
V8_UINT32_PS_AVX2 inline bool TrySortSingleRun(Key* keys, size_t count) {
  static_assert(std::is_same_v<Key, uint32_t> || std::is_same_v<Key, uint64_t>);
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

// Key is an unsigned 32- or 64-bit integer. The caller provides
// ScratchSize(count) writable keys disjoint from the input.
template <typename Key>
V8_UINT32_PS_AVX2 inline void Sort(Key* keys, size_t count, Key* scratch) {
  detail::SortImpl<Key, false>(keys, count, scratch, ScratchSize(count));
}

// Split merges until each half fits the given scratch space. The caller
// provides capacity writable keys disjoint from the input.
template <typename Key>
V8_UINT32_PS_AVX2 inline void SortWithLimitedScratch(Key* keys, size_t count,
                                                     Key* scratch,
                                                     size_t capacity) {
  detail::SortImpl<Key, true>(keys, count, scratch, capacity);
}

#undef V8_UINT32_PS_AVX2

}  // namespace uint32_powersort
}  // namespace internal
}  // namespace v8

#endif  // V8_RUNTIME_UINT32_POWERSORT_H_
