"""Brings the Riemann techno pack's tonal loops (chord, synth, bass, pad, drone, atmosphere; plus the unpitched fx and
texture loops) into the sample library the way the legacy library built its keyed loops
(datigator-instruments/loopStretcher/fxAtmosphereStretcher.js): Rubber Band stretches every loop to each bpm of the
techno range and shifts it to each of the 12 keys (`--tempo <from>:<to> --pitch <semitones> --fine --formant`, shifts
kept within -6..+5 semitones), so a song plays the copy made for its tempo and key. Unpitched loops (fx, texture,
noise) get the tempo copies only.

A loop's key comes from its file name when the pack gives one (the pack's own label), else from a chroma key estimate;
its mode (minor / major) from the name ('m', 'min'), else the estimate when it agrees on the root, else 'unsure'.
Every copy is cut to whole bars, levelled to the library's loop level (-24 LUFS) and written as 256 kb/s MP3:
  tonalLoops/tonalLoops<Kind>/tonalLoops - tonalLoops<Kind> - techno - riemann - <Pack>_<Kind>_Loop_<n>_<bpm>bpm[_modified] - <key>.mp3

Writes <out dir>/tonal-loops.manifest.json for the catalog import; `info` starts with the mode ('minor; ...').

usage: python import-tonal-loops.py <pack dir> <out dir> <rubberband-r3.exe> <ffmpeg> [workers]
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

BPMS = range(125, 146)
LUFS = -24.0
KEYS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
FLAT = {'Db': 'C#', 'Eb': 'D#', 'Gb': 'F#', 'Ab': 'G#', 'Bb': 'A#'}
KINDS = {
    'Chord Loops': ('Chord', True), 'Synth Loops': ('Synth', True), 'Bass Loops': ('Bass', True),
    'Pad Loops': ('Pad', True), 'Drone Loops': ('Drone', True), 'Atmo Loops': ('Atmo', True),
    'Fx Loops': ('Fx', False), 'Texture and Noise Loops': ('Texture', False),
}
MAJ = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
MIN = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])


def tempo_of(name):
    m = re.search(r'_(\d{3})bpm', name) or re.search(r'_(1[2-4]\d)_', name)
    if not m:
        raise RuntimeError(f'no tempo in {name}')
    return int(m.group(1))


def label_of(name):
    """(root, 'minor' | None) from the pack's label, or None."""
    s = name[:-4]
    m = re.search(r'_([A-G])(b|#|_Sharp)?(m|min)?$', s.replace('__', '_')) \
        or re.search(r'_1[2-4]\d_([A-G])(b|#)?()_', s) or re.search(r'_\d{3}bpm_([A-G])(b|#)?(m|min)?_', s) \
        or re.search(r'_([A-G])(b|#)?(m|min)?_\d{3}bpm', s)
    if not m:
        return None
    root = m.group(1) + ('#' if m.group(2) in ('#', '_Sharp') else 'b' if m.group(2) == 'b' else '')
    return FLAT.get(root, root), ('minor' if m.group(3) else None)


def stem_of(name):
    s = name[:-4]
    s = re.sub(r'^RK_', '', s)
    s = re.sub(r'_([A-G])(b|#)?(m|min)?(?=_\d{3}bpm)', '', s)
    s = re.sub(r'_\d{3}bpm', '', s)
    s = re.sub(r'_1[2-4]\d_', '_', s)
    s = re.sub(r'_([A-G])(b|#|_Sharp)?(m|min)?$', '', s)
    s = re.sub(r'_(A#|D#|[A-G])_(?=[A-Z])', '_', s)
    return re.sub(r'_+', '_', s).strip('_')


