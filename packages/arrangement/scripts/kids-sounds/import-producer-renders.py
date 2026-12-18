"""Imports the producer's children's and Christmas sounds (delivered 2026-12-16 as Samples.zip) into the library.

usage: python import-producer-renders.py <unzipped Samples dir> <out dir>

The 15 instrument renders are chromatic recordings on the library's standard grid (17 notes, c2 to c6 in minor thirds,
one every 4.8 s: the padAndSynthNotes / pianoNotes timing table), already at -24 LUFS like the library (the producer
normalised them; measured -23.85 to -24.18 LUFS), so they are only encoded (MP3 256 kbps, as the library). The 5 hits
(woodblock, sleigh bells) keep their levels (peaks -7 to -12 dBFS, inside the -2 to -10 dBFS of the folder they join);
their silent tails are cut, and the four sleigh bells (one instrument, picked from by chance) are set to the same
loudness, BELLS_LUFS (they measured -19.3 to -25.1 LUFS; -21.5 is as loud as the quietest can go without clipping). The woodblock is too short to measure in LUFS.

Measured 2026-12-16 (pYIN per slot, and the spectrum's peaks for the bells, whose pitch pYIN misreads):
- octave: how many octaves the recording sounds above its slots' notes; the catalogue row's octave adjustment is minus
  that (the engine moves the notes by it, so a written c5 sounds c5).
- range: the slots that sound (peak within 40 dB of the loudest and the right pitch); the others are silent or a
  wrong-pitched stretch.
- tuneCents: the correction for a recording more than 10 cents out of tune (the players raise every slice by it).

Writes into <out dir>: the MP3s under their library paths, kids.manifest.json (for add-library-sounds.mjs),
kids.multisample.json (entries for the library's multisampleMetadata.json) and kids.octaves.json (octave adjustments
by preset, for packages/engine-adapter/data/octave-adjustment-per-row.json once the rows have ids).
"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
import soundfile as sf

STYLE = 'kids'
MEASURED = 'Measured 2026-12-16'

# file stem -> family, lowLevel, library, preset, octave (sounds above the slots), lowest/highest sounding slot or None, tuneCents or None, info
RENDERS = {
    'Celesta - Kontakt Factory - Celesta': ('keys', 'keysMallets', 'kontakt - factory', 'Celesta', 2, ('c2', 'c5'), -26, 'celesta'),
    'Glockenspiel - Kontakt MalletFlux - Glockenspiel HardLong': ('keys', 'keysMallets', 'kontakt - malletFlux', 'Glockenspiel HardLong', 3, ('f#2', 'd#5'), -15, 'glockenspiel'),
    'Xylophone - Kontakt MalletFlux - Xylophone HardLong': ('keys', 'keysMallets', 'kontakt - malletFlux', 'Xylophone HardLong', 2, ('c2', 'd#5'), -23, 'xylophone'),
    'Vibraphone - Kontakt MalletFlux - Vibraphone HardLong': ('keys', 'keysMallets', 'kontakt - malletFlux', 'Vibraphone HardLong', 1, ('f#2', 'd#5'), None, 'vibraphone'),
    'Music Box - Kontakt Factory - Music Box': ('keys', 'keysToy', 'kontakt - factory', 'Music Box', 1, None, None, 'music box'),
    'Toy Piano - Kontakt HybridKeys - Antique Toy': ('keys', 'keysToy', 'kontakt - hybridKeys', 'Antique Toy', 3, None, -20, 'toy piano'),
    'Harp - Kontakt Factory - Harp': ('orchestral', 'orchestralHarp', 'kontakt - factory', 'Harp', 0, None, None, 'harp'),
    'Flute solo - Kontakt Factory - Flute': ('orchestral', 'orchestralWoodwindsSolo', 'kontakt - factory', 'Flute', 1, ('c3', 'c6'), None, 'solo flute'),
    'Oboe solo - Kontakt Factory - French Oboe': ('orchestral', 'orchestralWoodwindsSolo', 'kontakt - factory', 'French Oboe', 1, ('a2', 'a5'), None, 'solo oboe'),
    'Clarinet solo - Kontakt BroadwayBigBand - Clarinet Legato Mic1': ('orchestral', 'orchestralWoodwindsSolo', 'kontakt - broadwayBigBand', 'Clarinet Legato Mic1', 1, ('d#2', 'f#5'), None, 'solo clarinet'),
    'Recorder - Kontakt EthnoWorld6 - RecorderKey': ('orchestral', 'orchestralWoodwindsSolo', 'kontakt - ethnoWorld6', 'RecorderKey', 1, ('d#3', 'f#5'), None, 'recorder'),
    'Harmonica - Kontakt Swing - Harmonica': ('orchestral', 'orchestralWoodwindsSolo', 'kontakt - swing', 'Harmonica', 0, ('c4', 'c6'), None, 'harmonica'),
    'Muted trumpet - Kontakt SessionHornsPro - Mute Trumpet': ('popBrass', 'popBrassSoloLegato', 'kontakt - sessionHornsPro', 'Mute Trumpet', 0, ('f#3', 'c6'), None, 'muted trumpet'),
    'Full legato strings - Kontakt BerlinStrings - Whole Ensemble': ('popStrings', 'popHighStringsLegato', 'kontakt - berlinStrings', 'Whole Ensemble', 0, None, None, 'full string ensemble, legato, c2 to c6'),
    'Fiddle - Kontakt TaylorDavis - Legato': ('orchestral', 'orchestralViolinSolo', 'kontakt - taylorDavis', 'Fiddle Legato', 1, ('a2', 'c6'), None, 'fiddle (solo violin), legato'),
}

HITS = {
    'Woodblock': 'Woodblock',
    'Sleigh bells/Sleigh Bell1': 'Sleigh Bell 1',
    'Sleigh bells/Sleigh Bell2': 'Sleigh Bell 2',
    'Sleigh bells/Sleigh Bell3': 'Sleigh Bell 3',
    'Sleigh bells/Sleigh Bell4': 'Sleigh Bell 4',
}

RENDER_SECONDS = 82.6
BELLS_LUFS = -21.5


def encode(audio, sr, dest):
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as d:
        t = Path(d) / 'x.wav'
        sf.write(t, audio.astype(np.float32), sr, subtype='FLOAT')
        subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-i', str(t), '-b:a', '256k', str(dest)], check=True)


def lufs(audio, sr):
    with tempfile.TemporaryDirectory() as d:
        t = Path(d) / 'x.wav'
        sf.write(t, audio.astype(np.float32), sr, subtype='FLOAT')
        err = subprocess.run(['ffmpeg', '-hide_banner', '-nostdin', '-nostats', '-i', str(t), '-af', 'loudnorm=print_format=json',
                              '-f', 'null', '-'], capture_output=True, text=True, check=True).stderr
    return float(json.loads(err[err.rindex('{'):])['input_i'])


def tail_trim(a, sr):
    env = np.abs(a).max(axis=1)
    last = int(np.nonzero(env > env.max() * 1e-3)[0][-1])
    a = a[: last + 1].copy()
    n = min(len(a), int(0.01 * sr))
    a[-n:] *= np.linspace(1, 0, n)[:, None]
    return a


def main(src_dir, out_dir):
    src, out = Path(src_dir), Path(out_dir)
    manifest, sheet, octaves = [], {}, []
    for stem, (family, low, library, preset, octave, rng, tune, info) in RENDERS.items():
        a, sr = sf.read(src / f'{stem}.wav', always_2d=True)
        if sr != 44100 or a.shape[1] != 2 or abs(len(a) / sr - RENDER_SECONDS) > 0.05:
            raise SystemExit(f'{stem}: expected a 44.1 kHz stereo render of {RENDER_SECONDS} s, got {sr} Hz, {a.shape[1]} ch, {len(a) / sr:.2f} s')
        rel = f'{family}/{low}/{family} - {low} - {STYLE} - {library} - {preset}.mp3'
        encode(a, sr, out / rel)
        manifest.append({'family': family, 'lowLevel': low, 'mainStyle': STYLE, 'library': library, 'preset': preset,
                         'bpm': None, 'key': None, 'info': f"{info}; the producer's render, 2026-12-16",
                         'normalisation': '-24 LUFS', 'diskPath': rel})
        row = {}
        if rng is not None:
            row.update(lowestNote=rng[0], highestNote=rng[1],
                       rangeNote=f'{MEASURED}: the recording sounds from {rng[0]} to {rng[1]} (its slots); the others are silent or a wrong-pitched stretch.')
        if tune is not None:
            row.update(tuneCents=tune, tuneNote=f'{MEASURED}: {-tune:+d} cents off (spectrum peaks of its slots), so the players move it by {tune:+d}.')
        if row:
            sheet[rel] = row
        octaves.append({'family': family, 'lowLevel': low, 'library': library, 'preset': preset, 'mainStyle': STYLE,
                        'diskPath': rel, 'soundsOctavesAboveSlots': octave, 'adjustment': -octave})
        print(f'{stem} -> {rel}', flush=True)
    for stem, preset in HITS.items():
        a, sr = sf.read(src / f'{stem}.wav', always_2d=True)
        a = tail_trim(a, sr)
        level = 'as delivered'
        if preset.startswith('Sleigh Bell'):
            a = a * 10 ** ((BELLS_LUFS - lufs(a, sr)) / 20)
            if np.abs(a).max() > 0.98:
                raise SystemExit(f'{stem}: clips at {BELLS_LUFS} LUFS')
            level = f'{BELLS_LUFS:g} LUFS'
        rel = f'percussionMisc/percussionMiscAcousticHigh/percussionMisc - percussionMiscAcousticHigh - {STYLE} - {preset}.mp3'
        encode(a, sr, out / rel)
        manifest.append({'family': 'percussionMisc', 'lowLevel': 'percussionMiscAcousticHigh', 'mainStyle': STYLE,
                         'library': None, 'preset': preset, 'bpm': None, 'key': None,
                         'info': f"{preset.lower()}; the producer's hit, 2026-12-16, silent tail cut",
                         'normalisation': level, 'diskPath': rel})
        print(f'{stem} -> {rel} ({len(a) / sr:.2f} s)', flush=True)
    (out / 'kids.manifest.json').write_text(json.dumps(manifest, indent=1) + '\n')
    (out / 'kids.multisample.json').write_text(json.dumps(sheet, indent=1) + '\n')
    (out / 'kids.octaves.json').write_text(json.dumps(octaves, indent=1) + '\n')


if __name__ == '__main__':
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    main(sys.argv[1], sys.argv[2])
