// Copyright 2026 the V8 project authors. All rights reserved.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef V8_REGEXP_REGEXP_SEARCH_WINDOW_INL_H_
#define V8_REGEXP_REGEXP_SEARCH_WINDOW_INL_H_

#include "src/objects/js-regexp-inl.h"
#include "src/objects/string-inl.h"
#include "src/regexp/regexp-search-window.h"

namespace v8::internal::regexp_search {

inline int FirstStart(Tagged<IrRegExpData> data, Tagged<String> subject,
                      int from) {
  if (from < 0 || static_cast<uint32_t>(from) > subject->length() ||
      subject->length() - static_cast<uint32_t>(from) < 256 ||
      data->backtrack_limit() != JSRegExp::kNoBacktrackLimit) return from;
  RegExpFlags flags = JSRegExp::AsRegExpFlags(data->flags());
  if (IsSticky(flags) || IsIgnoreCase(flags) || IsEitherUnicode(flags)) {
    return from;
  }
  DisallowGarbageCollection no_gc;
  Tagged<String> source = data->source();
  if (!source->IsFlat() || !subject->IsFlat()) return from;
  auto pattern = source->GetFlatContent(no_gc);
  auto text = subject->GetFlatContent(no_gc);
  if (!pattern.IsOneByte() || !text.IsOneByte()) return from;
  auto bytes = pattern.ToOneByteVector();
  auto input = text.ToOneByteVector();
  return Window{bytes.begin(), bytes.end()}.Start(input.begin(), input.length(),
                                                  from);
}

}  // namespace v8::internal::regexp_search

#endif  // V8_REGEXP_REGEXP_SEARCH_WINDOW_INL_H_
