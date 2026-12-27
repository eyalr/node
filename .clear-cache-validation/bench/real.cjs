'use strict';

const assert = require('node:assert/strict');
const { realpathSync, statSync } = require('node:fs');
const { clearCache, registerHooks } = require('node:module');
const { extname, join, sep } = require('node:path');
const { fileURLToPath, pathToFileURL } = require('node:url');
const { getOrInitializeCascadedLoader } = require('internal/modules/esm/loader');

const [, , mode, iterationArgument] = process.argv;
const iterations = Number(iterationArgument);
assert(['full', 'partial', 'warm', 'cold'].includes(mode), 'Specify full, partial, warm or cold');
assert(Number.isSafeInteger(iterations) && iterations > 0, 'Specify a positive iteration count');
assert(mode !== 'cold' || iterations === 1, 'A cold run must use one iteration');

const packageRoot = realpathSync(process.env.BENCH_PDF_LIB_ROOT);
const packagePrefix = pathToFileURL(join(packageRoot, 'es') + sep).href;
const entry = new URL('index.js', packagePrefix).href;
const options = { parentURL: pathToFileURL(__filename).href, resolver: 'import' };
const cache = getOrInitializeCascadedLoader().loadCache;
const totals = Object.fromEntries(['clear', 'load', 'exercise', 'cycle'].map((phase) => [
  phase, { wallMS: 0, userCPUms: 0, systemCPUms: 0 },
]));

const hook = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith(packagePrefix)
        && /^\.\.?\//.test(specifier) && extname(specifier) === '') {
      const url = new URL(specifier, context.parentURL);
      const filename = fileURLToPath(url);
      const adjacent = filename + '.js';
      const index = join(filename, 'index.js');
      if (statSync(adjacent, { throwIfNoEntry: false })?.isFile()) {
        return nextResolve(pathToFileURL(adjacent).href, context);
      }
      if (statSync(index, { throwIfNoEntry: false })?.isFile()) {
        return nextResolve(pathToFileURL(index).href, context);
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith(packagePrefix) && url.endsWith('.js')) {
      return nextLoad(url, { ...context, format: 'module' });
    }
    return nextLoad(url, context);
  },
});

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

async function exercise({ PDFDocument, StandardFonts }) {
  const document = await PDFDocument.create({ updateMetadata: false });
  const font = await document.embedFont(StandardFonts.Helvetica);
  document.setTitle('Module reload benchmark');
  const page = document.addPage([320, 240]);
  page.drawText('PDF round trip', { x: 32, y: 200, font });
  const field = document.getForm().createTextField('status');
  field.setText('Rendered');
  field.addToPage(page, { x: 32, y: 150, width: 150, height: 20, font });

  const bytes = await document.save({ useObjectStreams: true });
  const reopened = await PDFDocument.load(bytes, { updateMetadata: false });
  assert(bytes.length > 500);
  assert.equal(Buffer.from(bytes.subarray(0, 8)).toString('ascii'), '%PDF-1.7');
  return {
    title: reopened.getTitle(),
    pages: reopened.getPageCount(),
    size: reopened.getPage(0).getSize(),
    status: reopened.getForm().getTextField('status').getText(),
  };
}

function jobSnapshot() {
  return new Map(Array.from(cache.keys(), (url) => [url, cache.get(url)]));
}

function verifyReload(before, after, targetSet) {
  assert.equal(after.size, before.size);
  let changed = 0;
  for (const [url, job] of before.entries()) {
    assert(after.has(url), `Missing module job for ${url}`);
    const reloaded = after.get(url) !== job;
    assert.equal(reloaded, targetSet.has(url), `Incorrect module job identity for ${url}`);
    changed += Number(reloaded);
  }
  return changed;
}

async function run() {
  const signature = { title: 'Module reload benchmark', pages: 1, size: { width: 320, height: 240 }, status: 'Rendered' };
  let previous = mode === 'cold' ? undefined : await import(entry);
  if (previous !== undefined) assert.deepEqual(await exercise(previous), signature);
  let previousJobs = jobSnapshot();
  const ownJobs = () => Array.from(cache.keys()).filter((url) => url.startsWith(packagePrefix));
  const apiPrefix = new URL('api/', packagePrefix).href;
  const targets = ownJobs().filter((url) =>
    mode === 'full' || (mode === 'partial' && (url === entry || url.startsWith(apiPrefix))));
  const targetSet = new Set(targets);
  if (mode === 'partial' || mode === 'full') assert(targetSet.has(entry));
  let reloadedModules = 0;
  let graphSize;

  for (let pass = 0; pass < iterations; ++pass) {
    const cycleStart = mark();
    if (targets.length > 0) {
      const clearStart = mark();
      for (const target of targets) clearCache(target, options);
      addMeasurement('clear', clearStart);
    }

    const loadStart = mark();
    const loaded = await import(entry);
    addMeasurement('load', loadStart);
    const exerciseStart = mark();
    const outcome = await exercise(loaded);
    addMeasurement('exercise', exerciseStart);
    addMeasurement('cycle', cycleStart);
    assert.deepEqual(outcome, signature);
    assert.equal(loaded === previous, mode === 'warm');

    graphSize = ownJobs().length;
    assert(graphSize >= 100);
    const currentJobs = jobSnapshot();
    reloadedModules += mode === 'cold' ? graphSize : verifyReload(previousJobs, currentJobs, targetSet);
    previousJobs = currentJobs;
    previous = loaded;
  }

  for (const phase of Object.values(totals)) phase.cpuMS = phase.userCPUms + phase.systemCPUms;
  console.log(JSON.stringify({
    workload: 'pdf-lib', mode, iterations, graphSize, totalJobs: previousJobs.size,
    targets: targets.length, reloadedModules, signature, phases: totals,
    maxRSSKiB: process.resourceUsage().maxRSS, node: process.version,
  }));
}

run().finally(() => hook.deregister()).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
