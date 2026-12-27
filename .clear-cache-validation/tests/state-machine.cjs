// Run on the candidate with --expose-internals.
// Compare LoadCache deletion to the old clear.js exact-delete + full scan.
'use strict';
const assert = require('node:assert/strict');
const { LoadCache } = require('internal/modules/esm/module_map');
const { getFilePathFromFileURL } = require('internal/modules/helpers');
const cache = new LoadCache();
const reference = new Map();
const keys = ['custom:test', 'file://badhost/foo.mjs', 'file:///bad%2Fname.mjs', 'data:text/javascript,1', 'no protocol'];
for (let i = 0; i < 20; i++) {
  for (const leaf of ['a.mjs', '%61.mjs', 'b.mjs', 'c.mjs']) {
    keys.push('file:///foo/' + i + '/' + leaf, 'FILE://localhost/foo/' + i + '/./' + leaf + '?v=2#state');
  }
}
const types = ['javascript', 'json', 'text', '__proto__', 'constructor'];
let seed = 39814321;
const next = n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % n);
let clears = 0;
let resets = 0;
for (let t = 0; t < 20000; t++) {
  const action = next(101);
  const url = keys[next(keys.length)];
  const type = types[next(types.length)];
  if (action < 61) {
    const job = () => t;
    cache.set(url, type, job);
    if (!reference.has(url)) reference.set(url, new Map());
    reference.get(url).set(type, job);
  } else if (action < 77) {
    cache.delete(url, type);
    reference.get(url)?.delete(type);
  } else if (action < 100) {
    ++clears;
    let deleted = reference.delete(url);
    const target = getFilePathFromFileURL(url);
    if (target) {
      for (const key of reference.keys()) {
        if (getFilePathFromFileURL(key) === target) {
          reference.delete(key);
          deleted = true;
        }
      }
    }
    assert.equal(cache.deleteAll(url), deleted);
  } else {
    ++resets;
    cache.clear();
    reference.clear();
  }
  assert.deepEqual([...cache.keys()], [...reference.keys()]);
  for (const [key, jobs] of reference) {
    for (const kind of types) assert.equal(cache.get(key, kind), jobs.get(kind));
  }
}
console.log(JSON.stringify({ operations: 20000, clears, resets }));
