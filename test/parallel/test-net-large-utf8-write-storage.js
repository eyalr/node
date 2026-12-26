// Flags: --expose-internals
'use strict';
const common = require('../common');
const assert = require('assert');
const { Duplex } = require('stream');
const JSStreamSocket = require('internal/js_stream_socket');

// JSStream copies each encoded buffer and completes the write asynchronously.
// While it is pending, allow space for that copy and the native UTF-8 bytes,
// but not for a three-byte-per-character native allocation as well.
const text = 'x'.repeat(1024 * 1024);
for (const vector of [false, true]) {
  const stream = new Duplex({
    read() {},
    write(chunk, encoding, callback) { callback(); },
  });
  const socket = new JSStreamSocket(stream);
  const before = process.memoryUsage().arrayBuffers;
  if (vector) {
    socket.cork();
    socket.write('header');
  }
  socket.write(text, common.mustCall(() => socket.destroy()));
  if (vector)
    socket.uncork();
  const allocated = process.memoryUsage().arrayBuffers - before;
  assert(allocated < 3 * text.length, `Allocated ${allocated} bytes`);
}
