'use strict';

const common = require('../common.js');
const assert = require('node:assert');

const bench = common.createBenchmark(main, {
  n: [1e4],
  size: [49, 50, 65, 256, 1024],
  order: ['sorted', 'reversed', 'shuffled', 'duplicates', 'late-swap'],
  prefixLength: [0, 128],
  mode: ['construct-and-sort', 'sort', 'sort-again'],
});

function main({ n, size, order, prefixLength, mode }) {
  const prefix = 'a'.repeat(prefixLength);
  const entries = Array.from({ length: size }, (_, index) => [
    `${prefix}key-${String(order === 'duplicates' ? index % 7 : index).padStart(8, '0')}`,
    String(index),
  ]);
  if (order === 'reversed') {
    entries.reverse();
  } else if (order === 'shuffled') {
    let seed = 12345;
    for (let index = entries.length - 1; index > 0; index--) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const other = seed % (index + 1);
      [entries[index], entries[other]] = [entries[other], entries[index]];
    }
  } else if (order === 'late-swap' && size >= 2) {
    [entries[size - 2], entries[size - 1]] = [entries[size - 1], entries[size - 2]];
  }
  const base = new URLSearchParams(entries);
  const expected = entries.slice().sort(([first], [second]) =>
    (first < second ? -1 : first > second ? 1 : 0));

  for (let index = 0; index < 1000; index++) {
    new URLSearchParams(base).sort();
  }
  let result;
  let prepared;
  if (mode !== 'construct-and-sort') {
    prepared = Array.from({ length: n }, () => new URLSearchParams(base));
    if (mode === 'sort-again') {
      for (const params of prepared) params.sort();
    }
  }
  bench.start();
  if (prepared === undefined) {
    for (let index = 0; index < n; index++) {
      result = new URLSearchParams(base);
      result.sort();
    }
  } else {
    for (const params of prepared) params.sort();
    result = prepared[n - 1];
  }
  bench.end(n);
  assert.deepStrictEqual([...result], expected);
  assert.deepStrictEqual([...base], entries);
}
