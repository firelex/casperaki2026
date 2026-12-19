"""Brings the Riemann techno pack's drum loops into the sample library the way the legacy library was built
(datigator-instruments/loopStretcher/loopStretcher.js): every loop is time-stretched with Rubber Band
(`--tempo <from>:<to> --fine --formant`) to each bpm of the techno range, so a song plays the copy made for its tempo
(the brain picks loops by bpm; the engine does not stretch). The loop at its own tempo keeps its plain name; stretched
copies end in `_modified`, as the library's do.

Each loop is first cut to whole bars at its tempo (a few files carry a short tail), every copy is levelled to the
library's loop level (-24 LUFS) and written as 256 kb/s MP3 under the library's layout and naming:
  percussionLoops/percussionLoopsElectronic_120-160bpm/
    percussionLoops - percussionLoopsElectronic_120-160bpm - techno - riemann - <Pack>_<Kind>_Loop_<n>_<bpm>bpm[_modified].mp3
(the catalog calls the folder `percussionLoopsElectronic_120-150bpm`; the brain translates the name, see
apps/brain/src/sounds/soundCatalog.ts diskPathOf).

Writes <out dir>/loops.manifest.json: one entry per file with its catalog fields and what the loop holds (`info`),
for the catalog import.

usage: python import-loops.py <pack dir> <out dir> <rubberband-r3.exe> <ffmpeg> [workers]
"""
import json
import re
import subprocess
import sys
import tempfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import soundfile as sf

BPMS = range(120, 151)
LUFS = -24.0
DISK_LOW = 'percussionLoopsElectronic_120-160bpm'
CATALOG_LOW = 'percussionLoopsElectronic_120-150bpm'

# Pack folder → what the loop holds (catalog `info`; the techno recipe picks loops that do not double its own kick).
KINDS = {
    'Beat Loops': 'full beat',
    'Groove Loops': 'full beat',
    'Kick Loops': 'kick',
    'Clap Loops': 'clap',
    'Snare Loops': 'snare',
    'HiHat Loops': 'hats',
    'Ride Loops': 'ride',
    'Percussion Loops': 'percussion',
    'Top Loops': 'top',
}
# Files whose name gives the wrong tempo (length measured: exactly 4 bars at 140 bpm).
TEMPO_FIX = {'RK_MG2_Clap_Loop_11_142bpm.wav': 140}


# A loop whose energy below 110 Hz is at least this share of the whole has a kick or a low drum in it (measured on the
# pack's labelled loops: every beat, groove and kick loop 0.73 or more, every hat, clap, ride and snare loop 0.18 or
# less). Such a loop is filed as 'low percussion', whatever its folder says, so no recipe lays it over its own kick.
LOW_END_SHARE = 0.3


def low_end_share(audio, sr):
    from scipy.signal import butter, sosfilt
    m = audio.mean(axis=1)
    lo = sosfilt(butter(4, 110, 'low', fs=sr, output='sos'), m)
    return float(np.sqrt(np.mean(lo ** 2)) / (np.sqrt(np.mean(m ** 2)) + 1e-12))


def kind_of(folder, audio, sr):
    kind = KINDS[folder]
    if kind not in ('full beat', 'kick') and low_end_share(audio, sr) >= LOW_END_SHARE:
        return 'low percussion'
    return kind


def tempo_of(name):
    m = re.search(r'_(\d{3})bpm', name) or re.search(r'_(1[2-4]\d)_', name)
    if not m:
        raise RuntimeError(f'no tempo in {name}')
    return TEMPO_FIX.get(name, int(m.group(1)))


def stem_of(name):
    s = re.sub(r'\.wav$', '', name)
    s = re.sub(r'^RK_', '', s)
    s = re.sub(r'_\d{3}bpm', '', s)
    s = re.sub(r'_1[2-4]\d_', '_', s)
    s = re.sub(r'_(A#|[A-G])?_?(?=Bass|Drum|Kick|Hat|Perc|Ride|Clap|Synth|Pad|FX)', '_', s)
    s = re.sub(r'_+', '_', s).strip('_')
    return s


def loudness(ffmpeg, path):
    out = subprocess.run([ffmpeg, '-hide_banner', '-nostats', '-i', str(path), '-af', 'ebur128', '-f', 'null', '-'],
                         capture_output=True, text=True).stderr
    m = re.findall(r'I:\s+(-?[\d.]+) LUFS', out)
    if not m:
        raise RuntimeError(f'ffmpeg printed no loudness for {path}')
    return float(m[-1])


