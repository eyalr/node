'use strict';
require('../common');
const assert = require('node:assert');
const { inspect } = require('node:util');

const options = { breakLength: 8 };
const line = '0123456789abcdef';
const value = `\n${line}\n\nend\n`;

assert.strictEqual(inspect(line.repeat(2), options), `'${line.repeat(2)}'`);
assert.strictEqual(inspect(value, options),
                   `'\\n' +\n  '${line}\\n' +\n  '\\n' +\n  'end\\n'`);
assert.strictEqual(inspect({ k: `${line}\r\n終` }, options),
                   `{\n  k: '${line}\\r\\n' +\n    '終'\n}`);
assert.strictEqual(inspect(`${line}\nend`, { ...options, maxStringLength: 17 }),
                   `'${line}\\n'... 3 more characters`);

const seen = [];
const output = inspect(value, {
  ...options,
  stylize(text, type) {
    assert.strictEqual(type, 'string');
    seen.push(text);
    return seen.length;
  },
});
assert.deepStrictEqual(seen, ["'\\n'", `'${line}\\n'`, "'\\n'", "'end\\n'"]);
assert.strictEqual(output, '1 +\n  2 +\n  3 +\n  4');
assert.strictEqual(inspect(line.repeat(2), { ...options, stylize: () => undefined }), '');
