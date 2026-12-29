'use strict';

require('../common');
const assert = require('node:assert/strict');

const ascending = (a, b) => a - b;
const descending = (a, b) => b - a;

function randomValues(length) {
  let state = 0x12345678;
  return Array.from({ length }, (_, index) => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    // Mix duplicate boundary values with values spanning all 32 bits.
    switch (index % 11) {
      case 0: return 0;
      case 1: return 0x7fffffff;
      case 2: return 0x80000000;
      case 3: return 0xffffffff;
      default: return state >>> 0;
    }
  });
}

function checkSort(view, values) {
  view.set(values);
  const expected = values.slice().sort(ascending);
  assert.strictEqual(view.sort(), view);
  assert.deepStrictEqual(Array.from(view), expected);
}

for (const length of [0, 1, 2, 7, 8, 9, 127, 128, 129, 1023, 1024, 1025,
                      4095, 4096, 4097, 32769]) {
  checkSort(new Uint32Array(length), randomValues(length));
}

const length = 4099;
const sorted = Array.from({ length }, (_, i) => 0x7ffff000 + i);
const reversed = sorted.slice().reverse();
const reversedWithTies = reversed.map((value) => (value & 0xfffffffc) >>> 0);
const alternatingRuns = Array.from({ length }, (_, i) => {
  const run = Math.floor(i / 41);
  const offset = i % 41;
  return (run % 2 === 0 ? 0x80000000 : 0) + 64 * run + offset;
});
for (const values of [sorted, reversed, reversedWithTies, alternatingRuns,
                      Array(length).fill(0xffffffff)]) {
  checkSort(new Uint32Array(length), values);
}

{
  // Start on an element boundary that is not SIMD aligned. Sorting the view
  // must also preserve elements before and after its range.
  const backing = new Uint32Array(length + 2);
  backing[0] = 0xcafef00d;
  backing[length + 1] = 0xdeadbeef;
  checkSort(backing.subarray(1, length + 1), randomValues(length));
  assert.strictEqual(backing[0], 0xcafef00d);
  assert.strictEqual(backing[length + 1], 0xdeadbeef);
}

{
  const values = randomValues(length);
  const input = Uint32Array.from(values);
  const result = input.toSorted();
  assert.notStrictEqual(result, input);
  assert.deepStrictEqual(Array.from(result), values.slice().sort(ascending));
  assert.deepStrictEqual(Array.from(input), values);

  let comparisons = 0;
  assert.strictEqual(input.sort((a, b) => {
    comparisons++;
    return descending(a, b);
  }), input);
  assert.ok(comparisons > 0);
  assert.deepStrictEqual(Array.from(input), values.slice().sort(descending));
}

{
  const byteLength = length * Uint32Array.BYTES_PER_ELEMENT;
  const options = { maxByteLength: 2 * byteLength };
  for (const buffer of [new SharedArrayBuffer(byteLength),
                        new ArrayBuffer(byteLength, options),
                        new SharedArrayBuffer(byteLength, options)]) {
    checkSort(new Uint32Array(buffer), randomValues(length));
    checkSort(new Uint32Array(buffer, 4, length - 2), randomValues(length - 2));
  }

  if (typeof WebAssembly !== 'undefined') {
    const memory = new WebAssembly.Memory({ initial: 1 });
    checkSort(new Uint32Array(memory.buffer, 4, length), randomValues(length));
  }
}

{
  // The default sort for a different element kind must stay signed.
  const values = randomValues(length).map((value) => value | 0);
  const view = Int32Array.from(values);
  assert.strictEqual(view.sort(), view);
  assert.deepStrictEqual(Array.from(view), values.slice().sort(ascending));
}
