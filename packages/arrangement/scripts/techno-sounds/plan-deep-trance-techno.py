"""The plan for Loopmasters "Deep Trance Techno" (docs/74): what each file of the pack is, for render-pack.py.

Measured, not read from names where the names do not say (the pack's drum loop names do not say what plays; some
names were cut short on the owner's Mac, e.g. "DT_Basslp_acidtriplets_#23E.wav", losing key and tempo):
  - drum loops: 'full beat' when at least 30% of the energy is below 110 Hz (a kick), else 'top' (calibrated on the
    Riemann pack's labelled loops); one source per loop (the 140 bpm folder first, then 135, then 145);
  - basslines and synth loops: the key from the name, else a chroma estimate; the mode from the name ('m'), else the
    estimate when it agrees on the root. Owner 2026-12-02: only minor loops are rendered (12 keys × 21 tempos each);
    the others are left out and listed;
  - drum hits by folder (hats open or closed by length, percussion high or low by brightness);
  - fx by the shape of their loudness: an impact (loudest in the first 10%, at least 1.5 s; high or low by brightness),
    a reverse (loudest in the last 25%, under 5 s) or an uplifter (the same, longer); everything else is left out;
  - single synth patches and the multisamples: basses when the name says bass/sub/wobble or the note is MIDI 30 or
    lower, else plucks (fading in the first fifth, quiet at the end) or pads; each multi's octave from the majority
    of its notes' fundamentals in the spectrum (pitch tracking misreads them by octaves), bass or synth by its folder. Drones are left out (free-length swells, not bar loops).

usage: python plan-deep-trance-techno.py <unpacked pack dir> <plan.json>
"""
import json
import re
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pack_analysis import (FLAT, KEYS, LOW_END_SHARE, estimate_key, fundamental_midi, low_end_share,  # noqa: E402
                           measured_midi, nearest_with_pc, preset_of, shape)

skipped = []


# ---- loops -----------------------------------------------------------------------------------------------------

def loop_name(path):
    """(loop id, bpm or None) from 'DT_Drmlp_addbeef_140.wav', 'DT_Drmlp_bishbash_140_02.wav', 'DT_Basslp_acidline_C_140.wav'
    or a cut-short 'DT_Basslp_acidtriplets_#23E.wav'."""
    s = Path(path).stem
    m = re.match(r'^(.*)_(\d{3})(_\d+)?$', s)
    if m:
        return m.group(1) + (m.group(3) or ''), int(m.group(2))
    return s.replace('#', '_'), None


def label_key(loop_id):
    m = re.search(r'_([A-G])(b|#)?(m|min)?$', loop_id)
    if not m:
        return None, None
    root = m.group(1) + (m.group(2) or '')
    return FLAT.get(root, root), ('minor' if m.group(3) else None)


def pick_sources(folder):
    """One source file per loop: from the 140 bpm folder first, then 135, then 145."""
    chosen = {}
    for sub in ('140 bpm', '135 bpm', '145 bpm'):
        for p in sorted((folder / sub).glob('*.[wW][aA][vV]')):
            loop_id, bpm = loop_name(p)
            folder_bpm = int(sub.split()[0])
            if bpm is not None and bpm != folder_bpm:
                raise RuntimeError(f'{p}: name says {bpm} bpm, folder {folder_bpm}')
            chosen.setdefault(loop_id, (p, folder_bpm))
    return chosen


def tonal_loops(folder, kind):
    out = []
    for loop_id, (p, bpm) in sorted(pick_sources(folder).items()):
        r, est_root, est_mode = estimate_key(str(p))
        root, mode = label_key(loop_id)
        if root is not None:
            key_source = 'name'
            if mode is None:
                mode = est_mode if est_root == root else 'unsure'
        else:
            root, mode, key_source = est_root, (est_mode if r >= 0.5 else 'unsure'), f'estimated (r={r:.2f})'
        if mode != 'minor':
            skipped.append(f'{p.name}: {mode} ({root}); only minor loops are rendered')
            continue
        out.append({'type': 'tonalLoop', 'src': str(p), 'stem': loop_id, 'bpm': bpm, 'kind': kind, 'root': root,
                    'mode': mode, 'keySource': key_source})
    return out


