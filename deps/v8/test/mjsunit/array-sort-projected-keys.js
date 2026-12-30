// Copyright 2026 the V8 project authors. All rights reserved.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

const byRank = (a, b) => a.rank - b.rank;
const makeRow = (i) => ({rank: ((i * 313) % 137) - 68, i});
byRank(makeRow(0), makeRow(1));

for (const n of [1023, 1024, 1025, 4097, 65536]) {
  const rows = Array.from({length: n}, (_, i) => makeRow(i));
  const expected = rows.slice().sort((a, b) => a.rank - b.rank || a.i - b.i);
  const copy = rows.toSorted(byRank);
  rows.sort(byRank);
  for (let i = 0; i < n; ++i) {
    assertSame(expected[i], rows[i]);
    assertSame(expected[i], copy[i]);
  }

  const words = Array.from({length: n}, (_, i) =>
      String.fromCharCode((i * 7) & 255) + ((i * 677) % n).toString(36));
  for (const prefix of ['', 'abcd']) {
    const input = words.map(s => prefix + s);
    input.splice(3, 6, '', 'a', 'a\0', 'a\0\0', 'a\0b', 'a\xff');
    const sorted = input.slice().sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
    assertEquals(sorted, input.toSorted());
    assertEquals(sorted, input.sort());
  }
}

{
  const a = Array.from({length: 2048}, (_, i) => makeRow(i));
  let calls = 0;
  a[1900] = {get rank() { ++calls; return -100; }};
  a.sort(byRank);
  assertTrue(calls > 0);
  assertEquals(-100, a[0].rank);
  const sentinel = {};
  a[2047] = new Proxy(makeRow(0), {get() { throw sentinel; }});
  assertThrowsEquals(() => a.sort(byRank), sentinel);
}

{
  const a = Array.from({length: 4096}, (_, i) => makeRow(i));
  let calls = 0;
  a.sort((x, y) => { ++calls; return x.rank - y.rank; });
  assertTrue(calls > 0);
  const words = a.map(x => String(x.i));
  words[2700] = '\u0100';
  words[3300] = '\ud800';
  words[4000] = {toString() { ++calls; return '0000'; }};
  calls = 0;
  words.sort();
  assertTrue(calls > 0);
  assertEquals('\ud800', words[words.length - 1]);
}
