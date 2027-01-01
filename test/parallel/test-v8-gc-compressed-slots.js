// Flags: --expose-gc
'use strict';
require('../common');
const assert = require('node:assert/strict');

// Keep each object alive only through its array. Vary the first reference,
// include consecutive mixed groups, and end at every possible short tail.
function makeArrays() {
  const arrays = [];
  for (let length = 1; length <= 81; ++length) {
    for (let lane = 0; lane < 16; ++lane) {
      const array = new Array(length);
      for (let i = 0; i < length; ++i) {
        array[i] = i % 16 === lane ? { length, i } : -i - 1;
      }
      arrays.push(array);
    }
  }
  return arrays;
}

const arrays = makeArrays();
const dense = Array.from({ length: 129 }, (_, i) => ({ i }));
const mixed = Array.from({ length: 127 }, (_, i) => (i % 2 ? dense[i] : i));
// Two references per group exercise both mask iterations. The next
// group has three references, followed by a short tail.
const pairs = new Array(51).fill(0);
const indexes = [0, 15, 21, 22, 33, 39, 47, 50];
for (const i of indexes) pairs[i] = { i };
const sparse = new Array(257);
sparse[256] = dense[128];

// Exercise both copying and promotion, then check the updated references
// after a major collection.
global.gc({ type: 'minor' });
global.gc({ type: 'minor' });
global.gc();
let next = 0;
for (let length = 1; length <= 81; ++length) {
  for (let lane = 0; lane < 16; ++lane) {
    const array = arrays[next++];
    for (let i = 0; i < length; ++i) {
      if (i % 16 === lane) {
        assert.strictEqual(array[i].length, length);
        assert.strictEqual(array[i].i, i);
      } else {
        assert.strictEqual(array[i], -i - 1);
      }
    }
  }
}
for (let i = 0; i < dense.length; ++i) assert.strictEqual(dense[i].i, i);
for (let i = 0; i < mixed.length; ++i)
  assert.strictEqual(mixed[i], i % 2 ? dense[i] : i);
for (const i of indexes) assert.strictEqual(pairs[i].i, i);
assert.strictEqual(sparse[256], dense[128]);
assert.strictEqual(255 in sparse, false);
