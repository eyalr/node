"""Recreate the source-identifier corpora from pinned clean checkouts."""
from pathlib import Path
import hashlib, re, subprocess, sys
py, node, ucd, dest = map(Path, sys.argv[1:])
assert hashlib.sha256(ucd.read_bytes()).hexdigest() == '2fc713e6a31a87c4850a37fe2caffa4218180fadb5de86b43a143ddb4581fb86'
def files(root,sub,ext):
    names=subprocess.check_output(['git','ls-files','-z','--',sub],cwd=root)
    return sorted(p for p in names.decode().split('\0') if p.endswith(ext))
pattern=re.compile(r'[A-Za-z_][A-Za-z0-9_]{2,}')
def words(root,paths):
    return [v for p in paths for v in pattern.findall((root/p).read_text(errors='ignore'))]
sources=files(py,'Lib','.py')
lib=words(py,[p for p in sources if not p.startswith('Lib/test/') and '/tests/' not in p])
tests=words(py,[p for p in sources if p.startswith('Lib/test/')])
npm=words(node,files(node,'deps/npm','.js'))
names=[line.split(';')[1] for line in ucd.read_text().splitlines() if not line.split(';')[1].startswith('<')]
keys=dict.fromkeys(lib+tests+npm+names)
dest.mkdir(parents=True,exist_ok=True)
for name,seq,digest in [
    ('keys',keys,'fb97b0c919cad6d1cc46ab7a51b5af88ac486f7f427891c390da6683927cc958'),
    ('node',npm,'2f3c8bf7c39f6ba9d5ffaaec19d09b68e82caf79fd54158146b633852115dfa9'),
    ('stdlib',lib,'7bbfae4e9bcfcd972915c854ad076442181dd383c38470908ee6104bca6eca68')]:
    data='\n'.join(seq).encode()
    assert hashlib.sha256(data).hexdigest()==digest, name
    print(name,len(seq),digest)
    (dest/(name+'.txt')).write_bytes(data)
