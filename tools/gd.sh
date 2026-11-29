#!/bin/bash
# show diff for one case: tools/gd.sh FILE N
node tools/difftest.js "$1" "^$2\$" > /tmp/gd.txt
python3 - <<'P'
t=open('/tmp/gd.txt').read()
if '--- real' not in t: print(t); raise SystemExit
a=t.split('--- real\n',1)[1]; r,sim=a.split('\n--- sim\n',1); sim=sim.rsplit('\n\n',1)[0]
import difflib
print(''.join(difflib.unified_diff(r.splitlines(1), sim.splitlines(1), 'real','sim', n=2)))
P