def winpath(p):
    return subprocess.run(['wslpath', '-w', str(p)], capture_output=True, text=True, check=True).stdout.strip()


def render(job):
    """One stretched, levelled copy (a worker process)."""
    cut, bars, bpm, to, dest, rubberband, ffmpeg, tmpdir = job
    with tempfile.TemporaryDirectory(dir=tmpdir) as d:
        stretched = Path(cut)
        if to != bpm:
            stretched = Path(d) / 'st.wav'
            subprocess.run([rubberband, '--tempo', f'{bpm}:{to}', '--fine', '--formant', '-q', winpath(cut), winpath(stretched)],
                           check=True, capture_output=True)
        a, sr = sf.read(stretched, always_2d=True)
        want = int(round(bars * 4 * 60 / to * sr))
        a = a[:want] if len(a) >= want else np.concatenate([a, np.zeros((want - len(a), a.shape[1]))])
        lv = Path(d) / 'lv.wav'
        sf.write(lv, a, sr, subtype='FLOAT')
        a = a * 10 ** ((LUFS - loudness(ffmpeg, lv)) / 20)
        peak = np.abs(a).max()
        if peak > 0.98:
            a *= 0.98 / peak
        sf.write(lv, a.astype(np.float32), sr, subtype='FLOAT')
        subprocess.run([ffmpeg, '-hide_banner', '-loglevel', 'error', '-y', '-i', str(lv), '-b:a', '256k', str(dest)], check=True)
    return dest


def main(pack_dir, out_dir, rubberband, ffmpeg, workers='8'):
    out = Path(out_dir) / 'percussionLoops' / DISK_LOW
    out.mkdir(parents=True, exist_ok=True)
    tmpdir = Path(out_dir) / 'tmp-loops'
    (tmpdir / 'cut').mkdir(parents=True, exist_ok=True)
    manifest, jobs = [], []
    loops = sorted(p for p in (Path(pack_dir) / 'Loops (24bit WAV)').glob('*/*.wav') if p.parent.name in KINDS)
    for src in loops:
        bpm = tempo_of(src.name)
        stem = stem_of(src.name)
        audio, sr = sf.read(src, always_2d=True)
        if sr != 44100:
            raise RuntimeError(f'{src.name}: {sr} Hz')
        bar = 4 * 60 / bpm * sr
        bars = max(1, round(len(audio) / bar))
        n = int(round(bars * bar))
        if abs(len(audio) - n) > 0.05 * bar:
            raise RuntimeError(f'{src.name}: {len(audio) / sr:.3f} s is not whole bars at {bpm} bpm')
        audio = audio[:n] if len(audio) >= n else np.concatenate([audio, np.zeros((n - len(audio), audio.shape[1]))])
        kind = kind_of(src.parent.name, audio, sr)
        cut = tmpdir / 'cut' / f'{stem}.wav'
        sf.write(cut, audio, sr, subtype='FLOAT')
        for to in BPMS:
            preset = f'{stem}_{to}bpm' + ('' if to == bpm else '_modified')
            name = f'percussionLoops - {DISK_LOW} - techno - riemann - {preset}.mp3'
            manifest.append({
                'family': 'percussionLoops', 'lowLevel': CATALOG_LOW, 'mainStyle': 'techno', 'library': 'riemann',
                'preset': preset, 'bpm': to, 'key': None, 'info': f'{kind}; {bars} bars; from {src.name}',
                'normalisation': '-24LUFS', 'diskPath': f'percussionLoops/{DISK_LOW}/{name}',
                'timeSignature': '4/4',  # cut to whole bars of four beats (add-library-sounds refuses a loop without it)
            })
            if not (out / name).exists():  # an interrupted run's files are kept
                jobs.append((str(cut), bars, bpm, to, str(out / name), rubberband, ffmpeg, str(tmpdir)))
    (Path(out_dir) / 'loops.manifest.json').write_text(json.dumps(manifest, indent=1))
    print(f'{len(manifest)} copies, {len(jobs)} to render', flush=True)
    with ProcessPoolExecutor(int(workers)) as pool:
        for i, _ in enumerate(pool.map(render, jobs, chunksize=4)):
            if i % 200 == 0:
                print(f'{i}/{len(jobs)}', flush=True)
    print('done', flush=True)


if __name__ == '__main__':
    main(*sys.argv[1:6])
