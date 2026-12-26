'use strict';

const common = require('../common');
if (!common.hasCrypto)
  common.skip('missing crypto');
const assert = require('node:assert');
const { once } = require('node:events');
const http2 = require('node:http2');

const count = 2;
const pending = new Set();
const resetCloses = [];
const server = http2.createServer({ settings: { maxConcurrentStreams: count } });

server.on('stream', common.mustCall((stream, headers) => {
  if (headers[':path'] === '/reset') {
    stream.respond();
    resetCloses.push(once(stream, 'close'));
    pending.add(stream);
    // The client advertises a zero flow-control window, keeping writes queued
    // until the streams are reset.
    stream.write('pending', common.mustCall(() => pending.delete(stream)));
    stream.end();
  } else {
    stream.respond({ ':status': 204 });
    stream.end();
  }
}, count * 2));

server.listen(0, common.mustSucceed(async () => {
  const client = http2.connect(`http://localhost:${server.address().port}`, {
    settings: { initialWindowSize: 0 },
  });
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
    const close = once(request, 'close');
    const [headers] = await once(request, 'response');
    assert.strictEqual(headers[':status'], 204);
    request.resume();
    await close;
  }));

  const clientClose = once(client, 'close');
  client.close();
  await clientClose;
  server.close(common.mustSucceed());
}));
