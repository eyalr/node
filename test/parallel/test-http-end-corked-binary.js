'use strict';
const common = require('../common');
const assert = require('assert');
const http = require('http');
const net = require('net');

// A binary end() on the active socket can write the Latin-1 header
// under the existing cork without first queuing it on the response.
for (const body of [Buffer.alloc(65536, 0xff), new Uint8Array([0, 128, 255])]) {
  const server = http.createServer(common.mustCall((req, res) => {
    res.setHeader('X-Name', 'café');
    res.socket.setDefaultEncoding('utf8');
    res._onPendingData = common.mustNotCall();
    let ended = false;
    res.on('finish', common.mustCall(() => assert(ended)));
    res.end(body, common.mustCall((err) => {
      assert.strictEqual(err, null);
      ended = true;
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
      const header = Buffer.from('X-Name: café', 'latin1');
      assert(response.subarray(0, end).includes(header));
      assert.deepStrictEqual(response.subarray(end + 4), Buffer.from(body));
      server.close();
    }));
  }));
}
