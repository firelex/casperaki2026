"""Brings the Riemann techno pack's one-shots into the sample library, levelled and named as the library's own:
  - drums (kick, clap, snare, hats, ride/cymbal, percussion, short noise hits): leading silence cut, peak-levelled
    to -1 dBFS (the library's drum one-shots peak about -1 dBFS; they are too short for a loudness reading);
    hats are closed or open by their length, percussion high or low by brightness;
  - fx one-shots (riser, reverse, impacts): levelled to -24 LUFS as the library's fx, with their duration and
    climax (loudest moment) for fxMetadata.json;
  - tonal one-shots (basses, synths, chord stabs) are played across the library's note grid (bassNotes.json /
    padAndSynthNotes.json, the slices the engine's sampler reads) by Rubber Band pitch shifts from the recorded
    note, then levelled to -24 LUFS. A chord stab sounds its whole chord on every note (one note = one chord).

Writes <out dir>/oneshots.manifest.json (catalog fields + diskPath + for fx the fxMetadata entry).

usage: python import-oneshots.py <pack dir> <out dir> <rubberband-r3.exe> <ffmpeg>
"""
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
import soundfile as sf

SR = 44100
GRIDS = Path(__file__).resolve().parents[4] / 'packages/engine-adapter/data/vst-slice-timings'
DRUM_PEAK_DB = -1.0
LUFS = -24.0
NOTE = {'c': 0, 'c#': 1, 'd': 2, 'd#': 3, 'e': 4, 'f': 5, 'f#': 6, 'g': 7, 'g#': 8, 'a': 9, 'a#': 10, 'b': 11}
# The grids name notes one octave above MIDI's: 'c2' sounds as MIDI 24 on the bass grid, 36 on the pad/synth grid.
GRID = {'basses': ('bassNotes.json', 24), 'synths': ('padAndSynthNotes.json', 36)}

# Tonal one-shots: (family, lowLevel, recorded root MIDI note, info). Roots from the pack's key labels, octave from
# pitch tracking; chord quality from the pack label checked against a chroma estimate (FMSS_Chord_11 is labelled Eb
# but sounds C minor: Eb major's relative minor, rooted on C). Chord roots sit near the middle of the grid, so a stab
# is never shifted by much more than two octaves.
TONAL = {
    'RK_FMSS_Bass_01_Amin.wav': ('basses', 'bassesSynthPluck', 34, 'pluck bass (labelled A, sounds A#)'),
    'RK_FMSS_Bass_06_F.wav': ('basses', 'bassesSynthPluck', 29, 'pluck bass'),
    'RK_FMSS_Bass_09_E.wav': ('basses', 'bassesSynthPluck', 28, 'pluck bass'),
    'RK_FMSS_Bass_10_F.wav': ('basses', 'bassesSynthPluck', 29, 'pluck bass, gritty'),
    'RK_FMSS_Bass_14_Amin.wav': ('basses', 'bassesSynthPluck', 33, 'pluck bass'),
    'RK_FMSS_Synth_02_Eb.wav': ('synths', 'synthsPlucked', 51, 'synth stab'),
    'RK_FMSS_Synth_07_Dbmin.wav': ('synths', 'synthsPlucked', 49, 'synth stab'),
    # a 100 ms attack: a pad, too slow for a pluck (measured 2026-12-02)
    'RK_FMSS_Synth_10_Bb.wav': ('synths', 'synthsSoftPad', 58, 'pad (attack 100 ms, too slow for a pluck)'),
    'RK_BT10_Chord_05__Ebm.wav': ('synths', 'synthsPlucked', 63, 'chord stab, minor'),
    'RK_BT9_Chord_10_Bm.wav': ('synths', 'synthsPlucked', 47, 'chord stab, minor'),
    'RK_FMSS_Chord_05_E.wav': ('synths', 'synthsPlucked', 52, 'chord stab, major'),
    'RK_FMSS_Chord_09_Cmin.wav': ('synths', 'synthsPlucked', 48, 'chord stab, minor'),
    'RK_FMSS_Chord_11_Eb.wav': ('synths', 'synthsPlucked', 48, 'chord stab, minor'),
}
# Not imported: RK_BT10_Noise_04 (18.9 s noise texture with two swells, no single climax) and RK_BT10_Noise_13
# (3.4 s of steady noise): neither is a riser nor a reverse, and the transition lanes need one climax.
# RK_BT9_Chord_03_Bbm is a chord stab with a 513 ms attack: too slow for a stab, and a whole chord cannot be a pad.
SKIP = {'RK_BT10_Noise_04_.wav', 'RK_BT10_Noise_13_.wav', 'RK_BT9_Chord_03_Bbm.wav'}
FX = {
    'RK_HS1_Sound_FX_01.wav': ('fxHighImpact', 'bright impact'),
    'RK_HS1_Sound_FX_02.wav': ('fxLowImpact', 'sub boom'),
}
OPEN_HAT_SEC = 0.3     # hats ringing longer than this are open hats
HIGH_PERC_HZ = 1000    # percussion brighter than this (spectral centroid) is "high"


