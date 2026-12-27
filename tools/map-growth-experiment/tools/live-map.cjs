'use strict';
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { measure, insert } = require('../tmp/live-map.node');
const seed = +process.argv[2];
let state = seed;
function rand() {
  return state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
}
function mix(list) {
  for (let i = list.length; i > 1; --i) {
    const j = rand() % i;
    [list[i-1],list[j]] = [list[j],list[i-1]];
  }
  return list;
}
function keys(file) {
  return fs.readFileSync('data/' + file + '.txt', 'utf8').split('\n');
}
const pool = keys('keys').slice(0,131072);
const npm = [...new Set(keys('node'))].slice(0,16384);
const lib = [...new Set(keys('stdlib'))].slice(0,32768);
const rounds = +(process.argv[3] || 7);
const three = process.env.GUARD === '3';
const last = three || process.env.GUARD === '2';
const second = last || process.env.GUARD === '1';
const names = three ? ['fused','duplicate','endpoints','triple'] : second ? ['fused','duplicate','guarded',last ? 'endpoints' : 'select'] : ['fused','bulk','batch16','ahead8','ahead16','ahead32','ahead64'];
const cases = {
  npm, lib, sequential: pool,
  shuffled: mix(pool.slice()),
  integers: Array.from({length:pool.length}, (_,i) => i),
  objects: mix(pool.map((x,i) => ({ i }))),
  mixed: mix(pool.map((x,i) => [x, i, { i }, i+.25][i%4])),
};
const emit = x => console.log(JSON.stringify(x));
if (second) {
  cases.small = cases.shuffled.slice(0,4096);
  cases.firstints = [10,20,...cases.shuffled.slice(2)];
  cases.clustered = [...cases.integers.slice(0,65536),...cases.shuffled.slice(65536)];
}
if (last) {
  cases.intends = [10,...cases.shuffled.slice(2),20];
  cases.single = [pool[0],...cases.integers.slice(1)];
  cases.medium = cases.shuffled.slice(0,16384);
}
if (three) {
  cases.lastonly = [...cases.integers.slice(0,-1),pool[0]];
  cases.gap = cases.intends.slice();
  cases.gap[cases.gap.length/2]=30;
  cases.alternate = cases.shuffled.map((x,i) => i%2 ? x : i);
}
for (const name of mix(Object.keys(cases))) {
  const seq = cases[name];
  const n = seq.length;
  const marker = Symbol('new');
  const make = () => {
    const map = new Map();
    for (let i=0; i<n; ++i) map.set(seq[i], i);
    assert.equal(map.size,n);
    return map;
  };
  const map = make();
  const arr = measure(map,rounds,rand(),second,last,three);
  assert.equal(arr.length,rounds*names.length);
  for (let i=0; i<arr.length; ++i) {
    emit([seed,Math.floor(i/names.length),name,n,names[i%names.length],arr[i]]);
  }
  if (second) continue;
  // Separately time the real single Map insertion with and without growth.
  for (let r=-1; r<rounds; ++r) {
    for (const grow of mix([true,false])) {
      const m=make();
      if (!grow) {
        m.set(marker,0);
        assert.ok(m.delete(marker));
      }
      const elapsed=insert(m,marker);
      assert.equal(m.size,n+1);
      assert.equal(m.get(marker),marker);
      const iterator=m.entries();
      for (let j=0; j<n; ++j) {
        const {value} = iterator.next();
        if (value[0]!==seq[j] || value[1]!==j) throw Error('incorrect ordering');
      }
      assert.equal(iterator.next().value[0],marker);
      assert.ok(iterator.next().done);
      if (r>=0) emit([seed,r,name,n,grow?'stock_growth':'stock_already_grown',elapsed]);
    }
  }
}
