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
  const subject = 'aB ab A';
  const re = new RegExp('(?<first>a)(b)?', 'digl');
  const matches = Array.from(subject.matchAll(re));
  assertEquals(3, matches.length);
  assertEquals([0, 1], matches[0].indices.groups.first);
  assertEquals([1, 2], matches[0].indices[2]);
  assertEquals([6, 7], matches[2].indices.groups.first);
  assertEquals(undefined, matches[2].indices[2]);
}
