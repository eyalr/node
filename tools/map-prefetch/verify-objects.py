"""Check that an incremental Node build changed only the Map translation unit and generated snapshot outputs."""

import sys
from pathlib import Path

root = Path(sys.argv[1])


def manifest(path):
    result = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        digest, filename = line.split("  ", 1)
        if filename in result:
            raise ValueError(f"Duplicate object path: {filename}")
        result[filename] = digest
    return result


stock = manifest(root / "objects-stock.sha256")
gated = manifest(root / "objects-gated.sha256")
if stock.keys() != gated.keys():
    raise SystemExit(f"Object set differs: {sorted(stock.keys() ^ gated.keys())}")
changed = {name for name in stock if stock[name] != gated[name]}
print(f"Compared {len(stock)} object files; {len(changed)} changed")
for name in sorted(changed):
    print(name)
map_files = {name for name in changed if name.endswith("/v8/src/objects/ordered-hash-table.o")}
if len(map_files) != 1:
    raise SystemExit(f"Expected one changed production ordered-hash-table.o; found {len(map_files)}")
for name in changed - map_files:
    if not name.endswith(("/embedded.o", "/node_snapshot.o")):
        raise SystemExit(f"Unexpected changed object: {name}")
