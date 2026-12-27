'use strict';

const { mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

for (const argument of process.argv.slice(2)) {
  const size = Number(argument);
  if (!Number.isSafeInteger(size) || size < 1) throw new Error('Invalid graph size');
  const directory = join(__dirname, 'graphs', String(size));
  mkdirSync(directory, { recursive: true });

  for (let id = 0; id < size; ++id) {
    const children = [2 * id + 1, 2 * id + 2].filter((child) => child < size);
    const imports = children.map((child) => `import { subtree as n${child}, own as own${child} } from './n${child}.mjs';`);
    const shared = id > 0 && id % 7 === 0;
    if (shared) imports.push(`import { own as shared } from './shared.mjs';`);
    const subtree = ['own', ...children.map((child) => `n${child}`)].join(' + ');
    const checks = children.map((child) => `if (own${child} !== ${child + 1}) throw new Error('Incorrect child');`);
    if (shared) checks.push(`if (shared !== 47) throw new Error('Incorrect shared export');`);
    writeFileSync(join(directory, `n${id}.mjs`), [
      ...imports,
      ...checks,
      `++globalThis.benchEvaluationCounts[${id}];`,
      `export const own = ${id + 1};`,
      `export const subtree = ${subtree};`,
      '',
    ].join('\n'));
  }
  writeFileSync(join(directory, 'shared.mjs'), `++globalThis.benchEvaluationCounts[${size}];\nexport const own = 47;\n`);
}
