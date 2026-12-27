"""Verify both patches against a configured Node checkout and compile the touched C++ units."""
from pathlib import Path
import os,subprocess as sp,resource,shlex,tempfile,time,sys,shutil
root=Path(__file__).resolve().parents[1]
source=Path(sys.argv[1]).resolve()
mk=(source/'out/tools/v8_gypfiles/v8_base_without_compiler.target.mk').read_text()
def flags(k):
    value=mk.split(k+'_Release :=',1)[1].split('\n\n',1)[0].replace('\\\n',' ')
    return shlex.split(value.replace('$(srcdir)',str(source)).replace('$(obj)',str(source/'out/Release/obj')))
def run(case):
    diff=(root/'patches'/f'node-map-{case}.patch').resolve()
    sp.run(['git','apply','--check',diff],cwd=source,check=True)
    paths=[l[6:] for l in diff.read_text().splitlines() if l.startswith('--- a/')]
    with tempfile.TemporaryDirectory() as d:
        base=Path(d)
        for rel in paths:
            (base/rel).parent.mkdir(parents=True,exist_ok=True)
            shutil.copyfile(source/rel,base/rel)
        sp.run(['git','apply',diff],cwd=base,check=True)
        inc=base/'deps/v8'
        args=flags('DEFS')+flags('CFLAGS')+flags('CFLAGS_CC')+['-I'+str(inc)]+flags('INCS')
        args+=['--param','ggc-min-expand=7','--param','ggc-min-heapsize=4096','-fmax-errors=3','-g0','-O0']
        objs=[]
        for rel in paths:
            if not rel.endswith('.cc'):continue
            obj=base/(Path(rel).stem+'.o')
            print(case,rel,'starting',flush=True)
            start=time.monotonic()
            sp.run(['g++',*args,'-c',base/rel,'-o',obj],cwd=source,check=True)
            print(case,rel,'passed',round(time.monotonic()-start,1),resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss,flush=True)
            objs.append(obj)
        if len(objs)>1:
            sp.run(['ld','-r',*objs,'-o',base/'combined-v8.o'],check=True)
            print(case,'relocatable link passed',flush=True)
for name in sys.argv[2:] or ['bulk','split']:
    run(name)
