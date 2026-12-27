'use strict';

const assert = require('node:assert/strict');
const { existsSync, realpathSync } = require('node:fs');
const { clearCache } = require('node:module');
const { dirname, join, sep } = require('node:path');
const { pathToFileURL } = require('node:url');

const [, , workload, mode, iterationsArgument, sizeArgument] = process.argv;
const iterations = Number(iterationsArgument);
const size = Number(sizeArgument);
assert(['cjs', 'esm'].includes(workload), 'Specify cjs or esm');
assert(['full', 'partial', 'warm', 'cold'].includes(mode), 'Specify full, partial, warm or cold');
assert(Number.isSafeInteger(iterations) && iterations > 0, 'Specify a positive iteration count');
assert(mode !== 'cold' || iterations === 1, 'A cold run must use one iteration');

const parentURL = pathToFileURL(__filename).href;
const totals = Object.fromEntries(['clear', 'load', 'exercise', 'cycle'].map((phase) => [
  phase, { wallMS: 0, userCPUms: 0, systemCPUms: 0 },
]));

function mark() {
  return [process.hrtime.bigint(), process.cpuUsage()];
}

function addMeasurement(phase, [wallStart, cpuStart]) {
  const wallMS = Number(process.hrtime.bigint() - wallStart) / 1e6;
  const cpu = process.cpuUsage(cpuStart);
  totals[phase].wallMS += wallMS;
  totals[phase].userCPUms += cpu.user / 1000;
  totals[phase].systemCPUms += cpu.system / 1000;
}

async function run() {
  const setup = workload === 'cjs' ? setupCJS : setupESM;
  const { load, exercise, initialized, targets, verify, signature, moduleCount } = await setup();
  const options = { parentURL, resolver: workload === 'cjs' ? 'require' : 'import' };
  let graphSize;
  let reloadedModules = 0;
  let previous = initialized;
  for (let pass = 0; pass < iterations; ++pass) {
    const cycleStart = mark();
    if (targets.length > 0) {
      const clearStart = mark();
      for (const target of targets) clearCache(target, options);
      addMeasurement('clear', clearStart);
    }
    const loadStart = mark();
    const loaded = await load();
    addMeasurement('load', loadStart);
    const exerciseStart = mark();
    const outcome = await exercise(loaded);
    addMeasurement('exercise', exerciseStart);
    addMeasurement('cycle', cycleStart);

    assert.deepEqual(outcome, signature, 'Workload returned an incorrect result');
    graphSize = moduleCount();
    reloadedModules += verify(loaded, previous, pass);
    previous = loaded;
  }

  for (const result of Object.values(totals)) {
    result.cpuMS = result.userCPUms + result.systemCPUms;
  }
  console.log(JSON.stringify({
    workload, mode, iterations, graphSize, targets: targets.length, reloadedModules,
    signature, phases: totals, maxRSSKiB: process.resourceUsage().maxRSS,
    node: process.version,
  }));
}

async function setupCJS() {
  const npmRoot = realpathSync(process.env.BENCH_NPM_ROOT);
  const entry = require.resolve(join(npmRoot, 'node_modules/@npmcli/arborist'));
  const packagePath = join(dirname(dirname(entry)), sep);
  const graphPrefix = join(npmRoot, 'node_modules') + sep;
  const load = () => require(entry);
  const exercise = async (Arborist) => {
    const tree = await new Arborist({ path: npmRoot }).loadActual();
    return {
      name: tree.package.name,
      inventorySize: tree.inventory.size,
      arborist: [...tree.inventory.query('name', '@npmcli/arborist')].length,
      pacote: [...tree.inventory.query('name', 'pacote')].length,
    };
  };
  const graph = () => Object.entries(require.cache).filter(([filename]) => filename.startsWith(graphPrefix));
  const initialized = mode === 'cold' ? undefined : load();
  const signature = initialized === undefined
    ? { name: 'npm', inventorySize: Number(process.env.BENCH_NPM_INVENTORY ?? 144), arborist: 1, pacote: 1 }
    : await exercise(initialized);
  assert.equal(signature.name, 'npm');
  assert.equal(signature.arborist, 1);
  assert.equal(signature.pacote, 1);
  assert(signature.inventorySize > 100);
  let previousGraph = new Map(graph());
  const targets = Array.from(previousGraph.keys()).filter(
    (filename) => mode === 'full' || (mode === 'partial' && filename.startsWith(packagePath)),
  );
  const targetSet = new Set(targets);
  if (targets.length > 0) assert(targetSet.has(entry));
  if (mode === 'partial') assert(targets.length < previousGraph.size);

  return {
    load, exercise, initialized, targets, signature, moduleCount: () => graph().length,
    verify(loaded, previous) {
      const current = new Map(graph());
      assert(current.size >= 200);
      if (mode === 'cold') return current.size;
      assert.equal(current.size, previousGraph.size);
      assert.equal(loaded === previous, mode === 'warm');
      let changed = 0;
      for (const [filename, original] of previousGraph) {
        assert(current.has(filename), `Module was not loaded again: ${filename}`);
        if (current.get(filename) !== original) {
          assert(targetSet.has(filename), `Untargeted module reloaded: ${filename}`);
          ++changed;
        }
      }
      assert.equal(changed, targets.length);
      previousGraph = current;
      return changed;
    },
  };
}

async function setupESM() {
  assert(Number.isSafeInteger(size) && size > 1, 'Specify a generated ESM graph size');
  const directory = join(__dirname, 'graphs', String(size));
  assert(existsSync(directory), 'Run generate.cjs for this graph size');
  const files = Array.from({ length: size }, (_, id) => `n${id}.mjs`);
  const hasShared = size > 7;
  if (hasShared) files.push('shared.mjs');
  const specifiers = files.map((file) => pathToFileURL(join(directory, file)).href);
  const load = () => import(specifiers[0]);
  const exercise = (namespace) => ({ own: namespace.own, subtree: namespace.subtree });
  const signature = { own: 1, subtree: size * (size + 1) / 2 };
  const counts = new Uint32Array(files.length);
  globalThis.benchEvaluationCounts = counts;
  const initialized = mode === 'cold' ? undefined : await load();
  const targets = mode === 'full' ? specifiers : mode === 'partial'
    ? specifiers.slice(0, Math.max(1, Math.floor(size / 8)))
    : [];

  return {
    load, exercise, initialized, signature, targets,
    moduleCount: () => counts.length,
    verify(loaded, previous, pass) {
      if (mode !== 'cold') assert.equal(loaded === previous, mode === 'warm');
      for (let id = 0; id < counts.length; ++id) {
        const expected = 1 + (id < targets.length ? pass + 1 : 0);
        assert.equal(counts[id], expected, `Incorrect evaluation count for ${files[id]}`);
      }
      return mode === 'cold' ? counts.length : targets.length;
    },
  };
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
