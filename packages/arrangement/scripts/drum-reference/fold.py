"""Fold active bars into a 2-bar (or N-bar) cycle; print how often each 1/24-beat slot is hit."""
import json, sys
from collections import Counter
d = json.load(open(sys.argv[1])); N = int(sys.argv[2]); bars = eval(sys.argv[3]); thr = float(sys.argv[4])
names = ["1", "e", "&", "a"]
def label(p):  # p in 0..96*N-1
    bar, r = divmod(p, 96); beat, s = divmod(r, 24)
    if s % 6 == 0: l = names[s // 6]
    elif s % 3 == 0: l = names[s // 6] + "+32"
    elif s % 8 == 0: l = f"8trip{s//8}"
    elif s % 4 == 0: l = f"16trip{s//4}"
    else: l = f"{s}/24"
    return f"bar{bar+1} beat{beat+1} {l}"
cycles = Counter(b // N for b in bars)
ncyc = len(cycles)
for k in ("kick", "snare", "hat"):
    c = Counter(); lv = {}
    for h in d[k]:
        if h["bar"] in bars:
            p = (h["bar"] % N) * 96 + h["pos"]; c[p] += 1; lv.setdefault(p, []).append(h["s"])
    print(f"== {k} (cycles={ncyc})")
    for p in sorted(c):
        f = c[p] / ncyc
        if f >= thr: print(f"   {label(p):28s} {f*100:4.0f}%  level {sum(lv[p])/len(lv[p]):.2f}")
