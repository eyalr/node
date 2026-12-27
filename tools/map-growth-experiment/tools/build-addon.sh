#!/bin/bash
set -eu
mkdir -p tmp
g++ -O3 -std=c++20 -g0 -fPIC -shared -fvisibility=hidden -I"$1/include/node" tools/live-map.cc -o tmp/live-map.node
"$1/bin/node" -e 'const m=new Map(Array.from({length:4096},(_,i)=>[i,i])); const b=require("./tmp/live-map.node"); console.log(b.measure(m,1,13),b.insert(m,4096),m.size)'
