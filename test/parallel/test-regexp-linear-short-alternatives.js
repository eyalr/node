// Flags: --enable-experimental-regexp-engine --experimental-regexp-engine-capture-group-opt
'use strict';

require('../common');
const assert = require('node:assert/strict');

const sources = [
  '\\r?\\n|\\r(?!\\n)|\\u2028|\\u2029',
  'ab|a',
  'a|ab',
  'a?b|a(?!b)|c|d',
  'a??a',
  'ab|a(?!b)|a(?=a)',
  'a(?=b)|ab',
  'a(?!b)|ab',
  '[a-c](?![a-b])',
  'a(?!bc)',
  'a(?=b$)',
  'a|',
  '(a)b',
  '^ab',
  'a?b|b?c|c?d|d?e|e?f|f?g|g?h|h?i|i?j',
];

const inputs = [
  '', 'a', 'ab', 'abc', 'aababa', '\r', '\r\n', '\r\r\n\n',
  'xy\r\nz\r'.repeat(200), 'aba'.repeat(150),
  '\u2028ab\u2029', '\ud800a\udc00', 'a'.repeat(65535) + 'b',
];

for (const source of sources) {
  for (const flags of ['g', 'dg', 'dy', 'd']) {
    const normal = new RegExp(source, flags);
    const linear = new RegExp(source, flags + 'l');
    for (const input of inputs) {
      for (const start of [0, 1, input.length >>> 1, input.length]) {
        normal.lastIndex = linear.lastIndex = start;
        assert.deepStrictEqual(linear.exec(input), normal.exec(input));
        assert.strictEqual(linear.lastIndex, normal.lastIndex);
      }
      if (normal.global && input.length < 1000) {
        normal.lastIndex = linear.lastIndex = 0;
        assert.deepStrictEqual([...input.matchAll(linear)],
                               [...input.matchAll(normal)]);
      }
    }
  }
}
