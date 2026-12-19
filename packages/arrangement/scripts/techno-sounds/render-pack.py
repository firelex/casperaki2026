"""Renders a sample pack into the sample library from a plan (docs/74): the legacy library treatment for every kind of
sound, the same for every pack. A pack's own plan script (plan-<pack>.py) decides what each file is; this script only
renders. Writes files in the library's layout under <out dir> and <out dir>/<plan name>.manifest.json for
scripts/add-library-sounds.mjs.

Plan: {"name", "library", "style", "sounds": [...]}, each sound one of
  {"type": "drumLoop", "src", "stem", "bpm", "kind"}
      cut to whole bars, Rubber Band --tempo --fine --formant to every bpm of DRUM_BPMS, -24 LUFS;
      percussionLoops/percussionLoopsElectronic_120-160bpm/…_<bpm>bpm[_modified].mp3
  {"type": "tonalLoop", "src", "stem", "bpm", "kind", "root", "mode", "keySource"}
      every key (shift -6..+5) × every bpm of TONAL_BPMS (or tempos only when root is null), -24 LUFS;
      tonalLoops/tonalLoops<kind>/…_<bpm>bpm[_modified][ - <key>].mp3
  {"type": "hit", "src", "preset", "family", "lowLevel", "info"}               drums: peak -1 dBFS
  {"type": "fx", "src", "preset", "lowLevel", "info"}                          -24 LUFS + fxMetadata (duration, climax)
  {"type": "pitched", "src", "preset", "family", "lowLevel", "root", "info"}   one sample across the note grid
  {"type": "multi", "srcs": {"<midi>": path}, "preset", "family", "lowLevel", "info"}
      a multisample across the note grid: each grid note from the nearest recorded note

usage: python render-pack.py <plan.json> <out dir> <rubberband-r3.exe> <ffmpeg> [workers]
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

SR = 44100
DRUM_BPMS = range(120, 151)
TONAL_BPMS = range(125, 146)
LUFS = -24.0
DRUM_PEAK_DB = -1.0
KEYS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
DRUM_DISK_LOW = 'percussionLoopsElectronic_120-160bpm'
DRUM_CATALOG_LOW = 'percussionLoopsElectronic_120-150bpm'
GRIDS = Path(__file__).resolve().parents[4] / 'packages/engine-adapter/data/vst-slice-timings'
NOTE = {'c': 0, 'c#': 1, 'd': 2, 'd#': 3, 'e': 4, 'f': 5, 'f#': 6, 'g': 7, 'g#': 8, 'a': 9, 'a#': 10, 'b': 11}
# The grids name notes one octave above MIDI's: 'c2' sounds as MIDI 24 on the bass grid, 36 on the pad/synth grid.
GRID = {'basses': ('bassNotes.json', 24), 'synths': ('padAndSynthNotes.json', 36)}


# ---- audio helpers ---------------------------------------------------------------------------------------------

def winpath(p):
    return subprocess.run(['wslpath', '-w', str(p)], capture_output=True, text=True, check=True).stdout.strip()


def read(path):
    a, sr = sf.read(path, always_2d=True)
    if a.shape[1] == 1:
        a = np.repeat(a, 2, axis=1)
    if a.shape[1] != 2:
        raise RuntimeError(f'{path}: {a.shape[1]} channels')
    if sr != SR:
        # a few pack files are 44101 Hz or 48 kHz: resample to the library's rate
        import librosa
        a = np.stack([librosa.resample(a[:, c], orig_sr=sr, target_sr=SR) for c in range(2)], axis=1)
    return a


def loudness(ffmpeg, audio):
    with tempfile.TemporaryDirectory() as d:
        p = Path(d) / 'x.wav'
        sf.write(p, audio, SR, subtype='FLOAT')
        out = subprocess.run([ffmpeg, '-hide_banner', '-nostats', '-i', str(p), '-af', 'ebur128', '-f', 'null', '-'],
                             capture_output=True, text=True).stderr
    m = re.findall(r'I:\s+(-?[\d.]+) LUFS', out)
    if not m or float(m[-1]) < -69:
        raise RuntimeError('no loudness reading')
    return float(m[-1])


def to_lufs(audio, ffmpeg):
    a = audio * 10 ** ((LUFS - loudness(ffmpeg, audio)) / 20)
    peak = np.abs(a).max()
    return a * (0.98 / peak) if peak > 0.98 else a


def rubberband(audio, rb, tempo=None, pitch=0, formant=True):
    if tempo is None and pitch == 0:
        return audio
    with tempfile.TemporaryDirectory() as d:
        a, b = Path(d) / 'a.wav', Path(d) / 'b.wav'
        sf.write(a, audio, SR, subtype='FLOAT')
        args = [rb, '-q', '--fine'] + (['--formant'] if formant else [])
        if tempo is not None:
            args += ['--tempo', f'{tempo[0]}:{tempo[1]}']
        if pitch != 0:
            args += ['--pitch', str(pitch)]
        subprocess.run(args + [winpath(a), winpath(b)], check=True, capture_output=True)
        out, _ = sf.read(b, always_2d=True)
        return out


def write_mp3(dest, audio, ffmpeg):
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as d:
        t = Path(d) / 'x.wav'
        sf.write(t, audio.astype(np.float32), SR, subtype='FLOAT')
        subprocess.run([ffmpeg, '-hide_banner', '-loglevel', 'error', '-y', '-i', str(t), '-b:a', '256k', str(dest)], check=True)


def mp3_duration(path):
    return float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(path)],
                                capture_output=True, text=True, check=True).stdout.strip())


def bars_cut(audio, bpm, src):
    bar = 4 * 60 / bpm * SR
    bars = max(1, round(len(audio) / bar))
    n = int(round(bars * bar))
    if abs(len(audio) - n) > 0.05 * bar:
        raise RuntimeError(f'{src}: {len(audio) / SR:.3f} s is not whole bars at {bpm} bpm')
    return (audio[:n] if len(audio) >= n else np.concatenate([audio, np.zeros((n - len(audio), 2))])), bars


def fit(audio, n):
    return audio[:n] if len(audio) >= n else np.concatenate([audio, np.zeros((n - len(audio), 2))])


def onset_trim(a):
    env = np.abs(a).max(axis=1)
    return a[max(0, int(np.argmax(env > env.max() * 0.01)) - 16):]


def tail_trim(a):
    env = np.abs(a).max(axis=1)
    a = a[: np.nonzero(env > env.max() * 1e-3)[0][-1] + 1].copy()
    k = min(len(a), int(0.01 * SR))
    a[-k:] *= np.linspace(1, 0, k)[:, None]
    return a


def secs(s):
    p = [float(v) for v in s.split('.')]
    return p[0] * 60 + p[1] + (p[2] / 100 if len(p) == 3 else 0)


def grid_slots(family):
    grid_file, c2 = GRID[family]
    for slot in json.loads((GRIDS / grid_file).read_text()):
        n = slot['note']
        yield c2 + NOTE[n[:-1]] + 12 * (int(n[-1]) - 2), int(secs(slot['start']) * SR), int(secs(slot['end']) * SR)


def on_grid(family, note_audio, ffmpeg):
    """`note_audio(midi)` gives the sound of one grid note; the notes laid into their slots, levelled to -24 LUFS."""
    slots = list(grid_slots(family))
    out = np.zeros((slots[-1][2] + SR, 2))
    for midi, s0, s1 in slots:
        note = note_audio(midi)[: s1 - s0].copy()
        k = min(len(note), int(0.01 * SR))
        note[len(note) - k:] *= np.linspace(1, 0, k)[:, None]
        out[s0:s0 + len(note)] += note
    return to_lufs(out, ffmpeg)


# ---- jobs ------------------------------------------------------------------------------------------------------

def loop_job(job):
    """One stretched (and shifted) loop copy: (cut wav, bars, from bpm, to bpm, semitones, dest, rb, ffmpeg)."""
    cut, bars, bpm, to, shift, dest, rb, ffmpeg = job
    a, _ = sf.read(cut, always_2d=True)
    a = rubberband(a, rb, tempo=(bpm, to) if to != bpm else None, pitch=shift)
    write_mp3(Path(dest), to_lufs(fit(a, int(round(bars * 4 * 60 / to * SR))), ffmpeg), ffmpeg)
    return dest


def plan_loops(plan, out_dir, tmp, rb, ffmpeg):
    entries, jobs = [], []
    lib, style = plan['library'], plan['style']
    for s in plan['sounds']:
        if s['type'] not in ('drumLoop', 'tonalLoop'):
            continue
        audio, bars = bars_cut(read(s['src']), s['bpm'], s['src'])
        cut = tmp / f"{s['type']}-{s['stem']}.wav"
        sf.write(cut, audio, SR, subtype='FLOAT')
        if s['type'] == 'drumLoop':
            folder, cat_low, targets, bpms = f'percussionLoops/{DRUM_DISK_LOW}', DRUM_CATALOG_LOW, [None], DRUM_BPMS
            family, disk_low = 'percussionLoops', DRUM_DISK_LOW
            info = f"{s['kind']}; {bars} bars; from {Path(s['src']).name}"
        else:
            low = f"tonalLoops{s['kind']}"
            folder, cat_low, family, disk_low, bpms = f'tonalLoops/{low}', low, 'tonalLoops', low, TONAL_BPMS
            targets = KEYS if s['root'] is not None else [None]
        for to in bpms:
            for key in targets:
                shift = 0
                if key is not None:
                    shift = (KEYS.index(key) - KEYS.index(s['root'])) % 12
                    shift = shift - 12 if shift > 5 else shift
                preset = f"{s['stem']}_{to}bpm" + ('' if (to == s['bpm'] and shift == 0) else '_modified')
                name = f'{family} - {disk_low} - {style} - {lib} - {preset}' + (f' - {key}' if key else '') + '.mp3'
                if s['type'] == 'tonalLoop':
                    info = (f"{s['mode']}; {bars} bars; " + (f"recorded in {s['root']} ({s['keySource']}), shifted {shift:+d}; " if key else '')
                            + f"from {Path(s['src']).name}")
                entries.append({'family': family, 'lowLevel': cat_low, 'mainStyle': style, 'library': lib, 'preset': preset,
                                'bpm': to, 'key': key, 'info': info, 'normalisation': '-24LUFS', 'diskPath': f'{folder}/{name}',
                                # loops cut to whole bars of four beats (add-library-sounds refuses a loop without it)
                                'timeSignature': '4/4'})
                dest = out_dir / folder / name
                if not dest.exists():
                    jobs.append((str(cut), bars, s['bpm'], to, shift, str(dest), rb, ffmpeg))
    return entries, jobs


def render_one_shots(plan, out_dir, rb, ffmpeg):
    entries, lib, style = [], plan['library'], plan['style']
    for s in plan['sounds']:
        t = s['type']
        if t in ('drumLoop', 'tonalLoop'):
            continue
        family = 'fx' if t == 'fx' else s['family']
        name = f"{family} - {s['lowLevel']} - {style} - {lib} - {s['preset']}.mp3"
        rel = f"{family}/{s['lowLevel']}/{name}"
        dest = out_dir / rel
        entry = {'family': family, 'lowLevel': s['lowLevel'], 'mainStyle': style, 'library': lib, 'preset': s['preset'],
                 'bpm': None, 'key': None, 'info': s['info'], 'diskPath': rel}
        if t == 'hit':
            a = tail_trim(onset_trim(read(s['src'])))
            a = a * (10 ** (DRUM_PEAK_DB / 20) / np.abs(a).max())
            entry['normalisation'] = 'peak -1dBFS'
        elif t == 'fx':
            a = to_lufs(tail_trim(onset_trim(read(s['src']))), ffmpeg)
            entry['normalisation'] = '-24LUFS'
        elif t == 'pitched':
            src = onset_trim(read(s['src']))
            a = on_grid(family, lambda midi: rubberband(src, rb, pitch=midi - s['root'], formant=False), ffmpeg)
            entry['normalisation'] = '-24LUFS'
        elif t == 'multi':
            notes = {int(m): onset_trim(read(p)) for m, p in s['srcs'].items()}

            def nearest(midi):
                m = min(notes, key=lambda k: (abs(k - midi), k))
                return rubberband(notes[m], rb, pitch=midi - m, formant=False)
            a = on_grid(family, nearest, ffmpeg)
            entry['normalisation'] = '-24LUFS'
        else:
            raise RuntimeError(f'unknown sound type {t}')
        if not dest.exists():
            write_mp3(dest, a, ffmpeg)
        if t == 'fx':
            hop = int(0.01 * SR)
            rms = [np.sqrt(np.mean(a[i:i + 5 * hop] ** 2)) for i in range(0, max(1, len(a) - 5 * hop), hop)]
            entry['fxMetadata'] = {'file': name, 'duration': round(mp3_duration(dest), 6), 'climax': round(float(np.argmax(rms) * hop / SR), 3)}
        entries.append(entry)
        print(f"{t}: {s['preset']} -> {s['lowLevel']}", flush=True)
    return entries


def main(plan_path, out_dir, rb, ffmpeg, workers='16'):
    plan = json.loads(Path(plan_path).read_text())
    if plan.get('renderLater'):
        # owner 2026-12-02: the trance packs are catalogued now, rendered once their genre is designed
        raise SystemExit(f"plan {plan['name']} is marked renderLater: remove the mark once its genre's tempos and rules are set")
    out_dir = Path(out_dir)
    tmp = out_dir / f"tmp-{plan['name']}"
    tmp.mkdir(parents=True, exist_ok=True)
    entries = render_one_shots(plan, out_dir, rb, ffmpeg)
    loop_entries, jobs = plan_loops(plan, out_dir, tmp, rb, ffmpeg)
    entries += loop_entries
    (out_dir / f"{plan['name']}.manifest.json").write_text(json.dumps(entries, indent=1))
    print(f'{len(entries)} sounds in the manifest, {len(jobs)} loop copies to render', flush=True)
    with ProcessPoolExecutor(int(workers)) as pool:
        for i, _ in enumerate(pool.map(loop_job, jobs, chunksize=4)):
            if i % 500 == 0:
                print(f'{i}/{len(jobs)}', flush=True)
    print('done', flush=True)


if __name__ == '__main__':
    main(*sys.argv[1:6])
