"""The plan for Loopmasters "Trance Fragments" (docs/74), style 'trance'. Owner 2026-12-02: trance packs are catalogued
now and rendered (12 keys × the trance genre's tempos) once Casperaki Trance is designed, so this plan records what each
loop is and render-pack.py runs later.

Every file is a loop named TF_<chords>_<bpm>_<Kind>[_vNN_NN].wav, e.g. TF_A_140_Bassline_03, TF_Cm_138_Lead_02,
TF_AFGE_138_Lead (a progression: A F G E), TF_CM7_138_Lead (C major 7), TF_138_HiHat_04 (no chords). Recorded:
  - bass and lead loops: the chord or progression from the name (the first chord is the root), the mode from the name
    ('m'), else from a chroma estimate when it agrees on the root; a progression is kept as such ('progression: A F G E');
  - sfx loops: as tonal fx loops when the name has a key, else unpitched;
  - drum loops (hi-hats, sticks, percussion, drums, kicks, claps, grooves): 'full beat' when at least 30% of the energy
    is below 110 Hz, else what the name says.

usage: python plan-trance-fragments.py <unpacked pack dir> <plan.json>
"""
import json
import re
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pack_analysis import FLAT, LOW_END_SHARE, estimate_key, low_end_share  # noqa: E402

NAME = re.compile(r'^TF_(?:(?P<chords>[A-G][A-Za-z0-9#-]*)_)?(?P<bpm>\d{2,3})_(?P<kind>[A-Za-z]+)(?P<rest>.*)$')
CHORD = re.compile(r'([A-G])(#|b)?(M7|m7|m|7)?')
DRUM_KINDS = {'hihat': 'hats', 'sticks': 'percussion', 'perc': 'percussion', 'drum': 'percussion', 'kick': 'kick',
              'claps': 'clap', 'groove': 'full beat'}
TONAL_KINDS = {'bass': 'Bass', 'bassline': 'Bass', 'lead': 'Synth', 'sfx': 'Fx'}
skipped = []


def chords_of(token):
    """'AFGE' -> ['A', 'F', 'G', 'E']; 'Cm' -> ['Cm']; 'G#F#C#' -> ['G#', 'F#', 'C#']; 'CM7' -> ['CM7']."""
    token, out, i = token.replace('-', ''), [], 0
    while i < len(token):
        m = CHORD.match(token, i)
        if not m or m.end() == i:
            raise RuntimeError(f'cannot read the chords "{token}"')
        root = m.group(1) + (m.group(2) or '')
        out.append(FLAT.get(root, root) + (m.group(3) or ''))
        i = m.end()
    return out


def main(pack, out):
    pack = Path(pack)
    sounds = []
    for p in sorted(pack.rglob('*.[wW][aA][vV]')):
        m = NAME.match(p.stem)
        if not m:
            skipped.append(f'{p.name}: name not understood')
            continue
        bpm, kind_word = int(m.group('bpm')), m.group('kind').lower()
        stem = re.sub(r'[^A-Za-z0-9_#]+', '_', p.stem).replace('#', 's')
        if kind_word in DRUM_KINDS:
            kind = DRUM_KINDS[kind_word]
            if kind not in ('full beat', 'kick') and low_end_share(str(p)) >= LOW_END_SHARE:
                kind = 'low percussion'
            sounds.append({'type': 'drumLoop', 'src': str(p), 'stem': stem, 'bpm': bpm, 'kind': kind})
            continue
        if kind_word not in TONAL_KINDS:
            skipped.append(f'{p.name}: no rule for "{kind_word}"')
            continue
        kind = TONAL_KINDS[kind_word]
        if m.group('chords') is None:
            sounds.append({'type': 'tonalLoop', 'src': str(p), 'stem': stem, 'bpm': bpm, 'kind': kind, 'root': None,
                           'mode': 'unpitched', 'keySource': None})
            continue
        chords = chords_of(m.group('chords'))
        first = re.match(r'([A-G]#?)(.*)', chords[0])
        root, quality = first.group(1), first.group(2)
        if len(chords) > 1:
            mode, key_source = 'progression: ' + ' '.join(chords), 'name'
        elif quality in ('m', 'm7'):
            mode, key_source = 'minor', 'name'
        else:
            r, est_root, est_mode = estimate_key(str(p))
            mode, key_source = (est_mode if est_root == root else 'unsure'), 'name'
            if quality in ('M7', '7'):
                mode = f'{mode} ({chords[0]})'
        sounds.append({'type': 'tonalLoop', 'src': str(p), 'stem': stem, 'bpm': bpm, 'kind': kind, 'root': root,
                       'mode': mode, 'keySource': key_source})
    plan = {'name': 'trance-fragments', 'library': 'loopmasters', 'style': 'trance', 'renderLater': True,
            'sounds': sounds, 'skipped': skipped}
    Path(out).write_text(json.dumps(plan, indent=1))
    print(Counter(s['type'] + ':' + s['kind'] + ':' + s['mode'].split(':')[0] if s['type'] == 'tonalLoop' else s['type'] + ':' + s['kind'] for s in sounds))
    print(f'{len(skipped)} left out', skipped[:5])


if __name__ == '__main__':
    main(*sys.argv[1:3])