def estimate_key(path):
    import librosa
    y, sr = librosa.load(path, sr=22050, mono=True)
    c = librosa.feature.chroma_cqt(y=y, sr=sr, fmin=librosa.note_to_hz('C1'), n_octaves=6).mean(1)
    r, root, mode = max((np.corrcoef(np.roll(t, i), c)[0, 1], KEYS[i], m) for i in range(12) for t, m in ((MAJ, 'major'), (MIN, 'minor')))
    return root, mode, r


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
    cut, bars, bpm, to, shift, dest, rubberband, ffmpeg, tmpdir = job
    with tempfile.TemporaryDirectory(dir=tmpdir) as d:
        st = Path(d) / 'st.wav'
        args = [rubberband, '-q', '--fine', '--formant']
        if to != bpm:
            args += ['--tempo', f'{bpm}:{to}']
        if shift != 0:
            args += ['--pitch', str(shift)]
        if len(args) == 4:
            st = Path(cut)
        else:
            subprocess.run(args + [winpath(cut), winpath(st)], check=True, capture_output=True)
        a, sr = sf.read(st, always_2d=True)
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


def main(pack_dir, out_dir, rubberband, ffmpeg, workers='16'):
    out_dir = Path(out_dir)
    tmpdir = out_dir / 'tmp-tonal'
    (tmpdir / 'cut').mkdir(parents=True, exist_ok=True)
    manifest, jobs = [], []
    for folder, (kind, pitched) in KINDS.items():
        for src in sorted((Path(pack_dir) / 'Loops (24bit WAV)' / folder).glob('*.wav')):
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
            cut = tmpdir / 'cut' / f'{stem}.wav'
            sf.write(cut, audio, sr, subtype='FLOAT')
            low = f'tonalLoops{kind}'
            folder_out = out_dir / 'tonalLoops' / low
            folder_out.mkdir(parents=True, exist_ok=True)
            if pitched:
                est_root, est_mode, r = estimate_key(str(src))
                label = label_of(src.name)
                if label:
                    root, mode = label
                    src_key = 'name'
                    if mode is None:
                        mode = est_mode if est_root == root else 'unsure'
                else:
                    root, mode, src_key = est_root, (est_mode if r >= 0.5 else 'unsure'), f'estimated (r={r:.2f})'
                targets = KEYS
            else:
                root, mode, src_key, targets = None, 'unpitched', None, [None]
            for to in BPMS:
                for key in targets:
                    shift = 0
                    if key is not None:
                        shift = (KEYS.index(key) - KEYS.index(root)) % 12
                        if shift > 5:
                            shift -= 12
                    preset = f'{stem}_{to}bpm' + ('' if (to == bpm and shift == 0) else '_modified')
                    name = f'tonalLoops - {low} - techno - riemann - {preset}' + (f' - {key}' if key else '') + '.mp3'
                    jobs.append((str(cut), bars, bpm, to, shift, str(folder_out / name), rubberband, ffmpeg, str(tmpdir)))
                    info = f'{mode}; {bars} bars; ' + (f'recorded in {root} ({src_key}), shifted {shift:+d}; ' if key else '') + f'from {src.name}'
                    manifest.append({
                        'family': 'tonalLoops', 'lowLevel': low, 'mainStyle': 'techno', 'library': 'riemann',
                        'preset': preset, 'bpm': to, 'key': key, 'info': info, 'normalisation': '-24LUFS',
                        'diskPath': f'tonalLoops/{low}/{name}',
                        'timeSignature': '4/4',  # cut to whole bars of four beats (add-library-sounds refuses a loop without it)
                    })
            print(f'{src.name}: {kind}, {bars} bars at {bpm} bpm, key {root} {mode}', flush=True)
    (out_dir / 'tonal-loops.manifest.json').write_text(json.dumps(manifest, indent=1))
    print(f'{len(jobs)} files to render', flush=True)
    todo = [j for j in jobs if not Path(j[5]).exists()]
    with ProcessPoolExecutor(int(workers)) as pool:
        for i, _ in enumerate(pool.map(render, todo, chunksize=4)):
            if i % 500 == 0:
                print(f'{i}/{len(todo)}', flush=True)
    print('done', flush=True)


if __name__ == '__main__':
    main(*sys.argv[1:6])
