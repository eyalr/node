#!/bin/bash
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd -P)
patchdir=${1:-$here/../patches}
temp=$(mktemp -d)
trap 'rm -f "$temp/split.h" "$temp/check"; rmdir "$temp"' EXIT
awk '/^\+template <typename Read, typename Write, typename Side>/{emit=1} /^\+}  \/\/ namespace/{emit=0} emit{print substr($0,2)}' "$patchdir/node-map-split.patch" >"$temp/split.h"
g++ -std=c++20 -O1 -g0 -Wall -fsanitize=undefined -fno-sanitize-recover=all -I"$temp" "$here/check-split.cc" -o "$temp/check"
"$temp/check"