def drum_loops(folder):
    out = []
    for loop_id, (p, bpm) in sorted(pick_sources(folder).items()):
        kind = 'full beat' if low_end_share(str(p)) >= LOW_END_SHARE else 'top'
        out.append({'type': 'drumLoop', 'src': str(p), 'stem': loop_id, 'bpm': bpm, 'kind': kind})
    return out


# ---- one-shots -------------------------------------------------------------------------------------------------

HIT_FOLDERS = {
    'Bds': ('kickDrums', 'kickDrumsElectronic', 'kick'),
    'Snares': ('snareDrums', 'snareDrumsElectronic', 'snare'),
    'Rides': ('cymbals', 'cymbalsRideRim', 'ride'),
    'Crashes': ('cymbals', 'cymbalsCrashHit', 'crash'),
}


def hits(folder):
    out = []
    for sub in sorted(p for p in folder.iterdir() if p.is_dir()):
        for p in sorted(sub.glob('*.[wW][aA][vV]')):
            sh = shape(str(p))
            if sub.name == 'Crashes' and sh['peakFrac'] > 0.3:
                # a reversed crash (loudest late) is not a crash hit
                family, low, what = 'cymbals', 'cymbalsReverse', f"reverse crash (loudest at {sh['peakFrac']:.0%} of its length)"
            elif sub.name in HIT_FOLDERS:
                family, low, what = HIT_FOLDERS[sub.name]
            elif sub.name == 'Hats':
                family, low, what = ('hiHatsOpen', 'hiHatsOpenElectronic', 'open hat') if sh['dur'] > 0.3 else ('hiHatsClosed', 'hiHatsClosedElectronic', 'closed hat')
            elif sub.name == 'Percussions':
                hi = sh['centroid'] > 1000
                family, low, what = 'percussionMisc', 'percussionMiscElectronicHigh' if hi else 'percussionMiscElectronicLow', f'percussion, {"high" if hi else "low"}'
            else:
                raise RuntimeError(f'no rule for drum hit folder {sub.name}')
            out.append({'type': 'hit', 'src': str(p), 'preset': preset_of(p), 'family': family, 'lowLevel': low, 'info': f'{what}; from {p.name}'})
    return out


def fx(folder):
    out = []
    for p in sorted(folder.glob('*.[wW][aA][vV]')):
        sh = shape(str(p))
        if sh['peakFrac'] <= 0.1 and sh['dur'] >= 1.5:
            high = sh['centroid'] > 1000
            low, what = ('fxHighImpact', 'bright impact') if high else ('fxLowImpact', 'low impact')
        elif sh['peakFrac'] >= 0.75:
            low, what = ('fxReverse', 'reverse') if sh['dur'] < 5 else ('fxUplifter', 'uplifter')
        else:
            skipped.append(f"{p.name}: fx of no clear shape (loudest at {sh['peakFrac']:.0%} of {sh['dur']:.1f} s)")
            continue
        out.append({'type': 'fx', 'src': str(p), 'preset': preset_of(p), 'lowLevel': low, 'info': f'{what}; from {p.name}'})
    return out


BASS_WORDS = re.compile(r'bass|sub|wobble', re.I)


def tonal_place(name, midi, sh):
    if BASS_WORDS.search(name) or midi <= 30:
        if re.search(r'wobble', name, re.I):
            return 'basses', 'bassesSynthWobble', 'wobble bass'
        return ('basses', 'bassesSynthPluck', 'pluck bass') if sh['tail'] < 0.1 else ('basses', 'bassesSynthSub', 'sustained bass')
    # a pluck sounds at once (a sequence of 16ths needs it): attack under 50 ms
    if sh['peakFrac'] < 0.2 and sh['tail'] < 0.1 and sh['attack'] < 0.05:
        return 'synths', 'synthsPlucked', 'synth stab'
    return ('synths', 'synthsSoftPad', 'swelling pad') if sh['peakFrac'] >= 0.3 else ('synths', 'synthsBrightPad', 'pad')


