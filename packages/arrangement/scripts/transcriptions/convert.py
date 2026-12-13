"""Turns the sheet-music transcriptions (data/vocals/transcriptions/<genre>/*.json, read on Sheet Music Direct, see the
README there) into one precedent bank per genre, data/vocals/precedents/mlDataRaw-real-<genre>.json, in the format of
the other banks: every section in C (a minor song in its relative major's C, as the older banks keep them), 8 bars of 4
beats from bar 1 (a pickup in bar 0 makes the section start at bar 1), one note per syllable (a syllable sung over
several notes, marked "-", is one note of its first pitch held for all of them: Casperaki sings one note per syllable),
chords per beat. A section printed at half the speed we recorded (its bars twice as long) is stretched onto our grid.

    python3 scripts/transcriptions/convert.py
"""

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / 'data' / 'vocals' / 'transcriptions'
OUT = ROOT / 'data' / 'vocals' / 'precedents'
BARS = 8
BEATS = 4
# The older banks' note numbers are an octave under MIDI's (their "c4" is 48).
LEGACY_OFFSET = -12
PC = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}
ACC = {'': 0, '#': 1, 'b': -1, '##': 2, 'bb': -2}
NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
TYPES = {'verse': 'Verse', 'prechorus': 'Pre-chorus', 'chorus': 'Chorus', 'bridge': 'Bridge'}
EPS = 1e-6
# Sections transcribed correctly but with too few sung syllables to be a melody precedent, left out by name (file,
# section type, appearance) with the reason. Every run prints them; a listed section that no longer exists is an error.
LEFT_OUT = {
    ('supermarket-flowers.json', 'Bridge', 1): 'a wordless "Ooh" vocalise: two sung syllables in 8 bars',
}


def fail(msg: str) -> None:
    raise SystemExit(f'convert: {msg}')


def midi(pitch: str) -> int:
    m = re.fullmatch(r'([A-G])(##|bb|#|b)?(-?\d)', pitch)
    if not m:
        fail(f'not a pitch: {pitch!r}')
    return 12 * (int(m.group(3)) + 1) + PC[m.group(1)] + ACC[m.group(2) or '']


def key_root(key: str) -> int:
    m = re.fullmatch(r'([A-G])(#|b)?', key)
    if not m:
        fail(f'not a key: {key!r}')
    return PC[m.group(1)] + ACC[m.group(2) or '']


def tonic_shift(key: str, mode: str | None) -> tuple[int, int]:
    """The key's tonic (a minor key's relative major) and the shift that takes it to the nearest C."""
    tonic = key_root(key) + (3 if mode == 'minor' else 0)
    shift = (-tonic) % 12
    if shift > 6:
        shift -= 12  # the nearest C: the register moves at most a tritone
    return tonic, shift


def transpose_chord(chord: str, shift: int) -> str:
    def one(part: str) -> str:
        m = re.match(r'([A-G])(#|b)?', part)
        if not m:
            fail(f'not a chord: {chord!r}')
        return NAMES[(PC[m.group(1)] + ACC[m.group(2) or ''] + shift) % 12] + part[m.end():]

    return '/'.join(one(p) for p in chord.split('/'))


# Genres with no older rhythm bank of their own: their songs keep the bars the sheet prints (nothing to compare against).
NOT_RECORDED = {'brightPop', 'schlager', 'musical', 'bigBand', 'children', 'christmas', 'country'}


def recorded(genre: str) -> dict:
    """Our older rhythm bank's sections of the genre, by song title: their tempo (to find half-speed notation)."""
    norm = lambda s: re.sub(r'[^a-z0-9]', '', s.lower())
    if genre in NOT_RECORDED:
        return {'norm': norm, 'tempo': {}}
    bank = json.loads((OUT / f'mlDataRaw-rhythmic-{genre}.json').read_text())
    out = {}
    for e in bank:
        p = e['properties']
        out.setdefault(norm(p['source'].get('title') or p['name']), float(p['tempo']))
    return {'norm': norm, 'tempo': out}


def section_notes(song: dict, section: dict, beats_per_bar: float):
    """The section's notes and chords on one time line (beat 0 = bar 1's downbeat), syllables over several notes merged."""
    notes, chords = [], []
    at = -beats_per_bar  # bar 0 starts one bar before bar 1
    bars = sorted(section['bars'], key=lambda b: b['bar'])
    if bars and bars[0]['bar'] not in (0, 1):
        fail(f'{song["title"]} {section["type"]}: its bars start at {bars[0]["bar"]}')
    for b in bars:
        length = b.get('beats', beats_per_bar)
        start = (b['bar'] - 1) * beats_per_bar if b['bar'] <= 1 else at
        for n in sorted(b['notes'], key=lambda n: n['start']):
            note = {'start': start + n['start'], 'length': n['length'], 'midi': midi(n['pitch'])}
            if n.get('syllable') == '-' and notes:
                prev = notes[-1]
                prev['length'] = max(prev['length'], note['start'] + note['length'] - prev['start'])
            else:
                notes.append(note)
        for c in b.get('chords', []):
            chords.append({'start': start + c['start'], 'chord': c['chord']})
        at = start + length
    # A note ends where the next one starts at the latest.
    for a, b in zip(notes, notes[1:]):
        if a['start'] + a['length'] > b['start'] + EPS:
            a['length'] = b['start'] - a['start']
        if a['length'] <= EPS:
            fail(f'{song["title"]} {section["type"]}: two notes start together at beat {a["start"]}')
    return notes, chords


