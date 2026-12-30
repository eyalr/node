// Copyright 2026 the V8 project authors. All rights reserved.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef V8_RUNTIME_FLOAT_POWERSORT_H_
#define V8_RUNTIME_FLOAT_POWERSORT_H_

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <memory>
#include <new>

#include "src/runtime/uint32-powersort.h"

namespace v8::internal::float_powersort {

#define V8_FLOAT_PS_AVX2 __attribute__((target("avx2")))

namespace detail {

template <typename Key>
constexpr Key kSign = Key{1} << (std::numeric_limits<Key>::digits - 1);

template <typename Key>
constexpr Key kInfinity =
    sizeof(Key) == 4 ? static_cast<Key>(0x7f800000)
                     : static_cast<Key>(0x7ff0000000000000);

template <typename Key>
V8_FLOAT_PS_AVX2 inline __m256i Broadcast(Key value) {
  if constexpr (sizeof(Key) == 4) {
    return _mm256_set1_epi32(static_cast<int32_t>(value));
  } else {
    return _mm256_set1_epi64x(static_cast<int64_t>(value));
  }
}

template <typename Key>
V8_FLOAT_PS_AVX2 inline __m256i SignedGreaterThan(__m256i left,
                                                  __m256i right) {
  if constexpr (sizeof(Key) == 4) {
    return _mm256_cmpgt_epi32(left, right);
  } else {
    return _mm256_cmpgt_epi64(left, right);
  }
}

template <typename Key>
V8_FLOAT_PS_AVX2 inline bool HasNaN(const Key* bits, size_t count) {
  namespace simd = uint32_powersort::detail;
  // Reject an existing NaN suffix without scanning the whole array.
  if (count != 0 && (bits[count - 1] & ~kSign<Key>) > kInfinity<Key>) {
    return true;
  }
  const __m256i sign = Broadcast(kSign<Key>);
  const __m256i infinity = Broadcast(kInfinity<Key>);
  size_t i = 0;
  for (; count - i >= simd::kLanes<Key>; i += simd::kLanes<Key>) {
    const __m256i magnitude = _mm256_andnot_si256(sign, simd::Load(bits + i));
    const __m256i is_nan = SignedGreaterThan<Key>(magnitude, infinity);
    if (!_mm256_testz_si256(is_nan, is_nan)) return true;
  }
  for (; i < count; ++i) {
    if ((bits[i] & ~kSign<Key>) > kInfinity<Key>) return true;
  }
  return false;
}

// For IEEE binary32 and binary64, complement the negative encodings and flip
// the sign bit on the nonnegative encodings. The resulting unsigned keys sort
// in numeric order, with -0 immediately before +0. Undo the mapping after the
// sort so that all encodings, including subnormals, are preserved exactly.
template <typename Key, bool decoding>
V8_FLOAT_PS_AVX2 inline void Transform(Key* bits, size_t count) {
  namespace simd = uint32_powersort::detail;
  const __m256i sign = Broadcast(kSign<Key>);
  const __m256i zero = _mm256_setzero_si256();
  size_t i = 0;
  for (; count - i >= simd::kLanes<Key>; i += simd::kLanes<Key>) {
    const __m256i block = simd::Load(bits + i);
    __m256i complement = SignedGreaterThan<Key>(zero, block);
    if constexpr (decoding) {
      complement = _mm256_xor_si256(complement, _mm256_set1_epi32(-1));
    }
    simd::Store(bits + i,
                _mm256_xor_si256(block, _mm256_or_si256(sign, complement)));
  }
  for (; i < count; ++i) {
    const Key value = bits[i];
    const bool negative = (value & kSign<Key>) != 0;
    bits[i] = value ^ (negative != decoding ? ~Key{0} : kSign<Key>);
  }
}

}  // namespace detail

// The caller checks AVX2 support. Leave NaNs to the existing comparison sort
// to preserve its handling of payloads.
template <typename Key>
V8_FLOAT_PS_AVX2 inline bool TrySort(Key* bits, size_t count) {
  if (detail::HasNaN(bits, count)) return false;
  detail::Transform<Key, false>(bits, count);
  if (uint32_powersort::TrySortSingleRun(bits, count)) {
    detail::Transform<Key, true>(bits, count);
    return true;
  }

  constexpr size_t kMaxScratchBytes = 256 * 1024;
  const size_t capacity = std::min(uint32_powersort::ScratchSize(count),
                                  kMaxScratchBytes / sizeof(Key));
  std::unique_ptr<Key[]> scratch(new (std::nothrow) Key[capacity]);
  if (scratch) {
    uint32_powersort::SortWithLimitedScratch(bits, count, scratch.get(),
                                             capacity);
  }
  detail::Transform<Key, true>(bits, count);
  return static_cast<bool>(scratch);
}

#undef V8_FLOAT_PS_AVX2

}  // namespace v8::internal::float_powersort

#endif  // V8_RUNTIME_FLOAT_POWERSORT_H_