def singles(folder):
    out = []
    for p in sorted(folder.glob('*.[wW][aA][vV]')):
        m = re.search(r'_([A-G])(b|#)?m?$', p.stem)
        if not m:
            skipped.append(f'{p.name}: no key in the name')
            continue
        root_pc = KEYS.index(FLAT.get(m.group(1) + (m.group(2) or ''), m.group(1) + (m.group(2) or '')))
        mm = measured_midi(str(p))
        if mm is None:
            skipped.append(f'{p.name}: no measurable pitch, so no octave')
            continue
        root = nearest_with_pc(root_pc, mm)
        family, low, what = tonal_place(p.stem, root, shape(str(p)))
        out.append({'type': 'pitched', 'src': str(p), 'preset': preset_of(p), 'family': family, 'lowLevel': low, 'root': root,
                    'info': f'{what}; recorded at MIDI {root}; from {p.name}'})
    return out


def multis(folder):
    out = []
    for d in sorted(p for p in folder.iterdir() if p.is_dir()):
        files = {}
        for p in sorted(d.glob('*.[wW][aA][vV]')):
            m = re.search(r'([A-G])(b|#)?(\d)$', p.stem)
            if not m:
                raise RuntimeError(f'{p}: no note in the name')
            name = m.group(1) + (m.group(2) or '')
            files[(KEYS.index(FLAT.get(name, name)), int(m.group(3)))] = p
        # the set's octave: the majority of its notes' measured offsets from the names (C1 = MIDI 24 when 0)
        offsets = []
        for (pc, octv), p in files.items():
            mm = fundamental_midi(str(p), pc)
            if mm is not None:
                offsets.append(mm - (pc + 12 * (octv + 1)))
        if not offsets:
            skipped.append(f'{d.name}: no measurable pitch')
            continue
        offset, votes = Counter(offsets).most_common(1)[0]
        srcs = {str(pc + 12 * (octv + 1) + offset): str(p) for (pc, octv), p in files.items()}
        middle = sorted(srcs, key=int)[len(srcs) // 2]
        # bass or synth by the pack's own folder ('bass 1', 'synth 5'): a low synth is still a synth
        is_bass = d.name.lower().startswith('bass')
        family, low, what = tonal_place(d.name if is_bass else 'synth', 0 if is_bass else 99, shape(srcs[middle]))
        out.append({'type': 'multi', 'srcs': srcs, 'preset': f"DT_{d.name.replace(' ', '_')}", 'family': family, 'lowLevel': low,
                    'info': f'{what}; multisample of {len(srcs)} notes (octave from {votes} of {len(offsets)} measured); from {d.name}'})
    return out


def main(pack, out):
    pack = Path(pack)
    sounds = (hits(pack / 'Drum Hits') + fx(pack / 'FX') + singles(pack / 'Synth Singles') + multis(pack / 'Synth Multis')
              + drum_loops(pack / 'Drum Loops') + tonal_loops(pack / 'Basslines', 'Bass') + tonal_loops(pack / 'Synth & Musical Loops', 'Synth'))
    plan = {'name': 'deep-trance-techno', 'library': 'loopmasters', 'style': 'techno', 'sounds': sounds, 'skipped': skipped}
    Path(out).write_text(json.dumps(plan, indent=1))
    print(Counter(s['type'] + ':' + s.get('lowLevel', s.get('kind', '')) for s in sounds))
    print(f'{len(skipped)} left out')


if __name__ == '__main__':
    main(*sys.argv[1:3])
