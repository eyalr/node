// Copyright 2026 the V8 project authors. All rights reserved.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef V8_HEAP_BASE_SIMD_SCAN_H_
#define V8_HEAP_BASE_SIMD_SCAN_H_

#include <cstddef>
#include <cstdint>

#if (defined(__SSE2__) && (defined(__i386__) || defined(__x86_64__))) || \
    (defined(_M_X64) && !defined(_M_ARM64EC)) || \
    (defined(_M_IX86_FP) && _M_IX86_FP >= 2)
#include <emmintrin.h>
#define V8_GC_SCAN_SSE2 1
#endif

namespace v8::internal {

// Scan only stable, non-atomic memory. Return the length in bytes of the
// matching prefix of complete groups. The caller handles mixed groups and
// tails with its existing scalar loop.
struct SimdScan {
  static constexpr size_t kGroupBytes = 32;
#ifdef V8_GC_SCAN_SSE2
  static constexpr bool kEnabled = true;
#else
  static constexpr bool kEnabled = false;
#endif

  static size_t SkipZeros(const void* p, size_t bytes) {
    return Scan<0>(p, bytes);
  }

  template <size_t SlotSize>
  static size_t SkipSmis(const void* p, size_t bytes) {
    static_assert(SlotSize == 4 || SlotSize == 8);
    return Scan<SlotSize>(p, bytes);
  }

 private:
  template <size_t SlotSize>
  static size_t Scan(const void* p, size_t bytes) {
#ifdef V8_GC_SCAN_SSE2
    const auto* data = static_cast<const uint8_t*>(p);
    size_t i = 0;
    for (; bytes - i >= kGroupBytes; i += kGroupBytes) {
      auto lo = _mm_loadu_si128(reinterpret_cast<const __m128i*>(data + i));
      auto hi = _mm_loadu_si128(reinterpret_cast<const __m128i*>(data + i + 16));
      auto v = _mm_or_si128(lo, hi);
      // For tagged slots, move the tag bit into the sign position of
      // each lane so movemask tests just that bit.
      if constexpr (SlotSize == 8) {
        if (_mm_movemask_pd(_mm_castsi128_pd(_mm_slli_epi64(v, 63)))) break;
      } else if constexpr (SlotSize == 4) {
        if (_mm_movemask_ps(_mm_castsi128_ps(_mm_slli_epi32(v, 31)))) break;
      } else if (_mm_movemask_epi8(_mm_cmpeq_epi8(v, _mm_setzero_si128())) !=
                 0xffff) {
        break;
      }
    }
    return i;
#else
    (void)p;
    (void)bytes;
    return 0;
#endif
  }
};

}  // namespace v8::internal

#undef V8_GC_SCAN_SSE2

#endif  // V8_HEAP_BASE_SIMD_SCAN_H_
