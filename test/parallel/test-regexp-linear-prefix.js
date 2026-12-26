// Flags: --enable-experimental-regexp-engine --experimental-regexp-engine-capture-group-opt
'use strict';

require('../common');
const assert = require('node:assert/strict');

const cases = [
  'xyz',
  'x[bd]z',
  '[a-z]#ABC',
  '/[*/]#\\s+(?<name>[a-z]+)',
  'ab[0-9a-zA-Z_]d',
  'abc$',
  'abc(?=d)',
  '(?:abc|xyz)',
  'a.cde',
  '[^x]bcd',
  '\\x00xy',
];

for (const source of cases) {
  for (const flags of ['dg', 'dy', 'dgi']) {
    const normal = new RegExp(source, flags);
    const linear = new RegExp(source, flags + 'l');
    for (const n of [0, 253, 255, 256, 257, 65535, 65536, 65537]) {
      const prefix = '_'.repeat(n);
      const text = prefix + 'xyz! xbz a#ABC /*# hello //# test abc abcd ' +
                   'abcde \x00xy ab1d xyz';
      for (const start of [0, 1, n, n + 1, text.length]) {
        normal.lastIndex = linear.lastIndex = start;
        assert.deepStrictEqual(linear.exec(text), normal.exec(text));
        assert.strictEqual(linear.lastIndex, normal.lastIndex);
      }
      if (normal.global) {
        for (const subject of [prefix + 'xy', text, '\u2603' + text]) {
          normal.lastIndex = linear.lastIndex = 0;
          assert.deepStrictEqual(subject.match(linear), subject.match(normal));
        }
      }
    }
  }
}
