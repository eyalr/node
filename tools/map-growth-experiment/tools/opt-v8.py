"""Use Node gyp defines and V8 include paths, with optimized code and no LTO."""
from pathlib import Path
import os,subprocess as sp,resource,shlex,sys,shutil,time
root=Path(__file__).resolve().parents[1]
source=Path(sys.argv[1]).resolve()
mk=(source/'out/tools/v8_gypfiles/v8_base_without_compiler.target.mk').read_text()
def flags(k):
    value=mk.split(k+'_Release :=',1)[1].split('\n\n',1)[0].replace('\\\n',' ')
    return shlex.split(value.replace('$(srcdir)',str(source)).replace('$(obj)',str(source/'out/Release/obj')))
rel='deps/v8/src/objects/ordered-hash-table.cc'
for case in sys.argv[2:]:
    base=root/'tmp'/case
    (base/rel).parent.mkdir(parents=True,exist_ok=True)
    shutil.copyfile(source/rel,base/rel)
    if case!='stock-v8':
        patch=root/'patches'/('node-map-'+case+'.patch')
        sp.run(['git','apply','--check',patch],cwd=source,check=True)
        sp.run(['git','apply',patch],cwd=base,check=True)
    args=flags('DEFS')+flags('CFLAGS')+flags('CFLAGS_CC')+['-I'+str(base/'deps/v8')]+flags('INCS')
    args+=['--param','ggc-min-expand=9','--param','ggc-min-heapsize=8192','-fmax-errors=3','-g0','-fno-lto','-O3']
    obj=base/'ordered-hash-table.o'
    start=time.monotonic()
    sp.run(['g++',*args,'-c',base/rel,'-o',obj],cwd=source,check=True)
    print(case,'-O3 passed',round(time.monotonic()-start,2),resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss,flush=True)
    print(sp.check_output(['size',obj],text=True))
    syms=sp.check_output(['nm','-C','-S',obj],text=True)
    for line in syms.splitlines():
        if 'OrderedHashTable<' in line and '::Rehash<' in line and 'OrderedHashMap' in line and ' [clone' not in line:
            print('map rehash',int(line.split()[1],16),line[-78:])
    body=sp.check_output(['objdump','-C','-d',obj],text=True)
    print('prefetch instructions',sum('prefetcht' in t for t in body.splitlines()))
