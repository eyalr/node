'use strict';
const common = require('../common');
const assert = require('assert');
const http = require('http');
const net = require('net');

// A large first string should reach the socket without a prefixed header.
// The separate header must still use the encoding of the original write.
for (const encoding of ['utf8', 'latin1']) {
  const body = 'x'.repeat(65536);
  const server = http.createServer(common.mustCall((req, res) => {
    res.sendDate = false;
    res.setHeader('X-Name', 'café');
    res.setHeader('Content-Length', body.length);
    const socket = res.socket;
    socket.setDefaultEncoding(encoding);
    const write = socket.write;
    let separate = false;
    let written = false;
    socket.write = function(chunk, ...args) {
      if (chunk === body)
        separate = true;
      return write.call(this, chunk, ...args);
    };
    res.write(body, common.mustCall(() => {
      written = true;
    }));
    res.end(common.mustCall(() => {
      assert.strictEqual(written, true);
      assert.strictEqual(separate, encoding === 'utf8');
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
