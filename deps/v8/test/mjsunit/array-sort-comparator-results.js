// Copyright 2026 the V8 project authors. All rights reserved.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

for (const method of ['sort', 'toSorted']) {
  // Cover insertion sorting and merging natural runs, with duplicate keys
  // whose original order must be preserved.
  for (const length of [12, 512]) {
    const input = Array.from(
        {length}, (_, index) => ({key: (index * 17) % 11, index}));
    const expected = [];
    for (let key = 0; key < 11; ++key) {
      expected.push(...input.filter(element => element.key === key));
    }

    for (const toResult of [
      order => order,
      order => order ? order / 32 : NaN,
      order => order ? Math.sign(order) * Infinity : -0,
      order => String(order),
      order => new Number(order / 32),
    ]) {
      const sorted = input.slice()[method]((a, b) => toResult(a.key - b.key));
      for (let i = 0; i < length; ++i) assertSame(expected[i], sorted[i]);
    }

    let calls = 0;
    let conversions = 0;
    const sorted = input.slice()[method]((a, b) => {
      const call = ++calls;
      return {
        [Symbol.toPrimitive](hint) {
          assertEquals('number', hint);
          assertEquals(call, ++conversions);
          return (a.key - b.key) / 32;
        },
      };
    });
    assertTrue(calls > 0);
    assertEquals(calls, conversions);
    for (let i = 0; i < length; ++i) assertSame(expected[i], sorted[i]);
  }

  const input = [{key: 1}, {key: 0}];
  assertThrows(() => input[method](() => 0n), TypeError);
  assertThrows(() => input[method](() => Symbol()), TypeError);
  const error = new Error('cannot convert comparison result');
  assertThrowsEquals(() => input[method](() => ({
    valueOf() { throw error; },
  })), error);
}
