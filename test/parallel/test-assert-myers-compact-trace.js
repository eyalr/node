// Flags: --expose-internals
'use strict';

require('../common');
const assert = require('node:assert/strict');
const { stripVTControlCharacters } = require('node:util');
const AssertionError = require('internal/assert/assertion_error');
const { myersDiff, printMyersDiff, printReplacementDiff, printSimpleMyersDiff } =
  require('internal/assert/myers_diff');
const colors = require('internal/util/colors');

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
  // The final search level only needs the three slots in the completed rows.
  assert.strictEqual(myersDiff(actual, expected, false, 11), undefined);
  assert.deepStrictEqual(
    myersDiff(actual, expected, false, 12),
    [[-1, 'b'], [0, 'a'], [0, 'b'], [1, 'a']],
  );
}

{
  const { white, green, red } = colors;
  assert.strictEqual(printSimpleMyersDiff('axc', 'ayc', 11), undefined);
  assert.strictEqual(
    printSimpleMyersDiff('axc', 'ayc', 12),
    `\n${white}a${white}${green}x${white}${red}y${white}${white}c${white}`,
  );

  // The character diff operates on UTF-16 code units.
  assert.strictEqual(
    printSimpleMyersDiff('a\ud83d\ude00', 'a\ud83d\ude01', 12),
    `\n${white}a${white}${white}\ud83d${white}${green}\ude00${white}${red}\ude01${white}`,
  );
}

{
  // Search and backtrack across several history buffers.
  const actual = Array.from({ length: 32 }, (_, i) => `actual ${i}`);
  const expected = Array.from({ length: 32 }, (_, i) => `expected ${i}`);
  const script = [
    ...expected.map((line) => [-1, line]).reverse(),
    ...actual.map((line) => [1, line]).reverse(),
  ];
  assert.deepStrictEqual(myersDiff(actual, expected), script);
  for (const operator of ['strictEqual', 'partialDeepStrictEqual']) {
    assert.strictEqual(printReplacementDiff(actual, expected, operator),
                       printMyersDiff(script, operator).message);
  }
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
