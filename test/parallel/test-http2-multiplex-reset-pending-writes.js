'use strict';

const common = require('../common');
if (!common.hasCrypto)
  common.skip('missing crypto');
const assert = require('node:assert');
const { once } = require('node:events');
const http2 = require('node:http2');

const count = 2;
const body = Buffer.alloc(1024 * 1024);
const pending = new Set();
const resetCloses = [];
const server = http2.createServer({ settings: { maxConcurrentStreams: count } });

server.on('stream', common.mustCall((stream, headers) => {
  stream.respond();
  if (headers[':path'] === '/reset') {
    resetCloses.push(once(stream, 'close'));
    pending.add(stream);
    // The body exceeds the flow-control window, so the write stays queued
    // while the client leaves its response unread.
    stream.end(body, common.mustCall(() => pending.delete(stream)));
  } else {
    stream.end('ok');
  }
}, count * 2));

server.listen(0, common.mustSucceed(async () => {
  const client = http2.connect(`http://localhost:${server.address().port}`);
  const [settings] = await once(client, 'remoteSettings');
  assert.strictEqual(settings.maxConcurrentStreams, count);

  const requests = Array.from({ length: count }, () => client.request({ ':path': '/reset' }));
  const requestCloses = requests.map((request) => once(request, 'close'));
  await Promise.all(requests.map((request) => once(request, 'response')));
  assert.strictEqual(pending.size, count);
  for (const request of requests)
    request.close(http2.constants.NGHTTP2_CANCEL);
  await Promise.all([...requestCloses, ...resetCloses]);

  // Removing the reset streams must leave room to open another full batch.
  await Promise.all(requests.map(async () => {
    const request = client.request();
    request.setEncoding('utf8');
    let response = '';
    for await (const chunk of request)
      response += chunk;
    assert.strictEqual(response, 'ok');
  }));

  const clientClose = once(client, 'close');
  client.close();
  await clientClose;
  server.close(common.mustSucceed());
}));
