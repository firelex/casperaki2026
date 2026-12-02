import json, sys
from collections import defaultdict
d = json.load(open(sys.argv[1])); lo, hi = int(sys.argv[2]), int(sys.argv[3])
def row(hits, bar, res):  # res = steps per cell (6 = 16ths, 3 = 32nds)
    cells = ["."] * (96 // res)
    for h in hits:
        if h["bar"] != bar: continue
        if h["pos"] % res == 0: cells[h["pos"] // res] = "X" if h["s"] > 0.5 else "x"
        else: cells[h["pos"] // res] = "3" if cells[h["pos"] // res] == "." else "#"
    s = "".join(cells); n = len(s) // 4
    return "|".join(s[i*n:(i+1)*n] for i in range(4))
by = defaultdict(int)
for h in d["kick"] + d["hat"] + d["snare"]: by[h["bar"]] += 1
for b in range(lo, hi):
    if not by[b]: continue
    print(f"bar {b:3d} {d['t0']+b*d['bar_s']:6.1f}s K {row(d['kick'],b,6)}  S {row(d['snare'],b,6)}  H {row(d['hat'],b,3)}")
