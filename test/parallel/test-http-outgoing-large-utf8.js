'use strict';
const common = require('../common');
const assert = require('assert');
const http = require('http');
const net = require('net');

// A large first string should reach the socket without a prefixed header.
// The separate header must still use the encoding of the original write.
for (const [encoding, method, length] of [
  ['utf8', 'write', 65536],
  ['latin1', 'write', 65536],
  ['utf8', 'end', 65536],
  ['utf8', 'strict', 65536],
  ['utf8', 'strict', 65535],
  ['latin1', 'strict', 65536],
]) {
  const body = 'x'.repeat(length);
  const server = http.createServer(common.mustCall((req, res) => {
    res.sendDate = false;
    res.setHeader('X-Name', 'café');
    if (method !== 'end')
      res.setHeader('Content-Length', body.length);
    res.strictContentLength = method === 'strict';
    const socket = res.socket;
    socket.setDefaultEncoding(encoding);
    const write = socket.write;
    let separate = false;
    const events = [];
    socket.write = function(chunk, ...args) {
      if (chunk === body)
        separate = true;
      return write.call(this, chunk, ...args);
    };
    if (method === 'write') {
      res.write(body, common.mustCall(() => events.push('write')));
    }
    res.on('finish', common.mustCall(() => {
      assert.deepStrictEqual(events, method === 'write' ? ['write', 'end'] : ['end']);
    }));
    res.end(method === 'write' ? null : body, common.mustCall((err) => {
      assert.strictEqual(err, null);
      events.push('end');
      const split = encoding === 'utf8' && length > 65535 && method !== 'end';
      assert.strictEqual(separate, split);
    }));
  }));

  server.listen(0, '127.0.0.1', common.mustCall(() => {
    const client = net.connect(server.address().port, '127.0.0.1');
    const chunks = [];
    client.write('GET / HTTP/1.1\r\nHost: localhost\r\n' +
                 'Connection: close\r\n\r\n');
    client.on('data', (chunk) => chunks.push(chunk));
    client.on('end', common.mustCall(() => {
      const response = Buffer.concat(chunks);
      const end = response.indexOf('\r\n\r\n');
      assert(end > 0);
      const name = Buffer.from('X-Name: café', encoding);
      assert(response.subarray(0, end).includes(name));
      assert.strictEqual(response.toString('ascii', end + 4), body);
      server.close();
    }));
  }));
}
