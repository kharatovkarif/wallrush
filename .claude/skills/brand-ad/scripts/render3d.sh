#!/bin/bash
# final 3D frames: only the frames the edit really uses, lowest priority
cd /tmp/claude-0/s/330960108614/scratchpad/ad
python3 - > need.txt <<'P'
from cut import S
need={}
for s in S:
    k,_,n=s['src'].partition(':')
    if k=='3d': need.setdefault(n,set()).update(range(s['a'],s['a']+s['n']))
for n in ('jump','finish','red','logo','path','maze','run','chase','goal','yellow','green'):
    if n in need: print(n,','.join(map(str,sorted(need[n]))))
P
while read n l; do LIST=$l TUNE="use_light_tree=0" nice -n 19 bl/bin/python board.py $n 540x960 5 0 999 1 2>&1 | grep --line-buffered "Error:\|FRAME"; done < need.txt
echo ALLDONE
