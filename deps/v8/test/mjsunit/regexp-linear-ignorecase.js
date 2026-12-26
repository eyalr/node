// Copyright 2026 the V8 project authors. All rights reserved.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Flags: --enable-experimental-regexp-engine
// Flags: --no-default-to-experimental-regexp-engine

function checkFold(pattern, flags, input) {
  function collect(re) {
    if (re.global) {
      return Array.from(input.matchAll(re), m => [m.index, ...m]);
    }
    const m = re.exec(input);
    return m === null ? null : [m.index, ...m];
  }
  assertEquals(collect(new RegExp(pattern, flags)),
               collect(new RegExp(pattern, flags + 'l')));
}

if (typeof Intl !== 'undefined') {
  checkFold('(aBc)([d-f]+)', 'gi', 'aBcDeF x ABCDEF');
  checkFold('([^a-z]+)', 'gi', 'abcKkKſsz');
  checkFold('(k|s|ß)', 'gi', 'kKKſsSßẞss');
  checkFold('([Σµω])', 'gi', 'σςΣμΜµΩωΩ');
  checkFold('[^éΣ]+', 'gi', '1éÉςσΣ2');
  checkFold('(?i:a)(?-i:b)c', 'g', 'Abc ABC abC');
  checkFold('(?-i:a)bc', 'gi', 'ABC aBC');
  checkFold('(?i:(?<=ab)c)d', '', 'ABCd');
  checkFold('(?-i:(?<=ab)c)d', 'i', 'ABCd abcD');
  checkFold('(?i:(?=(a))a)b', '', 'Ab');
}
