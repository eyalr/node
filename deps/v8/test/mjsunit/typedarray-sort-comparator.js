// Copyright 2026 the V8 project authors. All rights reserved.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

for (const method of ['sort', 'toSorted']) {
  for (const { input, sorted, expectedCalls } of [
    {
      input: [32, 11, 23, 12, 34],
      sorted: [11, 12, 23, 32, 34],
      expectedCalls: [
        [32, 11], [12, 34], [23, 12], [23, 34], [11, 12], [32, 12],
        [32, 23], [32, 34],
      ],
    },
    {
      input: [32, 11, 23, 12, 34, 20],
      sorted: [11, 12, 23, 20, 32, 34],
      expectedCalls: [
        [11, 23], [32, 11], [32, 23], [34, 20], [12, 20], [11, 12],
        [23, 12], [23, 20], [32, 20], [32, 34],
      ],
    },
  ]) {
    const array = new Int32Array(input);
    const calls = [];
    const result = array[method]((a, b) => {
      calls.push([a, b]);
      return Math.trunc(a / 10) - Math.trunc(b / 10);
    });
    assertEquals(expectedCalls, calls);
    assertEquals(sorted, Array.from(result));
    assertEquals(method === 'sort' ? sorted : input, Array.from(array));
  }

  const floats = new Float64Array([0, NaN, -0, 1, NaN]);
  const floatResult = floats[method]((a, b) => {
    if (Number.isNaN(a)) return Number.isNaN(b) ? NaN : 1;
    if (Number.isNaN(b)) return -1;
    return a - b;
  });
  assertEquals([0, -0, 1, NaN, NaN], Array.from(floatResult));

  const bigInts = new BigInt64Array([9n, -4n, 8n, 9n, -5n]);
  const bigIntResult = bigInts[method]((a, b) => Number(b - a));
  assertEquals([9n, 9n, 8n, -4n, -5n], Array.from(bigIntResult));

  const array = new Int32Array([2, 1, 4, 3]);
  const error = new Error('comparator threw');
  const calls = [];
  assertThrowsEquals(() => array[method]((a, b) => {
    calls.push([a, b]);
    if (calls.length === 2) throw error;
    return a - b;
  }), error);
  assertEquals([[2, 1], [4, 3]], calls);
  assertEquals([2, 1, 4, 3], Array.from(array));
}

{
  const buffer = new ArrayBuffer(5, { maxByteLength: 5 });
  const array = new Uint8Array(buffer);
  array.set([5, 4, 3, 2, 1]);
  let first = true;
  const result = array.sort((a, b) => {
    if (first) {
      first = false;
      buffer.resize(3);
    }
    return a - b;
  });
  assertSame(array, result);
  assertEquals([1, 2, 3], Array.from(array));
}

{
  const array = new Uint8Array([5, 4, 3, 2, 1]);
  let transferred;
  const result = array.sort((a, b) => {
    if (!transferred) transferred = array.buffer.transfer();
    return a - b;
  });
  assertSame(array, result);
  assertEquals(0, array.length);
  assertEquals([5, 4, 3, 2, 1], Array.from(new Uint8Array(transferred)));
}
