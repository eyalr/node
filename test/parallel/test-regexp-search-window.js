'use strict';
require('../common');
const assert = require('node:assert');

{
  const text = ' '.repeat(512) + 'a'.repeat(72) + '.readFileSync() b.readFileSync()';
  const rx = /([A-Za-z_$][A-Za-z_$0-9]{0,63})\.readFileSync\(/dg;
  const m = rx.exec(text);
  assert.strictEqual(m.index, 520);
  assert.deepStrictEqual(m.indices[1], [520, 584]);
  assert.strictEqual(rx.exec(text)[1], 'b');
  assert.strictEqual(rx.exec(text), null);
  assert.strictEqual(rx.lastIndex, 0);
  assert.strictEqual(text.replace(rx, '<$1>').endsWith('<b>)'), true);
  assert.strictEqual(/([a-z]{1,64})\.readFileSync\(/y.test(text), false);
  assert.strictEqual(/([a-z]{1,64})\.readfilesync\(/i.test(text), true);
  assert.strictEqual(/[a-z]{1,64}missing|b/.exec(text)[0], 'b');
  assert.strictEqual(/[a-z]{1,64}missing/.exec(text), null);
  assert.strictEqual(/[a-z]{1,64}missing?/.test(' '.repeat(500) + 'amissin'), true);
}

{
  const re = /\/[*/]#\s+sourceMappingURL=(?<url>[^\s]+)/g;
  const data = ' '.repeat(800) + '//# sourceMappingURL=a.map';
  assert.strictEqual(re.exec(data).groups.url, 'a.map');
  assert.strictEqual(re.exec(data), null);
  assert.strictEqual(re.lastIndex, 0);
  assert.strictEqual(re.exec(' '.repeat(800)), null);
  assert.strictEqual(/\s+abc=|Z/.exec(' '.repeat(800) + 'Z')[0], 'Z');
}

{
  // Move the word across the boundary between the tail and the main scan.
  const pat = /\/[*/]#\s+sourceURL=(?<url>[^\s]+)/g;
  for (let n = 112; n < 145; ++n) {
    const text = ' '.repeat(801) + '//# sourceURL=a ' + ' '.repeat(n);
    pat.lastIndex = 5;
    assert.strictEqual(pat.exec(text).groups.url, 'a');
  }
}
