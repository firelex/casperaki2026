"""Re-snap hits.json using a per-bar phase taken from the hits (circular mean on the 16th grid, +-4 bars)."""
import json, sys
import numpy as np
p = sys.argv[1]; d = json.load(open(p)); BAR, T0 = d["bar_s"], d["t0"]; six = BAR / 16
allt = np.array([h["t"] for k in ("kick", "snare", "hat") for h in d[k]])
allw = np.array([h["s"] for k in ("kick", "snare", "hat") for h in d[k]])
nbars = int((allt.max() - T0) / BAR) + 2
shift = np.zeros(nbars)
for b in range(nbars):
    lo, hi = T0 + (b - 4) * BAR, T0 + (b + 5) * BAR
    m = (allt >= lo) & (allt < hi)
    if m.sum() < 8: continue
    z = (allw[m] * np.exp(2j * np.pi * (allt[m] - T0) / six)).sum()
    shift[b] = np.angle(z) / (2 * np.pi) * six
d["phase_shift_ms"] = (shift * 1000).round(1).tolist()
for k in ("kick", "snare", "hat"):
    for h in d[k]:
        b0 = int(np.floor((h["t"] - T0) / BAR)); sh = shift[min(max(b0, 0), nbars - 1)]
        q = (h["t"] - T0 - sh) / BAR * 96; s = int(round(q))
        h.update(bar=s // 96, pos=s % 96, err_ms=round((q - s) * BAR / 96 * 1000, 1))
json.dump(d, open(p, "w"))
print(p.split("/")[-2], "phase shift ms p10/50/90:", np.percentile(shift[shift != 0] * 1000, [10, 50, 90]).round(1))
for k in ("kick", "snare", "hat"):
    e = np.array([h["err_ms"] for h in d[k]]); print(f"  {k}: median |off-grid| {np.median(abs(e)):.1f} ms")
