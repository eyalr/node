// Keep an unrelated ESM application live while reloading a real CJS tool.
'use strict';
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const size = 1024;
const url = pathToFileURL(join(__dirname, 'graphs', String(size), 'n0.mjs')).href;
globalThis.benchEvaluationCounts = new Uint32Array(size + 1);
(async () => {
  const app = await import(url);
  assert.equal(app.subtree, size * (size + 1) / 2);
  process.on('beforeExit', () => {
    assert(globalThis.benchEvaluationCounts.every(n => n === 1));
  });
  require('./run.cjs');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
