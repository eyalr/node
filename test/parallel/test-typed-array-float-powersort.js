'use strict';

require('../common');
const assert = require('node:assert/strict');

function compare(a, b) {
  if (Number.isNaN(a)) return Number.isNaN(b) ? 0 : 1;
  if (Number.isNaN(b)) return -1;
  if (a === 0 && b === 0) {
    return Number(Object.is(b, -0)) - Number(Object.is(a, -0));
  }
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

function valuesFor(length, subnormal) {
  let state = 0x12345678;
  const edge = [-Infinity, -1, -subnormal, -0, 0, subnormal, 1, Infinity];
  return Array.from({ length }, (_, i) => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return i % 13 < edge.length ? edge[i % 13] : state / 1048576;
  });
}

function checkSort(view, values) {
  view.set(values);
  const expected = Array.from(view).sort(compare);
  assert.strictEqual(view.sort(), view);
  assert.deepStrictEqual(Array.from(view), expected);
}

for (const Type of [Float32Array, Float64Array]) {
  const bytes = Type.BYTES_PER_ELEMENT;
  const subnormal = bytes === 4 ? 2 ** -149 : Number.MIN_VALUE;
  for (const length of [31, 1023, 1024, 1025, 4095, 4096, 4097, 32769]) {
    checkSort(new Type(length), valuesFor(length, subnormal));
  }

  // Random input large enough to use the bounded-scratch merge.
  const largeLength = 2 * 1024 * 1024 / bytes + 1;
  checkSort(new Type(largeLength), valuesFor(largeLength, subnormal));

  const length = 4099;
  const values = valuesFor(length, subnormal);
  const sorted = values.slice().sort(compare);
  const withNaNs = values.slice();
  withNaNs[0] = NaN;
  withNaNs[withNaNs.length - 1] = NaN;

  const backing = new Type(length + 2);
  backing[0] = 10000;
  backing[length + 1] = -10000;
  const view = backing.subarray(1, length + 1);
  for (const input of [values, sorted, sorted.slice().reverse(), withNaNs]) {
    checkSort(view, input);
    assert.strictEqual(backing[0], 10000);
    assert.strictEqual(backing[length + 1], -10000);
  }

  const input = Type.from(values);
  const original = Array.from(input);
  const result = input.toSorted();
  assert.deepStrictEqual(Array.from(result), original.slice().sort(compare));
  assert.deepStrictEqual(Array.from(input), original);

  assert.strictEqual(input.sort((a, b) => compare(b, a)), input);
  assert.deepStrictEqual(Array.from(input),
                         original.slice().sort((a, b) => compare(b, a)));

  const byteLength = bytes * length;
  for (const buffer of [new SharedArrayBuffer(byteLength),
                        new ArrayBuffer(byteLength, {
                          maxByteLength: 2 * byteLength,
                        })]) {
    checkSort(new Type(buffer), withNaNs);
    checkSort(new Type(buffer, bytes, length - 2), values.slice(0, -2));
  }
}
