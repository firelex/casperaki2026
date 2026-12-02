"""Finishes the synthesized techno sounds with the engine's own effects (owner 2026-12-02: "Can we use some FX we have
in our engine?"): each sound runs through a chain of the mix's plugins (casperaki_fx, apps/web/wasm/engine/tools),
then is levelled as the library's sounds are (drums -19 LUFS, basses and synths -24 LUFS) and written as MP3 in the
library's layout. Tonal sounds are processed note slot by note slot, so no reverb or delay tail bleeds into the next
note's slice.

usage: python finish.py <raw dir (synth.py's output)> <out dir> <casperaki_fx binary> <ffmpeg>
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

# Chains: "Plugin:p0,p1,...|..." with each plugin's parameters 0..1 in its own order (AwPlugins.h).
CHAINS = {
    '909 Punch': 'Thunder:0.35,1|Logical4:0.42,0.35,0.25,0.56,1|ADClip7:0.2,0.5,0.5,0',
    'Rumble': 'Thunder:0.4,1|EQ:0.5,0.5,0.6,0.55,0.4,0.4,0.02,0.5|ADClip7:0.25,0.5,0.5,0',
    'Hard': 'NC17:0.3,1|Logical4:0.4,0.4,0.2,0.55,1|ADClip7:0.3,0.4,0.6,0',
    'Tight': 'EQ:0.6,0.5,0.5,1,0.4,0.4,0.3,0.5|Air2:0.5,0.55,0.6,0,1',
    'Open': 'EQ:0.6,0.5,0.5,1,0.4,0.4,0.3,0.5|Air2:0.5,0.55,0.6,0,1|kPlateA:1,0.6,0.9,0,0.1',
    'Warehouse': 'Logical4:0.45,0.4,0.3,0.55,1|kPlateA:1,0.55,0.85,0.05,0.25|ADClip7:0.1,0.5,0.5,0',
    'Rim': 'kPlateA:1,0.6,0.9,0,0.08',
    'Ride': 'EQ:0.55,0.5,0.5,1,0.4,0.4,0.25,0.5|Air2:0.5,0.6,0.55,0,1',
    'Acid': 'Huge:0.35,0.3|NC17:0.25,1|Logical4:0.45,0.35,0.3,0.55,1|EQ:0.5,0.5,0.5,1,0.4,0.4,0.04,0.5',
    'Rumble Sub': 'Thunder:0.3,1|EQ:0.5,0.5,0.55,0.3,0.4,0.4,0,0.5',
    'Dub Stab': 'TapeDelay:1,0.35,0.55,0.45,1,0.1|kPlateD:1,0.6,0.8,0.1,0.3',
    'Dark Pad': 'StereoChorus:0.3,0.4|kPlateD:1,0.55,0.8,0.05,0.35',
}
LUFS = {'drums': -19.0, 'tonal': -24.0}
# Hits shorter than this are levelled by their peak instead (the library's short hats peak about -3 dBFS).
SHORT_SEC = 0.3
SHORT_PEAK_DB = -3.0
TONAL_GRID = {'basses': 'bassNotes.json', 'synths': 'padAndSynthNotes.json'}


def secs(s):
    p = [float(v) for v in s.split('.')]
    return p[0] * 60 + p[1] + (p[2] / 100 if len(p) == 3 else 0)


def fx(audio, chain, binary):
    with tempfile.TemporaryDirectory() as d:
        src, dst = Path(d) / 'in.f32', Path(d) / 'out.f32'
        audio.astype(np.float32).tofile(src)
        subprocess.run([binary, str(src), str(dst), str(SR), chain], check=True)
        return np.fromfile(dst, dtype=np.float32).reshape(-1, 2)


def loudness(ffmpeg, audio):
    with tempfile.TemporaryDirectory() as d:
        p = Path(d) / 'x.wav'
        sf.write(p, audio, SR, subtype='FLOAT')
        out = subprocess.run([ffmpeg, '-hide_banner', '-nostats', '-i', str(p), '-af', 'ebur128', '-f', 'null', '-'], capture_output=True, text=True).stderr
    m = re.findall(r'I:\s+(-?[\d.]+) LUFS', out)
    if not m:
        raise RuntimeError('ffmpeg printed no loudness')
    return float(m[-1])


def main(raw_dir, out_dir, binary, ffmpeg):
    for wav in sorted(Path(raw_dir).rglob('*.wav')):
        family = wav.parent.parent.name
        preset = wav.stem.split(' - ')[-1]
        chain = CHAINS.get(preset)
        if chain is None:
            raise RuntimeError(f'no effect chain for {preset}')
        audio, sr = sf.read(wav, always_2d=True)
        assert sr == SR and audio.shape[1] == 2
        if family in TONAL_GRID:
            out = np.zeros_like(audio)
            for slot in json.loads((GRIDS / TONAL_GRID[family]).read_text()):
                a, b = int(secs(slot['start']) * SR), int(secs(slot['end']) * SR)
                done = fx(audio[a:b], chain, binary)[: b - a]
                fade = np.minimum(1, (len(done) - np.arange(len(done))) / (0.01 * SR))[:, None]
                out[a:b] = done * fade
            target = LUFS['tonal']
        else:
            pad = np.zeros((int(1.0 * SR), 2))
            done = fx(np.concatenate([audio, pad]), chain, binary)
            # keep the effect's tail until it falls below -60 dBFS
            env = np.abs(done).max(axis=1)
            last = np.nonzero(env > 1e-3)[0]
            out = done[: (last[-1] + 1) if len(last) else len(audio)]
            target = LUFS['drums']
        if len(out) < SHORT_SEC * SR:
            # too short for a loudness reading (EBU R128 gates at 400 ms): peak-levelled as the library's short hits
            out = out * (10 ** (SHORT_PEAK_DB / 20) / np.abs(out).max())
        else:
            out = out * 10 ** ((target - loudness(ffmpeg, out)) / 20)
        peak = np.abs(out).max()
        if peak > 0.98:
            out *= 0.98 / peak
        dest = Path(out_dir) / wav.relative_to(raw_dir).with_suffix('.mp3')
        dest.parent.mkdir(parents=True, exist_ok=True)
        tmp = dest.with_suffix('.tmp.wav')
        sf.write(tmp, out.astype(np.float32), SR, subtype='PCM_24')
        subprocess.run([ffmpeg, '-hide_banner', '-loglevel', 'error', '-y', '-i', str(tmp), '-b:a', '320k', str(dest)], check=True)
        tmp.unlink()
        print(f'{dest.relative_to(out_dir)}: {len(out) / SR:.2f} s, peak {20 * np.log10(np.abs(out).max()):.1f} dBFS')


if __name__ == '__main__':
    main(*sys.argv[1:5])
