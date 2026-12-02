"""Kick / snare / hi-hat hits from a Demucs drum stem, snapped to a fitted steady bar grid.
Usage: python measure_hits.py <drums.wav> <beats.json> <bar_seconds_guess> <name>
(writes hits.json next to the drum stem; then regrid.py hits.json, then show.py / fold.py; see docs/69-casperaki-pop-drums.md)"""
import json, sys
from pathlib import Path
import librosa, numpy as np
from scipy.signal import butter, sosfiltfilt, find_peaks

SR, HOP, SPB = 44100, 128, 24          # 24 grid steps per beat, 96 per bar
drums_p, beats_p, L0, name = sys.argv[1], sys.argv[2], float(sys.argv[3]), sys.argv[4]

db = np.array(json.loads(Path(beats_p).read_text())["downbeats"])
idx = np.round((db - db[0]) / L0); a, c = np.polyfit(idx, db, 1); r = db - (a * idx + c)
for _ in range(3):
    m = abs(r) < 0.03; a, c = np.polyfit(idx[m], db[m], 1); r = db - (a * idx + c)
BAR, T0 = a, c

y, _ = librosa.load(drums_p, sr=SR, mono=True)

def env(lo, hi, frame):
    kind, f = (("lowpass", hi) if lo is None else ("highpass", lo) if hi is None else ("bandpass", [lo, hi]))
    b = sosfiltfilt(butter(4, f, btype=kind, fs=SR, output="sos"), y)
    return librosa.feature.rms(y=b, frame_length=frame, hop_length=HOP)[0]

def hits(e, rise_frames, min_db, gap_s, rel):
    d = 20 * np.log10(e + 1e-9)
    rise = d - np.concatenate([np.full(rise_frames, d[0]), d[:-rise_frames]])
    pk, _ = find_peaks(rise, height=min_db, distance=max(1, int(gap_s * SR / HOP)))
    lvl = e / np.percentile(e, 99.5)
    look = int(0.03 * SR / HOP)
    s = np.array([lvl[p:p + look].max() for p in pk])
    k = s > rel
    return pk[k] * HOP / SR, s[k]

kick = hits(env(None, 120, 1024), 4, 5.0, 0.08, 0.25)
snare = hits(env(1000, 5000, 512), 3, 6.0, 0.08, 0.25)
hat = hits(env(8000, None, 256), 2, 5.0, 0.02, 0.05)

def grid(ts, ss):
    q = (ts - T0) / BAR * 4 * SPB; st = np.round(q).astype(int)
    return [dict(t=round(float(t), 4), bar=int(s // 96), pos=int(s % 96), s=round(float(x), 3),
                 err_ms=round(float((qq - s) / SPB * BAR / 4 * 1000), 1)) for t, s, x, qq in zip(ts, st, ss, q)]

out = dict(name=name, bar_s=BAR, bpm=240 / BAR, t0=T0, kick=grid(*kick), snare=grid(*snare), hat=grid(*hat))
Path(drums_p).with_name("hits.json").write_text(json.dumps(out))
print(f"{name}: {out['bpm']:.2f} BPM; kicks {len(out['kick'])}, snares {len(out['snare'])}, hats {len(out['hat'])}")
for k in ("kick", "snare", "hat"):
    e = np.array([h["err_ms"] for h in out[k]])
    print(f"  {k}: |offset from 96-step grid| median {np.median(abs(e)):.1f} ms, mean signed {e.mean():+.1f} ms (step = {BAR/96*1000:.1f} ms)")
