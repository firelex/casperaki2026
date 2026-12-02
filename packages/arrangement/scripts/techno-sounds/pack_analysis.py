"""Measurements shared by the pack plan scripts (plan-*.py, docs/74): key and mode, low end, loudness shape, pitch."""
import re
from pathlib import Path

import librosa
import numpy as np
import soundfile as sf
from scipy.signal import butter, sosfilt

KEYS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
FLAT = {'Db': 'C#', 'Eb': 'D#', 'Gb': 'F#', 'Ab': 'G#', 'Bb': 'A#'}
MAJ = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
MIN = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])
LOW_END_SHARE = 0.3


def mono(path, seconds=None):
    a, sr = sf.read(path, always_2d=True)
    m = a.mean(axis=1)
    return (m[: int(seconds * sr)] if seconds else m), sr


def low_end_share(path):
    m, sr = mono(path)
    lo = sosfilt(butter(4, 110, 'low', fs=sr, output='sos'), m)
    return float(np.sqrt(np.mean(lo ** 2)) / (np.sqrt(np.mean(m ** 2)) + 1e-12))


def estimate_key(path):
    y, sr = librosa.load(path, sr=22050, mono=True)
    c = librosa.feature.chroma_cqt(y=y, sr=sr, fmin=librosa.note_to_hz('C1'), n_octaves=6).mean(1)
    return max((np.corrcoef(np.roll(t, i), c)[0, 1], KEYS[i], m) for i in range(12) for t, m in ((MAJ, 'major'), (MIN, 'minor')))


def shape(path):
    m, sr = mono(path)
    env = np.abs(m)
    pk = env.max() + 1e-12
    i0 = int(np.argmax(env > pk * 0.03))
    last = int(np.nonzero(env > pk * 1e-3)[0][-1])
    dur = (last - i0) / sr
    r = librosa.feature.rms(y=m[i0:last + 1].astype(np.float32), frame_length=2205, hop_length=441)[0]
    peak_frac = (np.argmax(r) * 441 / sr) / max(dur, 1e-3)
    tail = float(r[int(len(r) * 0.8):].mean() / (r.max() + 1e-9))
    seg = m[i0:i0 + int(sr * min(max(dur, 0.05), 1.0))]
    spec = np.abs(np.fft.rfft(seg * np.hanning(len(seg))))
    fr = np.fft.rfftfreq(len(seg), 1 / sr)
    # attack: time from the onset to 70% of the loudest 10 ms
    sm = np.convolve(env[i0:last + 1], np.ones(int(sr * 0.01)) / int(sr * 0.01), 'same')
    attack = float(np.argmax(sm > sm.max() * 0.7) / sr)
    return {'dur': dur, 'peakFrac': peak_frac, 'tail': tail, 'centroid': float((spec * fr).sum() / spec.sum()), 'attack': attack}


def measured_midi(path):
    y, sr = librosa.load(path, sr=22050, mono=True, duration=1.5)
    f, v, _ = librosa.pyin(y, fmin=25, fmax=2000, sr=sr, frame_length=4096)
    f = f[v]
    return float(librosa.hz_to_midi(np.median(f))) if len(f) else None


def fundamental_midi(path, pc):
    """The sounding note of pitch class `pc`: the lowest octave whose fundamental is within 15 dB of the strongest peak
    of the spectrum (pitch tracking misreads these synths by octaves; a spectrum shows where the fundamental is)."""
    a, sr = sf.read(path, always_2d=True)
    m = a.mean(axis=1)[: int(1.5 * sr)]
    spec = np.abs(np.fft.rfft(m * np.hanning(len(m))))
    fr = np.fft.rfftfreq(len(m), 1 / sr)
    top = spec.max()
    for midi in range(pc + 12, 109, 12):
        f = 440 * 2 ** ((midi - 69) / 12)
        band = (fr > f * 0.97) & (fr < f * 1.03)
        if band.any() and spec[band].max() >= top * 10 ** (-15 / 20):
            return midi
    return None


def nearest_with_pc(pc, midi):
    return min((midi_c for midi_c in range(12, 108) if midi_c % 12 == pc), key=lambda n: abs(n - midi))


def preset_of(path):
    return re.sub(r'[^A-Za-z0-9_#+-]+', '_', Path(path).stem).strip('_').replace('#', '_')
