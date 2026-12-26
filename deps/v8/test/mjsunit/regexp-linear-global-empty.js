// Copyright 2026 the V8 project authors. All rights reserved.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Flags: --enable-experimental-regexp-engine
// Flags: --no-default-to-experimental-regexp-engine

// Refilling the result vector must not repeat the last empty match.
function checkEmptyMatches(pattern, subject) {
  const regular = new RegExp(pattern, 'g');
  const linear = new RegExp(pattern, 'gl');
  function positions(re) {
    const offsets = [];
    subject.replace(re, (...args) => {
      offsets.push(args[args.length - 2]);
      return '';
    });
    return offsets;
  }
  assertEquals(positions(regular), positions(linear));
  assertEquals(subject.replace(regular, '<$1>'),
               subject.replace(linear, '<$1>'));
}

for (const size of [30, 31, 32, 63, 64, 128]) {
  checkEmptyMatches('(a?)', 'x'.repeat(size));
}
checkEmptyMatches('(a(b)?)*', 'ab a b '.repeat(40));
checkEmptyMatches('(a?)', '中'.repeat(100));
