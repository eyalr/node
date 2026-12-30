// Flags: --expose-gc
'use strict';
require('../common');
const assert = require('node:assert/strict');

// Exercise short tails and every position around a vector boundary. Leave
// some arrays entirely filled with Smis, including negative values.
const arrays = [];
for (let length = 1; length <= 65; ++length) {
  for (let index = 0; index <= length; ++index) {
    const values = Array.from({ length }, (_, i) => -i - 1);
    if (index < length) values[index] = { index };
    arrays.push(values);
  }
}
global.gc({ type: 'minor' });
global.gc();
let n = 0;
for (let length = 1; length <= 65; ++length) {
  for (let index = 0; index <= length; ++index) {
    const values = arrays[n++];
    for (let i = 0; i < length; ++i) {
      if (i === index) assert.strictEqual(values[i].index, index);
      else assert.strictEqual(values[i], -i - 1);
    }
  }
}

// Keep young objects alive solely through sparse old-to-young slots.
const old = new Array(65536).fill(0);
global.gc();
for (let round = 0; round < 4; ++round) {
  for (let i = round; i < old.length; i += 1023) old[i] = { i, round };
  global.gc({ type: 'minor' });
  for (let i = round; i < old.length; i += 1023) {
    assert.strictEqual(old[i].i, i);
    assert.strictEqual(old[i].round, round);
  }
}
global.gc();
for (let i = 0; i < old.length; ++i) {
  if (i % 1023 < 4) assert.strictEqual(old[i].i, i);
  else assert.strictEqual(old[i], 0);
}
