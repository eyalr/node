'use strict';
require('../common');
const assert = require('node:assert');

{
  for (let prefix = 256; prefix < 272; ++prefix) {
    for (let n = 0; n < 40; ++n) {
      const text = '.'.repeat(prefix) + 'a'.repeat(n) + '!' + 'b'.repeat(9);
      const rx = /([a-z0-9]{8,32})/dg;
      const m = rx.exec(text);
      const start = n < 8 ? prefix + n + 1 : prefix;
      const length = n < 8 ? 9 : Math.min(n, 32);
      assert.deepStrictEqual(m.indices[1], [start, start + length]);
      assert.strictEqual(rx.lastIndex, start + length);
    }
  }
  const s = 'x'.repeat(350) + 'A12345678abc';
  assert.strictEqual(/([A-Z][0-9]{8,12})abc/.exec(s)[1], 'A12345678');
  assert.strictEqual(/([A-Z][0-9]{8,12})abc/.exec('🐍' + s).index, 352);
  assert.strictEqual(/[a-z]{8,12}xyz|A/.exec(s).index, 350);
}

{
  const re = /^([0-9a-fA-F]{8,16} [iItT] )(.*)$/gm;
  const data = '-----\n'.repeat(100) + '01234567 T example\n';
  const m = re.exec(data);
  assert.strictEqual(m.index, 600);
  assert.strictEqual(m[2], 'example');
  const optional = /^([a-z]{8,16} x)?$/m;
  assert.strictEqual(optional.exec('!\n'.repeat(500))[0], '');
}
