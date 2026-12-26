'use strict';

const common = require('../common.js');
const assert = require('node:assert/strict');

const bench = common.createBenchmark(main, {
  n: [100],
  size: [100, 10000],
  replacements: [1, 10],
}, { flags: ['--expose-internals'] });

function main({ n, size, replacements }) {
  const { myersDiff } = require('internal/assert/myers_diff');
  const actual = Array.from({ length: size }, (_, index) => `line-${index}`);
  const expected = actual.slice();
  for (let index = 0; index < replacements; index++) {
    const offset = Math.floor((index + 1) * size / (replacements + 1));
    expected[offset] = `replacement-${index}`;
  }

  let result;
  bench.start();
  for (let index = 0; index < n; index++) {
    result = myersDiff(actual, expected, false, 8 * 1024 * 1024);
  }
  bench.end(n);

  assert.strictEqual(result.length, size + replacements);
}
