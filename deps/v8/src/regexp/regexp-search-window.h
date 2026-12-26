// Copyright 2026 the V8 project authors. All rights reserved.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef V8_REGEXP_REGEXP_SEARCH_WINDOW_H_
#define V8_REGEXP_REGEXP_SEARCH_WINDOW_H_

#include <cstdint>
#include <cstring>

namespace v8::internal::regexp_search {

// Recognize restricted prefixes of already valid, case-sensitive patterns of the
// form ([class][class]{m,n})literal. The capture and first class are optional.
// Reject every unfamiliar construct, including alternatives and assertions.
// All offsets refer to the original subject. Irregexp keeps the captures.
struct Window {
  const uint8_t* p;
  const uint8_t* end;

  bool Eat(uint8_t c) {
    if (p == end || *p != c) return false;
    ++p;
    return true;
  }

  static bool IsWord(uint8_t c) {
    return ('a' <= c && c <= 'z') || ('A' <= c && c <= 'Z') ||
           ('0' <= c && c <= '9') || c == '_' || c == '$';
  }

  bool Class(uint8_t* membership) {
    if (!Eat('[')) return false;
    while (p != end && IsWord(*p)) {
      int lo = *p++, hi = lo;
      if (Eat('-')) {
        if (p == end || !IsWord(*p) || *p < lo) return false;
        hi = *p++;
      }
      if (membership) std::memset(membership + lo, 1, hi - lo + 1);
    }
    return Eat(']');
  }

  int Bound() {
    int n = 0;
    const uint8_t* start = p;
    while (p != end && *p >= '0' && *p <= '9') {
      n = 10 * n + *p++ - '0';
      if (n > 4096) return -1;
    }
    return start != p ? n : -1;
  }

  bool ReadLiteral(uint8_t* literal, int* length) {
    while (p != end) {
      if (*length == 32) return false;
      if (Eat('\\')) {
        if (p == end || (*p != '.' && *p != '(' && *p != ')' &&
                         *p != '/' && *p != '\\')) return false;
      } else if (!IsWord(*p) || *p == '$') {
        return false;
      }
      literal[(*length)++] = *p++;
    }
    return true;
  }

  // Four membership bits select the leading and trailing run lengths.
  // For min >= 4, a qualifying run cannot hide inside a mixed block.
  static int FindRun(const uint8_t* s, int n, int min,
                     const uint8_t* member) {
    static constexpr uint8_t lead[] = {0, 1, 0, 2, 0, 1, 0, 3,
                                       0, 1, 0, 2, 0, 1, 0, 4};
    static constexpr uint8_t tail[] = {0, 0, 0, 0, 0, 0, 0, 0,
                                       1, 1, 1, 1, 2, 2, 3, 4};
    int pos = 0, run = 0;
    while (n - pos >= 4) {
      int bits = member[s[pos]] | (member[s[pos + 1]] << 1) |
                 (member[s[pos + 2]] << 2) | (member[s[pos + 3]] << 3);
      if (run + lead[bits] >= min) return pos - run;
      run = bits == 15 ? run + 4 : tail[bits];
      pos += 4;
    }
    for (; pos < n; ++pos) {
      run = member[s[pos]] ? run + 1 : 0;
      if (run == min) return pos + 1 - min;
    }
    return -1;
  }

  // A leading mandatory run can be followed by more tokens. Reject any
  // alternative or optional enclosing group before ignoring the suffix.
  bool HasRequiredPrefix(bool capture) const {
    if (p == end || *p != ' ') return false;
    for (const uint8_t* q = p; q != end; ++q) {
      if (*q == '|') return false;
      if (capture && *q == ')' && q + 1 != end &&
          (q[1] == '?' || q[1] == '*' || q[1] == '{')) return false;
    }
    return true;
  }

  // Return a safe lower bound, or -1 if no match can exist.
  int Start(const uint8_t* text, int size, int from) {
    if (from < 0 || size - from < 256 || end - p > 128) return from;

    Eat('^');
    bool capture = Eat('(');
    const uint8_t* repeated = p;
    if (!Class(nullptr)) return from;
    int prefix = 0;
    if (p != end && *p == '[') {
      repeated = p;
      if (!Class(nullptr)) return from;
      prefix = 1;
    }
    if (!Eat('{')) return from;
    int min = Bound();
    int max = Eat(',') ? Bound() : min;
    if (min < 0 || max < min || !Eat('}')) return from;
    uint8_t literal[32];
    int len = 0;
    if (!HasRequiredPrefix(capture)) {
      if (capture && !Eat(')')) return from;
      if (!ReadLiteral(literal, &len)) return from;
    }
    if (min >= 8) {
      uint8_t member[256] = {};
      p = repeated;
      if (!Class(member)) return from;
      if (size - from < prefix) return -1;
      int offset = FindRun(text + from + prefix, size - from - prefix, min,
                           member);
      return offset < 0 ? -1 : from + offset;
    }
    return from;
  }
};

}  // namespace v8::internal::regexp_search

#endif  // V8_REGEXP_REGEXP_SEARCH_WINDOW_H_
