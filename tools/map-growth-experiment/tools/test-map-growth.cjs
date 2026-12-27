'use strict';
// Exercise the observable behaviour that growth must preserve. The oracle
// tracks insertion order by appending indices and marking removals in an array.
const assert = require('node:assert/strict');
const keys = [NaN, -0, '0', undefined, null, 1n, Symbol('name'), {}, [], true];
for (let i=keys.length; i<175000; ++i) keys.push(i%3===0 ? {i} : i%3===1 ? 'item '+i : i);
const canonical = i => i===1 ? 0 : keys[i];
const present = new Int32Array(keys.length).fill(-1);
const entries = [];
const map = new Map();
function set(i,value) {
  let at=present[i];
  if (at<0) { at=entries.length; present[i]=at; entries.push([canonical(i),value]); }
  else entries[at][1]=value;
  map.set(keys[i],value);
}
function remove(i) {
  assert.equal(map.delete(keys[i]),present[i]>=0);
  if (present[i]>=0) { entries[present[i]]=null; present[i]=-1; }
}
function check() {
  let n=0;
  for (let j=0;j<entries.length;j++) {
    const e=entries[j];
    if (e===null) continue;
    ++n;
    assert.equal(map.has(e[0]),true);
    assert.equal(map.get(e[0]),e[1]);
  }
  assert.equal(n,map.size);
}
for (let i=0; i<1024; i++) set(i,i);
const it=map.entries();
let cursor=0;
function step() {
  while (cursor<entries.length && entries[cursor]===null) cursor++;
  const item=it.next();
  assert.equal(item.done,cursor===entries.length);
  if (!item.done) {
    assert.equal(item.value[0],entries[cursor][0]);
    assert.equal(item.value[1],entries[cursor++][1]);
  }
}
for (let i=0;i<17;i++) step();
for (let i=1024;i<131073;i++) {
  set(i,i);
  if ((i & (i-1))===0 || i%2048===127 || i%2048===128) {
    set(0,-i); set(1,undefined); step(); check();
    if (global.gc && (i & (i-1))===0) global.gc();
  }
}
for (let i=42;i<131073;i+=3) remove(i);
for (let i=131073;i<175000;i++) set(i,-i);
for (let i=42;i<131073;i+=6) set(i,undefined);
check();
for (let i=0;i<175000;i++) if (present[i]<0) assert.equal(map.has(keys[i]),false);
while (cursor<entries.length) step();
step();
const after=map.keys();
after.next();
map.clear(); map.set('again',7);
assert.deepEqual(after.next(),{value:'again',done:false});
assert.equal(after.next().done,true);
console.log(process.version,'Map growth, mutation, live iterators and clear passed');
