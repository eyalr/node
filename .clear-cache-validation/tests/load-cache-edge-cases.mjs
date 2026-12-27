import assert from 'node:assert/strict';
import { clearCache, registerHooks } from 'node:module';

const file = new URL('./virtual.mjs', import.meta.url).href;
const encoded = file.replace('/virtual.mjs', '/%76irtual.mjs?encoded#anchor');
const upper = file.replace('file://', 'FILE://') + '?upper';
const padded = ' \tf\nile:' + file.slice('file:'.length) + '?padded ';
const invalidURL = '<not a URL>';
const malformed = file.replace('/virtual.mjs', '/virtual%2fmjs');
const data = 'data:text/javascript,export default {}';
const urls = new Map([
  ['edge-file', file],
  ['edge-encoded', encoded],
  ['edge-upper', upper],
  ['edge-padded', padded],
  ['edge-invalid-url', invalidURL],
  ['edge-malformed', malformed],
  ['edge-malformed-query', malformed + '?query'],
  ['edge-data', data],
  ['edge-data-query', data + '#query'],
]);
const options = { parentURL: import.meta.url, resolver: 'import' };
const typed = { with: { type: 'json' } };
let duringLink = false;

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'clear-while-linking' && context.parentURL === encoded) {
      duringLink = true;
      clearCache('edge-upper', options);
      return { url: data, format: 'module', shortCircuit: true };
    }
    if (urls.has(specifier)) {
      const format = context.importAttributes.type === 'json' ? 'json' : 'module';
      return { url: urls.get(specifier), format, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if ([...urls.values()].includes(url)) {
      const source = context.format === 'json' ?
        '{}' :
        (url === encoded ? 'import "clear-while-linking"; export default {}' : 'export default {}');
      return { format: context.format, source, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const invalid = await import('edge-malformed');
const notURL = await import('edge-invalid-url');
const invalidQuery = await import('edge-malformed-query');
const dataPlain = await import('edge-data');
const dataQuery = await import('edge-data-query');
const firstUpper = await import('edge-upper');
const firstEncoded = await import('edge-encoded');
assert.strictEqual(duringLink, true);
assert.strictEqual(await import('edge-encoded'), firstEncoded);
const secondUpper = await import('edge-upper');
assert.notStrictEqual(secondUpper, firstUpper);

const first = await import('edge-file');
const firstPadded = await import('edge-padded');
const firstTyped = await import('edge-file', typed);
assert.strictEqual(await import('edge-file'), first);
assert.strictEqual(await import('edge-file', typed), firstTyped);

clearCache('edge-upper', options);
const second = await import('edge-file');
const secondTyped = await import('edge-file', typed);
assert.notStrictEqual(second, first);
assert.notStrictEqual(secondTyped, firstTyped);
assert.notStrictEqual(secondTyped.default, firstTyped.default);
assert.notStrictEqual(await import('edge-upper'), secondUpper);
assert.notStrictEqual(await import('edge-padded'), firstPadded);
assert.notStrictEqual(await import('edge-encoded'), firstEncoded);

assert.strictEqual(await import('edge-malformed'), invalid);
assert.strictEqual(await import('edge-invalid-url'), notURL);
assert.strictEqual(await import('edge-malformed-query'), invalidQuery);
assert.strictEqual(await import('edge-data'), dataPlain);
assert.strictEqual(await import('edge-data-query'), dataQuery);

clearCache('edge-invalid-url', options);
assert.notStrictEqual(await import('edge-invalid-url'), notURL);

clearCache('edge-malformed', options);
assert.notStrictEqual(await import('edge-malformed'), invalid);
assert.strictEqual(await import('edge-malformed-query'), invalidQuery);

clearCache('edge-data', options);
assert.notStrictEqual(await import('edge-data'), dataPlain);
assert.strictEqual(await import('edge-data-query'), dataQuery);

hooks.deregister();