def convert(genre: str, start_id: int, left_out: set):
    rec = recorded(genre)
    entries = []
    for f in sorted((SRC / genre).glob('*.json')):
        song = json.loads(f.read_text())
        num, den = (int(x) for x in song['timeSignature'].split('/'))
        beats_per_bar = num * 4 / den
        if beats_per_bar != BEATS:
            fail(f'{f.name}: {song["timeSignature"]} is not 4 beats a bar')
        song_tonic, song_shift = tonic_shift(song['key'], song.get('mode'))
        ours = rec['tempo'].get(rec['norm'](song['title']))
        scale = 2 if ours and 1.7 <= ours / song['tempo'] <= 2.3 else 1
        for section in song['sections']:
            why = LEFT_OUT.get((f.name, section['type'], section.get('appearance', 1)))
            if why:
                left_out.add((f.name, section['type'], section.get('appearance', 1)))
                print(f'left out: {f.name} {section["type"]} {section.get("appearance", 1)}: {why}')
                continue
            # A section after a key change names its own key (and mode, when that changes too).
            tonic, shift = tonic_shift(section['key'], section.get('mode', song.get('mode'))) if 'key' in section else (song_tonic, song_shift)
            stype = TYPES.get(re.sub(r'[^a-z]', '', section['type'].lower()))
            if not stype:
                fail(f'{f.name}: section type {section["type"]!r}')
            notes, chords = section_notes(song, section, beats_per_bar)
            for n in notes:
                n['start'] *= scale
                n['length'] *= scale
            for c in chords:
                c['start'] *= scale
            span = BARS * BEATS
            has_bars = max(b['bar'] for b in section['bars']) * BEATS * scale
            end_bars = min(BARS, int(round(has_bars / BEATS)))
            pickup = any(n['start'] < -EPS for n in notes)
            lead = BEATS if pickup else 0
            notes = [n for n in notes if n['start'] >= -BEATS - EPS and n['start'] < span - EPS]
            for n in notes:
                n['length'] = min(n['length'], span - n['start'])
            if len(notes) < 4:
                fail(f'{f.name} {stype}: only {len(notes)} notes')
            melody = {}
            for n in notes:
                m = n['midi'] + shift + LEGACY_OFFSET
                melody.setdefault(f'{float(round(n["start"] + lead, 4))}', []).append(
                    {'note': f'{NAMES[m % 12].lower()}{m // 12}', 'midi': m, 'duration': round(n['length'], 4)})
            by_beat = {}
            chords = sorted(chords, key=lambda c: c['start'])
            current = None
            for beat in range(-lead, end_bars * BEATS):
                for c in chords:
                    if c['start'] <= beat + EPS:
                        current = None if c['chord'].replace('.', '').upper() == 'NC' else c['chord']  # "N.C.": no chord
                if current:
                    by_beat[f'{float(beat + lead)}'] = {'chord': transpose_chord(current, shift)}
            pitches = [x['midi'] for v in melody.values() for x in v]
            entries.append({
                'id': str(start_id + len(entries)),
                'properties': {
                    'name': song['title'],
                    'originalKey': NAMES[tonic % 12],
                    'key': 'C',
                    'tempo': str(round(song['tempo'] * scale)),
                    'busyness': len(pitches) / end_bars,
                    'type': stype,
                    'start': 1 if pickup else 0,
                    'end': end_bars + (1 if pickup else 0),
                    'lowestNote': min(pitches),
                    'highestNote': max(pitches),
                    'medianNote': sorted(pitches)[len(pitches) // 2],
                    'useOriginal': False,
                    'useRemix': True,
                    'source': {'kind': 'song', 'title': song['title'], 'artist': song['artist']},
                },
                'melody': {k: melody[k] for k in sorted(melody, key=float)},
                'chords': by_beat,
            })
    return entries


def main() -> None:
    genres = sys.argv[1:] or sorted(p.name for p in SRC.iterdir() if p.is_dir())
    left_out = set()
    for genre in genres:
        entries = convert(genre, 1, left_out)
        out = OUT / f'mlDataRaw-real-{genre}.json'
        out.write_text(json.dumps(entries, indent=1) + '\n')
        print(f'{out.name}: {len(entries)} sections of {len({e["properties"]["name"] for e in entries})} songs')
    if not sys.argv[1:] and left_out != set(LEFT_OUT):
        fail(f'LEFT_OUT names sections that do not exist: {sorted(set(LEFT_OUT) - left_out)}')


if __name__ == '__main__':
    main()
