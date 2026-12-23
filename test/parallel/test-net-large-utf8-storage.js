'use strict';
const common = require('../common');
const assert = require('assert');
const net = require('net');

// A large UTF-8 string should reserve its encoded size only. Keep the
// reader paused until after sampling to retain the write's backing store.
const payload = 'a'.repeat(8 * 1024 * 1024);
for (const vector of [false, true]) {
  const server = net.createServer(common.mustCall((socket) => {
    const before = process.memoryUsage().arrayBuffers;
    if (vector) socket.cork();
    socket.write(payload, common.mustCall());
    if (vector) {
      socket.write(Buffer.from('.'));
      socket.uncork();
    }
    const delta = process.memoryUsage().arrayBuffers - before;
    assert(delta < 2 * payload.length, `Reserved ${delta} bytes`);
    socket.end();
    client.resume();
  }));
  let client;
  server.listen(0, '127.0.0.1', common.mustCall(() => {
    client = net.connect(server.address().port, '127.0.0.1');
    client.pause();
    let bytes = 0;
    client.on('data', (chunk) => { bytes += chunk.length; });
    client.on('end', common.mustCall(() => {
      assert.strictEqual(bytes, payload.length + Number(vector));
      server.close();
    }));
  }));
}
