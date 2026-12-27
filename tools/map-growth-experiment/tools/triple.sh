#!/bin/bash
set -eu
export GUARD=3 ROUNDS=11 SEEDS="22531 23549 24671 25469 26501 27437 28351 29333 30403"
bash tools/run-node.sh "$1"
