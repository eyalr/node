#!/bin/bash
set -eu
node="$1/bin/node"
"$node" -p 'JSON.stringify([process.version,process.versions.v8])' >results/node-version.json
for seed in ${SEEDS:-2617 3011 3371 3751 4217 4789 5413};do
    echo "$seed" >&2
    taskset -c "${CPU:-7}" "$node" --random-seed="$seed" tools/live-map.cjs "$seed" "${ROUNDS:-7}"
done
