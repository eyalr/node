'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

const root = process.env.V8_MJSUNIT_DIR || path.resolve(__dirname, '../../deps/v8/test/mjsunit');
const tests = [
  'es6/collections.js',
  ...Array.from({ length: 11 }, (_, i) => `es6/map-iterator-${i + 1}.js`),
];
if (process.argv.length === 3) {
  const name = process.argv[2];
  if (!tests.includes(name)) throw new Error(`Unknown test ${name}`);
  for (const input of ['mjsunit.js', name]) {
    const filename = path.join(root, input);
    vm.runInThisContext(fs.readFileSync(filename, 'utf8'), { filename });
  }
  console.log(`PASS ${name}`);
} else {
  // Several tests intentionally invalidate isolate-wide iterator protectors.
  for (const name of tests) {
    execFileSync(process.execPath, [...process.execArgv, __filename, name], { stdio: 'inherit' });
  }
}
