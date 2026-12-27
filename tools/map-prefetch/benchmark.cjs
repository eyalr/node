'use strict';

const assert = require('node:assert/strict');

const [kind, seedText] = process.argv.slice(2);
const seed = Number(seedText);
assert.match(process.version, /^v26\./);
assert.equal(typeof global.gc, 'function');
assert.ok(Number.isInteger(seed) && seed >= 0);

function shuffled(keys) {
  let state = seed;
  for (let i = keys.length - 1; i > 0; i--) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = Math.floor(state / 2 ** 32 * (i + 1));
    [keys[i], keys[j]] = [keys[j], keys[i]];
  }
  return keys;
}

const size = kind === 'small-object' ? 8193 : 262145;
const keys = Array.from({ length: size }, (_, i) => {
  if (kind === 'smi' || (kind === 'mixed' && i % 2 === 0)) return i;
  if (kind === 'shuffled-string') return `map-key-${i.toString(36)}`;
  return { i };
});
if (['shuffled-object', 'shuffled-string', 'holey-object', 'lookup'].includes(kind)) {
  shuffled(keys);
}
assert.ok(['small-object', 'smi', 'mixed', 'nearby-object', 'shuffled-object',
           'shuffled-string', 'holey-object', 'lookup'].includes(kind));

const holeCapacity = 131072;
const deleted = holeCapacity / 4;
const cutoff = kind === 'holey-object' ? holeCapacity + deleted : size;
const cpuMicros = ({ user, system }) => user + system;

function measured(operation) {
  global.gc();
  const cpuStart = process.cpuUsage();
  const threadStart = process.threadCpuUsage();
  const timeStart = process.hrtime.bigint();
  const result = operation();
  const wallNs = Number(process.hrtime.bigint() - timeStart);
  return {
    result, wallNs,
    cpuUs: cpuMicros(process.cpuUsage(cpuStart)),
    threadUs: cpuMicros(process.threadCpuUsage(threadStart)),
  };
}

function exercise() {
  if (kind === 'lookup') {
    const map = new Map();
    for (let i = 0; i < keys.length; i++) map.set(keys[i], i);
    const miss = {};
    const result = measured(() => {
      let total = 0;
      for (let i = 0; i < keys.length; i++) {
        total += map.get(keys[i]);
        total += map.get(miss) ?? 0;
      }
      return total;
    });
    assert.equal(result.result, size * (size - 1) / 2);
    return { ...result, operations: 2 * size };
  }
  if (kind === 'holey-object') {
    const map = new Map();
    for (let i = 0; i < holeCapacity; i++) map.set(keys[i], i);
    for (let i = 0; i < deleted; i++) map.delete(keys[i]);
    const result = measured(() => {
      for (let i = holeCapacity; i < cutoff; i++) map.set(keys[i], i);
      return map;
    });
    assert.equal(map.size, holeCapacity);
    assert.equal(map.has(keys[0]), false);
    assert.equal(map.get(keys[cutoff - 1]), cutoff - 1);
    return { ...result, result: map.size, operations: deleted };
  }
  const result = measured(() => {
    const map = new Map();
    for (let i = 0; i < size; i++) map.set(keys[i], i);
    return map;
  });
  assert.equal(result.result.size, size);
  assert.equal(result.result.get(keys[size - 1]), size - 1);
  return { ...result, result: result.result.size, operations: size };
}

exercise();
exercise();
const samples = [exercise(), exercise(), exercise()];
console.log(JSON.stringify({
  kind, seed, node: process.version, v8: process.versions.v8,
  operations: samples[0].operations,
  checksum: samples[0].result,
  samples: samples.map(({ wallNs, cpuUs, threadUs }) => ({ wallNs, cpuUs, threadUs })),
  peakRssKiB: process.resourceUsage().maxRSS,
}));
