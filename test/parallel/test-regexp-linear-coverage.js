// Flags: --enable-experimental-regexp-engine --experimental-regexp-engine-capture-group-opt
'use strict';

require('../common');
const assert = require('node:assert/strict');

function compare(source, flags, inputs) {
  const normal = new RegExp(source, flags);
  const linear = new RegExp(source, flags + 'l');
  assert.strictEqual(linear.linear, true);
  for (const string of inputs) {
    for (const start of [0, 1, 2, string.length]) {
      normal.lastIndex = linear.lastIndex = start;
      assert.deepStrictEqual(linear.exec(string), normal.exec(string));
      assert.strictEqual(linear.lastIndex, normal.lastIndex);
    }
    if (normal.global) {
      normal.lastIndex = linear.lastIndex = 0;
      assert.deepStrictEqual(string.match(linear), string.match(normal));
      assert.strictEqual(string.replace(linear, '[$&]'),
                         string.replace(normal, '[$&]'));
    }
  }
}

const text = ['ABCD:abcd', 'aBAb', 'aab', 'ABC', 'a\u2603Ab', ''];
compare('(?<=(a))b', 'dgi', text);
compare('(?<=a)[b-z]', 'gi', text);
compare('(?<=(a))b', 'diy', text);
compare('(?<!a)(b)', 'gi', text);
compare('(?=a)(?:b|a)', 'g', text);
compare('(?<=a)(?=b)b', 'g', text);
compare('(?<first>[a-f]+)([0-9]+)?', 'dgi', text);
compare('([A-F:.0-9]{1,45})', 'di', ['::FFFF', 'a'.repeat(50), 'z']);
compare('[^a-z]+', 'gi', ['\u017f\u212a', 'HeLLo', '123aBc']);
compare('(?:\u00e5|\u03c3)+', 'di', ['\u00c5', '\u03a3\u03c2', 's']);
compare('(?=A)', 'gi', text);

for (const [source, flags] of [
  ['(a)\\1', 'l'],
  ['(?i:a)', 'l'],
  ['(?-i:a)', 'il'],
  ['[a-f]{65}', 'l'],
  ['(?:[a-f]{32}){2}', 'l'],
  ['.', 'ul'],
]) {
  assert.throws(() => new RegExp(source, flags), SyntaxError);
}
