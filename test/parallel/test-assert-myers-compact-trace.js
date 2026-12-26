// Flags: --expose-internals
'use strict';

require('../common');
const assert = require('node:assert/strict');
const { stripVTControlCharacters } = require('node:util');
const AssertionError = require('internal/assert/assertion_error');
const { myersDiff } = require('internal/assert/myers_diff');

assert.deepStrictEqual(myersDiff([], []), []);
assert.deepStrictEqual(myersDiff([], ['removed']), [[-1, 'removed']]);
assert.deepStrictEqual(myersDiff(['inserted'], []), [[1, 'inserted']]);
assert.deepStrictEqual(
  myersDiff(['a,', 'same'], ['a', 'same,'], true),
  [[0, 'same,'], [0, 'a,']],
);

{
  const actual = ['a', 'b', 'a'];
  const expected = ['b', 'a', 'b'];
  // 13 working slots and 4 history slots through edit depth 2.
  assert.strictEqual(myersDiff(actual, expected, false, 67), undefined);
  assert.deepStrictEqual(
    myersDiff(actual, expected, false, 68),
    [[-1, 'b'], [0, 'a'], [0, 'b'], [1, 'a']],
  );
}

{
  const actual = Array.from({ length: 2500 }, (_, index) => index);
  const expected = null;
  const options = { actual, expected, operator: 'strictEqual' };
  const simple = stripVTControlCharacters(new AssertionError(options).message);
  const full = stripVTControlCharacters(new AssertionError({ ...options, diff: 'full' }).message);
  assert.match(simple, /\.\.\. Skipped lines/);
  assert.match(simple, /^- null$/m);
  assert.doesNotMatch(simple, /\b2499\b/);
  assert.doesNotMatch(full, /\.\.\. Skipped lines/);
  assert.match(full, /^- null$/m);
  assert.match(full, /^\+   2499$/m);
}