def secs(s):
    p = [float(v) for v in s.split('.')]
    return p[0] * 60 + p[1] + (p[2] / 100 if len(p) == 3 else 0)


def preset_of(name):
    s = re.sub(r'\.wav$', '', name)
    s = re.sub(r'^RK_', '', s)
    return re.sub(r'_+', '_', s).strip('_')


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


def winpath(p):
    return subprocess.run(['wslpath', '-w', str(p)], capture_output=True, text=True, check=True).stdout.strip()


def shift(audio, semis, rubberband):
    if semis == 0:
        return audio
    with tempfile.TemporaryDirectory() as d:
        a, b = Path(d) / 'a.wav', Path(d) / 'b.wav'
        sf.write(a, audio, SR, subtype='FLOAT')
        subprocess.run([rubberband, '-q', '--fine', '--pitch', str(semis), winpath(a), winpath(b)], check=True, capture_output=True)
        out, _ = sf.read(b, always_2d=True)
        return out


def onset_trim(a):
    env = np.abs(a).max(axis=1)
    i0 = int(np.argmax(env > env.max() * 0.01))
    return a[max(0, i0 - 16):]


def tail_trim(a):
    env = np.abs(a).max(axis=1)
    last = np.nonzero(env > env.max() * 1e-3)[0][-1]
    a = a[: last + 1].copy()
    n = min(len(a), int(0.01 * SR))
    a[-n:] *= np.linspace(1, 0, n)[:, None]
    return a


def stereo(a):
    return np.repeat(a, 2, axis=1) if a.shape[1] == 1 else a


def write(out_dir, rel, audio, ffmpeg):
    dest = Path(out_dir) / rel
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as d:
        t = Path(d) / 'x.wav'
        sf.write(t, audio.astype(np.float32), SR, subtype='FLOAT')
        subprocess.run([ffmpeg, '-hide_banner', '-loglevel', 'error', '-y', '-i', str(t), '-b:a', '256k', str(dest)], check=True)
    out = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(dest)],
                         capture_output=True, text=True, check=True).stdout.strip()
    return float(out)


def drum_place(folder, a):
    env = np.abs(a).max(axis=1)
    dur = (np.nonzero(env > env.max() * 1e-3)[0][-1]) / SR
    if folder == 'Kick':
        return 'kickDrums', 'kickDrumsElectronic', 'kick'
    if folder == 'Clap':
        return 'clapsSnaps', 'clapsSnapsClapsElectronic', 'clap'
    if folder == 'Snare':
        return 'snareDrums', 'snareDrumsElectronic', 'snare'
    if folder == 'HiHat':
        return ('hiHatsOpen', 'hiHatsOpenElectronic', 'open hat') if dur > OPEN_HAT_SEC else ('hiHatsClosed', 'hiHatsClosedElectronic', 'closed hat')
    if folder == 'Ride':
        return 'cymbals', 'cymbalsRideRim', 'ride'
    if folder in ('Percussion', 'Noise'):
        m = a.mean(axis=1)[: int(SR * min(dur, 1.0)) + 1]
        spec = np.abs(np.fft.rfft(m * np.hanning(len(m))))
        fr = np.fft.rfftfreq(len(m), 1 / SR)
        cen = (spec * fr).sum() / spec.sum()
        hi = cen > HIGH_PERC_HZ
        kind = 'noise hit' if folder == 'Noise' else 'percussion'
        return 'percussionMisc', 'percussionMiscElectronicHigh' if hi else 'percussionMiscElectronicLow', f'{kind}, {"high" if hi else "low"}'
    raise RuntimeError(f'no place for {folder}')


