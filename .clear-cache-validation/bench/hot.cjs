'use strict';

const assert = require('node:assert/strict');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');

const [, , workload, iterationsArgument, sizeArgument] = process.argv;
const iterations = Number(iterationsArgument);
const size = Number(sizeArgument);
assert(Number.isSafeInteger(iterations) && iterations > 0, 'Specify a positive iteration count');

async function benchmark() {
  let wallStart;
  let cpuStart;
  let mismatches = 0;

  switch (workload) {
    case 'cjs': {
      const npmRoot = process.env.BENCH_NPM_ROOT;
      const entry = join(npmRoot, 'node_modules/@npmcli/arborist');
      const initial = require(entry);
      for (let pass = 0; pass < 1000; ++pass) {
        assert.equal(require(entry), initial);
      }
      cpuStart = process.cpuUsage();
      wallStart = process.hrtime.bigint();
      for (let pass = 0; pass < iterations; ++pass) {
        mismatches += Number(require(entry) !== initial);
      }
      break;
    }
    case 'esm': {
      assert(Number.isSafeInteger(size) && size > 1, 'Specify a generated ESM graph size');
      globalThis.benchEvaluationCounts = new Uint32Array(size + 1);
      const entry = pathToFileURL(join(__dirname, 'graphs', String(size), 'n0.mjs')).href;
      const initial = await import(entry);
      assert.equal(initial.subtree, size * (size + 1) / 2);
      for (let pass = 0; pass < 1000; ++pass) {
        assert.equal(await import(entry), initial);
      }
      cpuStart = process.cpuUsage();
      wallStart = process.hrtime.bigint();
      for (let pass = 0; pass < iterations; ++pass) {
        mismatches += Number(await import(entry) !== initial);
      }
      break;
    }
    default:
      throw new Error('Specify cjs or esm');
  }

  const wallMS = Number(process.hrtime.bigint() - wallStart) / 1e6;
  const { user, system } = process.cpuUsage(cpuStart);
  assert.equal(mismatches, 0, 'Warm cache access returned a different module');
  const load = { wallMS, userCPUms: user / 1000, systemCPUms: system / 1000, cpuMS: (user + system) / 1000 };
  console.log(JSON.stringify({
    workload, mode: 'hot', iterations, targets: 0, reloadedModules: 0,
    phases: { load, cycle: load }, maxRSSKiB: process.resourceUsage().maxRSS,
    node: process.version,
  }));
}

benchmark().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
