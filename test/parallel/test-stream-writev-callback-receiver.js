'use strict';
const common = require('../common');
const assert = require('assert');
const { Writable } = require('stream');

// A user callback can observe its original queued entry as its receiver.
// Inspecting a user stream's buffered chunks can itself have side effects.
const body = 'x'.repeat(65536);
let reads = 0;
let entry;
const stream = new Writable({
  decodeStrings: false,
  writev: common.mustCall((entries, cb) => {
    assert.strictEqual(entries[1], entry);
    assert.strictEqual(reads, 0);
    process.nextTick(cb);
  }),
});
stream.cork();
stream.write('header');
stream.write(body, common.mustCall(function(err) {
  assert.strictEqual(err, null);
  assert.strictEqual(this, entry);
  assert.strictEqual(this.chunk, body);
  assert.strictEqual(reads, 1);
}));
entry = stream.writableBuffer[1];
Object.defineProperty(entry, 'chunk', {
  get() {
    reads++;
    return body;
  },
});
stream.end();
