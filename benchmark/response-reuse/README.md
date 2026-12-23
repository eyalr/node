# HTTP response reuse on Node 26

Application experiment for byte-identical public responses. From this directory install the pinned dependencies with npm ci --ignore-scripts and run node check.cjs. The test uses loopback Fastify and Express servers, checks headers and body bytes, and replaces the response while an older request is still reading.

```js
const { encodedJSON } = require('./snapshot.cjs');
const catalog = encodedJSON(require('node:fs').readFileSync('catalog.json'));
app.get('/catalog', (request, reply) => catalog.send(reply));
```

Publish a new version with catalog.replace(newSerializedJSON). For plain objects use jsonSnapshot(initialValue) and replace(newValue). Keep separate instances per representation. Never reuse private or personalized responses between users. Fastify onSend sees a Buffer. Middleware must treat it as read-only. Check custom serializers, escaping and content negotiation. Pending responses can keep old versions alive.

The patches are historical comparisons only. Do not deploy http-split.patch. It can change header bytes if the socket uses a custom default encoding, as confirmed with Latin-1. fastify-end.patch targets Fastify 5.6.2 and bypasses write middleware. http-split.patch targets the Node HTTP implementation on top of the stream storage patch. Neither patch is required by the helper.
