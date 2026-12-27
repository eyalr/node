'use strict';

const assert = require('node:assert/strict');
const threshold = 16384;
const size = threshold * 4;
const cases = [
  ['smi', (i) => i],
  ['nearby', (i) => ({ i })],
  ['mixed', (i) => i % 2 === 0 ? i : { i }],
  ['symbols', (i) => Symbol(i)],
  ['shuffled', (i) => ({ i })],
];

for (const [name, make] of cases) {
  const keys = Array.from({ length: size + 1 }, (_, i) => make(i));
  if (name === 'shuffled') {
    // Multiplication by an odd number permutes the first power-of-two slots.
    const original = keys.slice();
    for (let i = 0; i < size; i++) keys[i] = original[(i * 48271) & (size - 1)];
  }
  const map = new Map();
  for (let i = 0; i < threshold; i++) map.set(keys[i], i);
  const liveEntries = map.entries();
  const liveKeys = map.keys();
  assert.deepEqual(liveEntries.next(), { value: [keys[0], 0], done: false });
  assert.equal(liveKeys.next().value, keys[0]);
  for (let i = threshold; i <= size; i++) map.set(keys[i], i);
  assert.equal(map.size, size + 1);
  global.gc();
  for (let i = 1; i <= size; i++) {
    const next = liveEntries.next();
    assert.equal(next.done, false);
    assert.equal(next.value[0], keys[i]);
    assert.equal(next.value[1], i);
    assert.equal(liveKeys.next().value, keys[i]);
    assert.equal(map.get(keys[i]), i);
  }
  assert.equal(liveEntries.next().done, true);
  assert.equal(liveKeys.next().done, true);

  const holey = new Map();
  for (let i = 0; i < threshold; i++) holey.set(keys[i], i);
  for (let i = 0; i < threshold / 4; i++) assert.equal(holey.delete(keys[i]), true);
  const liveHoley = holey.keys();
  holey.set(keys[threshold], threshold);
  for (let i = threshold / 4; i <= threshold; i++) {
    assert.equal(liveHoley.next().value, keys[i]);
  }
  assert.equal(liveHoley.next().done, true);

  const afterClear = map.keys();
  assert.equal(afterClear.next().value, keys[0]);
  map.clear();
  map.set(keys[size], 42);
  assert.equal(afterClear.next().value, keys[size]);
  assert.equal(afterClear.next().done, true);
}
console.log('Map insertion order, reads, live iterators, holes, GC and clear passed for five key layouts.');
