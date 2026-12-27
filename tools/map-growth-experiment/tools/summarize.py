import sys,json,statistics as st,collections
from pathlib import Path
for arg in sys.argv[1:]:
    node='node' in Path(arg).name
    base='fused' if node else 'stock'
    vals=collections.defaultdict(dict)
    for l in open(arg):
        if node:
            s,r,case,n,v,t=json.loads(l)
            t=t/n if not v.startswith('stock_') else t
        else:s,r,case,v,t,rss=json.loads(l)
        vals[case,s,r][v]=t
    def median(x):return st.median(x)
    print(arg)
    for case in dict.fromkeys(k[0] for k in vals):
        d=collections.defaultdict(lambda:collections.defaultdict(list))
        raw=collections.defaultdict(list)
        for (c,s,r),row in vals.items():
            if c!=case or base not in row:continue
            for v,t in row.items():
                d[v][s].append(100*(t/row[base]-1))
                raw[v].append(t)
        parts=[]
        for v in sorted(d):
            if v==base or v.startswith('stock_'):
                value=median(raw[v])/(1 if node else 1e6)
                parts.append(f'{v} {value:.2f}')
            else:
                x=[median(a) for a in d[v].values()]
                parts.append(f'{v} {median(x):+.1f}({sum(i<0 for i in x)}/{len(x)})')
        print(case,*parts)
