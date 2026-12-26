// Copyright 2026 the V8 project authors. All rights reserved.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Flags: --enable-experimental-regexp-engine
// Flags: --experimental-regexp-engine-capture-group-opt
// Flags: --no-default-to-experimental-regexp-engine

function checkCaptureBatch(pattern, subject) {
  const regular = new RegExp(pattern, 'g');
  const linear = new RegExp(pattern, 'gl');
  // Check unmatched captures and offsets as well as the matched text.
  function collect(re) {
    return Array.from(subject.matchAll(re), m => [m.index, ...m]);
  }
  assertEquals(collect(regular), collect(linear));
  assertEquals(subject.replace(regular, '<$1:$2:$3>'),
               subject.replace(linear, '<$1:$2:$3>'));
  function callbacks(re) {
    const calls = [];
    subject.replace(re, (...args) => {
      calls.push(args.slice(0, -1));
      return '';
    });
    return calls;
  }
  assertEquals(callbacks(regular), callbacks(linear));
}

checkCaptureBatch('((a)|(b))+', 'ab ba b a '.repeat(40));
checkCaptureBatch('(a(b)?)*', 'ab a b '.repeat(2));
checkCaptureBatch('((中)|(x))+', 'x中 中x x 中 '.repeat(40));
checkCaptureBatch('([a-z]+):([0-9]+)', 'a:3 foo:27 '.repeat(40));

// Force stack growth while retaining a sibling at every nesting level.
let deep = '(a)';
for (let i = 0; i < 12; ++i) deep = '(' + deep + '|(b))';
checkCaptureBatch(deep + '+', 'ab baa b a '.repeat(12));
