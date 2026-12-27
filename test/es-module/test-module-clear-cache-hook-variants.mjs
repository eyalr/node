import '../common/index.mjs';

import assert from 'node:assert/strict';
import { clearCache, createRequire, registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const fixture = new URL('../fixtures/module-cache/cjs-counter.js', import.meta.url);
const other = new URL('../fixtures/module-cache/esm-counter.mjs', import.meta.url);
const filename = fileURLToPath(fixture);

const aliases = new Map([
  ['cache-alias-encoded', fixture.href.replace('/cjs-counter.js', '/%63js-counter.js?encoded')],
  ['cache-alias-localhost', fixture.href.replace('file:///', 'file://localhost/') + '#localhost'],
  ['cache-alias-dot-path', fixture.href.replace('/cjs-counter.js', '/./cjs-counter.js?dot#path')],
]);
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (aliases.has(specifier)) {
      return { url: aliases.get(specifier), format: 'commonjs', shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const importOptions = { parentURL: import.meta.url, resolver: 'import' };
const requireOptions = { parentURL: import.meta.url, resolver: 'require' };

const unrelated = await import(other.href);
const first = require(filename);
const canonical = await import(fixture.href);
const encoded = await import('cache-alias-encoded');
const localhost = await import('cache-alias-localhost');
assert.strictEqual(canonical.default, first);
assert.strictEqual(encoded.default, first);
assert.strictEqual(localhost.default, first);
assert.notStrictEqual(canonical, encoded);
assert.notStrictEqual(encoded, localhost);

// Two consecutive clears establish the filename index before clearing
// the aliases. This file exists but has not been imported.
const unused = new URL('../fixtures/module-cache/esm-nested-a.mjs', import.meta.url);
clearCache(unused, importOptions);
clearCache(unused, importOptions);
clearCache(filename, requireOptions);
assert.strictEqual(require.cache[filename], undefined);

// Adding keys must invalidate the earlier index, including for new aliases.
const dotted = await import('cache-alias-dot-path');
assert.notStrictEqual(dotted.default, first);
assert.strictEqual((await import(fixture.href)).default, dotted.default);
assert.strictEqual((await import('cache-alias-encoded')).default, dotted.default);
assert.strictEqual((await import('cache-alias-localhost')).default, dotted.default);

clearCache('cache-alias-encoded', importOptions);
clearCache('cache-alias-encoded', importOptions);
assert.strictEqual(require.cache[filename], undefined);

const last = require(filename);
assert.notStrictEqual(last, dotted.default);
assert.strictEqual((await import(fixture.href)).default, last);
assert.strictEqual((await import('cache-alias-encoded')).default, last);
assert.strictEqual((await import('cache-alias-localhost')).default, last);
assert.strictEqual((await import('cache-alias-dot-path')).default, last);
assert.strictEqual(await import(other.href), unrelated);

hooks.deregister();
delete globalThis.__module_cache_cjs_counter;
delete globalThis.__module_cache_esm_counter;
