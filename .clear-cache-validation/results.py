"""Print paired CPU deltas, process medians, and a distribution-free interval."""
import json,math,statistics as st,collections,sys
def show(files):
 rows=collections.defaultdict(lambda:collections.defaultdict(dict))
 for path in files:
  for line in open(path):
   r=json.loads(line)
   assert r['variant'] in ('main','chosen')
   rows[r['case']][r['variant']][r['pair']]=r
 for case,variants in sorted(rows.items()):
  a,b=variants['main'],variants['chosen']
  assert a.keys()==b.keys()
  assert all(a[i].get('signature')==b[i].get('signature') and a[i]['reloadedModules']==b[i]['reloadedModules'] for i in a)
  print(case, len(a),'pairs')
  for phase in ['clear','load','cycle','wall','rss']:
   def val(r):
    if phase=='rss':return r['maxRSSKiB']/1024
    n=r['iterations'] if r['mode']!='hot' else 1
    if phase=='wall':return r['phases']['cycle']['wallMS']/n
    return r['phases'].get(phase,{}).get('cpuMS',0)/n
   x,y=[[val(rs[i]) for i in a] for rs in [a,b]]
   if min(x)==0:continue
   d=sorted(100*(j/i-1) for i,j in zip(x,y))
   print(f'  {phase:6} {st.median(x):8.2f} {st.median(y):8.2f} {st.median(d):+6.1f}%   {sum(t<0 for t in d)}/{len(d)} lower',end='')
   n=len(d)
   bounds=[k for k in range(n//2) if 2*sum(math.comb(n,i) for i in range(k+1))/2**n<=.05]
   if bounds:
    k=max(bounds)
    print(f'   [{d[k]:+.1f}%, {d[-1-k]:+.1f}%]')
   else: print()
if __name__=='__main__': show(sys.argv[1:])