def main(pack_dir, out_dir, rubberband, ffmpeg):
    manifest = []
    for src in sorted((Path(pack_dir) / 'OneShots (24bit WAV)').glob('*/*.wav')):
        folder = src.parent.name
        if src.name in SKIP:
            continue
        a, sr = sf.read(src, always_2d=True)
        if sr != SR:
            raise RuntimeError(f'{src.name}: {sr} Hz')
        a = stereo(onset_trim(a))
        preset = preset_of(src.name)
        entry = {'mainStyle': 'techno', 'library': 'riemann', 'preset': preset, 'bpm': None, 'key': None}
        if src.name in TONAL:
            family, low, root, info = TONAL[src.name]
            grid_file, c2 = GRID[family]
            grid = json.loads((GRIDS / grid_file).read_text())
            total = int(secs(grid[-1]['end']) * SR) + SR
            out = np.zeros((total, 2))
            for slot in grid:
                n = slot['note']
                midi = c2 + NOTE[n[:-1]] + 12 * (int(n[-1]) - 2)
                s0, s1 = int(secs(slot['start']) * SR), int(secs(slot['end']) * SR)
                note = shift(a, midi - root, rubberband)[: s1 - s0]
                k = min(len(note), int(0.01 * SR))
                note = note.copy()
                note[len(note) - k:] *= np.linspace(1, 0, k)[:, None]
                out[s0:s0 + len(note)] += note
            out = out * 10 ** ((LUFS - loudness(ffmpeg, out)) / 20)
            entry.update(family=family, lowLevel=low, info=f'{info}; recorded at MIDI {root}; from {src.name}', normalisation='-24LUFS')
        elif src.name in FX:
            low, info = FX[src.name]
            out = tail_trim(a)
            out = out * 10 ** ((LUFS - loudness(ffmpeg, out)) / 20)
            entry.update(family='fx', lowLevel=low, info=f'{info}; from {src.name}', normalisation='-24LUFS')
            # climax = the loudest 50 ms (as the library's fxMetadata.json climaxes)
            hop = int(0.01 * SR)
            rms = [np.sqrt(np.mean(out[i:i + 5 * hop] ** 2)) for i in range(0, max(1, len(out) - 5 * hop), hop)]
            climax = float(np.argmax(rms) * hop / SR)
        else:
            family, low, info = drum_place(folder, a)
            out = tail_trim(a)
            out = out * (10 ** (DRUM_PEAK_DB / 20) / np.abs(out).max())
            entry.update(family=family, lowLevel=low, info=f'{info}; from {src.name}', normalisation='peak -1dBFS')
        peak = np.abs(out).max()
        if peak > 0.98:
            out *= 0.98 / peak
        name = f"{entry['family']} - {entry['lowLevel']} - techno - riemann - {preset}.mp3"
        rel = f"{entry['family']}/{entry['lowLevel']}/{name}"
        duration = write(out_dir, rel, out, ffmpeg)
        entry['diskPath'] = rel
        if entry['family'] == 'fx':
            entry['fxMetadata'] = {'file': name, 'duration': round(duration, 6), 'climax': round(climax, 3)}
        manifest.append(entry)
        print(f"{src.name} -> {entry['lowLevel']} ({entry['info'].split(';')[0]})", flush=True)
    (Path(out_dir) / 'oneshots.manifest.json').write_text(json.dumps(manifest, indent=1))


if __name__ == '__main__':
    main(*sys.argv[1:5])
