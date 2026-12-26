'use strict';

require('../common');
const assert = require('node:assert');

for (const size of [48, 49, 64, 1024]) {
  // Sort by UTF-16 code units, preserving duplicate order and live iterators.
  const names = ['', 'e\u0301', '\u00e9', '\ud83d\ude00', '\uffff'];
  const ordered = Array.from({ length: size }, (_, index) => [
    names[Math.floor(index * names.length / size)],
    String(index),
  ]);
  const lateSwap = ordered.slice();
  const boundary = lateSwap.findIndex(([name]) => name === '\uffff');
  [lateSwap[boundary - 1], lateSwap[boundary]] = [lateSwap[boundary], lateSwap[boundary - 1]];

  for (const entries of [ordered, lateSwap]) {
    const url = new URL(`https://example.org/?${new URLSearchParams(entries)}&\uffff=a%20b`);
    const params = url.searchParams;
    const iterator = params.entries();
    const expected = [...params].sort(([first], [second]) =>
      (first < second ? -1 : first > second ? 1 : 0));

    assert.deepStrictEqual(iterator.next().value, expected[0]);
    assert.ok(url.search.endsWith('=a%20b'));
    assert.strictEqual(params.sort(), undefined);
    assert.strictEqual(url.searchParams, params);
    assert.deepStrictEqual([...params], expected);
    assert.deepStrictEqual([...iterator], expected.slice(1));
    assert.strictEqual(url.search, `?${new URLSearchParams(expected)}`);
    assert.ok(url.search.endsWith('=a+b'));
    params.sort();
    assert.deepStrictEqual([...params], expected);
  }
}
