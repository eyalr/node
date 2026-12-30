// Copyright 2026 the V8 project authors. All rights reserved.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef V8_HEAP_BASE_SIMD_SCAN_H_
#define V8_HEAP_BASE_SIMD_SCAN_H_

#include <cstddef>
#include <cstdint>

#if defined(__SSE2__) || defined(_M_X64)
#include <immintrin.h>
#elif defined(__aarch64__) && defined(__ARM_NEON)
#include <arm_neon.h>
#endif

namespace v8::internal {

// Only use these predicates for complete, stable groups of non-atomic slots.
// The build's baseline ISA determines the width, without per-object dispatch.
struct SimdScan {
#if defined(__AVX512F__)
  static constexpr size_t kBytes = 64;
#elif defined(__AVX2__)
  static constexpr size_t kBytes = 32;
#elif defined(__SSE2__) || defined(_M_X64) || \
    (defined(__aarch64__) && defined(__ARM_NEON))
  static constexpr size_t kBytes = 16;
#else
  static constexpr size_t kBytes = 0;
#endif

  static bool IsZero(const void* p) { return TestZero<0>(p); }

  template <size_t SlotSize>
  static bool AllSmis(const void* p) {
    static_assert(SlotSize == 4 || SlotSize == 8);
    return TestZero<SlotSize>(p);
  }

 private:
  template <size_t SlotSize>
  static bool TestZero(const void* p) {
    // Smis have tag zero in the least significant bit of each tagged word.
    constexpr uint64_t mask = SlotSize == 4 ? 0x100000001ULL : 1;
#if defined(__AVX512F__)
    auto v = _mm512_loadu_si512(p);
    return !_mm512_test_epi64_mask(v, SlotSize ? _mm512_set1_epi64(mask) : v);
#elif defined(__AVX2__)
    auto v = _mm256_loadu_si256(static_cast<const __m256i*>(p));
    return _mm256_testz_si256(v, SlotSize ? _mm256_set1_epi64x(mask) : v);
#elif defined(__SSE2__) || defined(_M_X64)
    auto v = _mm_loadu_si128(static_cast<const __m128i*>(p));
    if constexpr (SlotSize) v = _mm_and_si128(v, _mm_set1_epi64x(mask));
    return _mm_movemask_epi8(_mm_cmpeq_epi8(v, _mm_setzero_si128())) == 0xffff;
#elif defined(__aarch64__) && defined(__ARM_NEON)
    auto v = vld1q_u8(static_cast<const uint8_t*>(p));
    if constexpr (SlotSize) {
      v = vandq_u8(v, vreinterpretq_u8_u64(vdupq_n_u64(mask)));
    }
    return vmaxvq_u8(v) == 0;
#else
    (void)mask;
    (void)p;
    return false;
#endif
  }
};

}  // namespace v8::internal

#endif  // V8_HEAP_BASE_SIMD_SCAN_H_
