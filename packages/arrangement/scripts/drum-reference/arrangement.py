"""Arrangement / production measurements from 4 Demucs stems. usage: arr.py <stem dir> <hits.json>"""
import json, sys
import numpy as np, soundfile as sf, librosa

d, hits = sys.argv[1], json.load(open(sys.argv[2]))
bar_s, t0 = hits['bar_s'], hits['t0']
stems = {}
for n in ['drums', 'bass', 'other', 'vocals']:
    x, sr = sf.read(f'{d}/{n}.wav')
    stems[n] = x
mix = sum(stems.values())
nb = int((len(mix) / sr - t0) // bar_s)

def db(v): return 20 * np.log10(np.maximum(v, 1e-9))
def rms(x): return np.sqrt(np.mean(x ** 2)) if len(x) else 0

print(f"bars {nb}, bar {bar_s:.3f}s, sr {sr}")
# --- per-bar levels per stem (dB rel. that stem's loudest bar) + mix level
lv = {n: np.array([db(rms(stems[n][int((t0 + b * bar_s) * sr):int((t0 + (b + 1) * bar_s) * sr)])) for b in range(nb)]) for n in stems}
lv['mix'] = np.array([db(rms(mix[int((t0 + b * bar_s) * sr):int((t0 + (b + 1) * bar_s) * sr)])) for b in range(nb)])
# brightness of 'other' per bar (spectral centroid) and hats energy (>8k) of drums
mono = {n: stems[n].mean(1) for n in stems}
def band(x, lo, hi):
    S = np.abs(np.fft.rfft(x)); f = np.fft.rfftfreq(len(x), 1 / sr)
    return db(np.sqrt(np.sum(S[(f >= lo) & (f < hi)] ** 2) / len(x)))
print("bar  mix  | drums bass other vox (dB rel. stem max) | other centroid Hz | kick-band hat-band")
for b in range(nb):
    s, e = int((t0 + b * bar_s) * sr), int((t0 + (b + 1) * bar_s) * sr)
    o = mono['other'][s:e]
    cen = np.mean(librosa.feature.spectral_centroid(y=o.astype(np.float32), sr=sr)) if rms(o) > 1e-4 else 0
    dr = mono['drums'][s:e]
    print(f"{b+1:3d} {lv['mix'][b]-lv['mix'].max():5.1f} | " + ' '.join(f"{lv[n][b]-lv[n].max():6.1f}" for n in ['drums', 'bass', 'other', 'vocals'])
          + f" | {cen:6.0f} | {band(dr,30,120):6.1f} {band(dr,8000,16000):6.1f}")

# --- stereo width per stem: side/mid energy
print("\nstereo width (side/mid dB):", {n: round(float(db(rms(stems[n][:, 0] - stems[n][:, 1]) / max(rms(stems[n][:, 0] + stems[n][:, 1]), 1e-9))), 1) for n in stems})
# --- level balance of stems over the whole song (dB, rel. mix)
print("stem level rel. mix (dB):", {n: round(float(db(rms(stems[n]) / rms(mix))), 1) for n in stems})
# --- spectral balance of the mix (octave-ish bands, dB rel. loudest)
m = mix.mean(1)
bands = [(20, 60), (60, 120), (120, 250), (250, 500), (500, 1000), (1000, 2000), (2000, 4000), (4000, 8000), (8000, 16000)]
S = np.abs(np.fft.rfft(m)); f = np.fft.rfftfreq(len(m), 1 / sr)
be = [db(np.sqrt(np.sum(S[(f >= lo) & (f < hi)] ** 2))) for lo, hi in bands]
print("mix spectrum:", ' '.join(f"{lo}-{hi}:{v-max(be):.1f}" for (lo, hi), v in zip(bands, be)))

# --- ducking: envelope of bass and other over the beat (24 steps a beat), relative to its mean
beat = bar_s / 4
for n in ['bass', 'other', 'vocals']:
    env = np.abs(mono[n]); hop = int(sr * beat / 24)
    fr = np.array([rms(mono[n][i:i + hop]) for i in range(int(t0 * sr), len(mono[n]) - hop, hop)])
    k = len(fr) // 24 * 24; prof = fr[:k].reshape(-1, 24)
    prof = prof[prof.mean(1) > np.percentile(prof.mean(1), 40)].mean(0)
    p = db(prof / prof.max())
    print(f"{n} level across one beat (24 steps, dB): " + ' '.join(f"{v:.0f}" for v in p))

# --- key / chords: chroma of bass+other
ho = mono['bass'] + mono['other']
ch = librosa.feature.chroma_cqt(y=ho.astype(np.float32), sr=sr, hop_length=4096)
names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
maj = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]); mnr = np.array([6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])
c = ch.mean(1); sc = [(np.corrcoef(c, np.roll(p, i))[0, 1], names[i] + q) for i in range(12) for p, q in [(maj, ' major'), (mnr, ' minor')]]
print("key:", sorted(sc)[-3:][::-1])
# bass root per bar (pyin on bass stem)
bm = librosa.resample(mono['bass'].astype(np.float32), orig_sr=sr, target_sr=11025)
f0, vf, _ = librosa.pyin(bm, fmin=30, fmax=300, sr=11025, hop_length=256)
tt = librosa.times_like(f0, sr=11025, hop_length=256)
roots = []
for b in range(nb):
    sel = (tt >= t0 + b * bar_s) & (tt < t0 + (b + 1) * bar_s) & vf
    if sel.sum() < 5: roots.append('-'); continue
    mid = np.round(librosa.hz_to_midi(f0[sel])).astype(int)
    vals, cnt = np.unique(mid % 12, return_counts=True)
    roots.append(names[vals[np.argmax(cnt)]])
print("bass root per bar:", ' '.join(roots))
# bass note lengths and glides
mid = librosa.hz_to_midi(f0)
notes, cur = [], None
for i in range(len(f0)):
    if vf[i] and cur is not None and abs(mid[i] - mid[cur[0]]) < 0.6: cur[1] = i
    else:
        if cur and cur[1] > cur[0]: notes.append(cur)
        cur = [i, i] if vf[i] else None
lens = np.array([(e - s) * 256 / 11025 / beat for s, e in notes])
print(f"bass notes: {len(notes)}, median length {np.median(lens):.2f} beats, share >= 1 beat {np.mean(lens>=1):.2f}")
dm = np.diff(mid); glide = np.sum(vf[1:] & vf[:-1] & (np.abs(dm) > 0.08) & (np.abs(dm) < 0.8))
print(f"bass frames in a pitch glide: {glide / max(vf.sum(),1):.3f}; median bass pitch MIDI {np.nanmedian(mid[vf]):.0f}")
