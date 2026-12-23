'use strict';

// Make one instance per public, byte-identical representation. A handler
// passes the send function its own Fastify reply or Express response.
// Only use with middleware that treats the outgoing Buffer as read-only.
function jsonSnapshot(initial) {
  function encode(value) {
    const text = JSON.stringify(value);
    if (text === undefined) throw new TypeError('Expected a JSON value');
    return Buffer.from(text, 'utf8');
  }
  let bytes = encode(initial);
  return {
    replace(value) {
      bytes = encode(value); // Failed serialization keeps the previous value.
    },
    send(reply) {
      return reply.type('application/json; charset=utf-8').send(bytes);
    },
  };
}

// Keep pre-serialized JSON byte-for-byte, including whitespace and escapes.
// The caller supplies trusted UTF-8 JSON. Take ownership of a private copy.
function encodedJSON(initial) {
  function copy(source) {
    if (typeof source !== 'string' && !Buffer.isBuffer(source))
      throw new TypeError('Expected serialized JSON text or a Buffer');
    return Buffer.from(source);
  }
  let bytes = copy(initial);
  return {
    replace(source) { bytes = copy(source); },
    send(reply) {
      return reply.type('application/json; charset=utf-8').send(bytes);
    },
  };
}
module.exports = { jsonSnapshot, encodedJSON };
