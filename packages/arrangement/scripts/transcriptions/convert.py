"""Turns the sheet-music transcriptions (data/vocals/transcriptions/<genre>/*.json, read on Sheet Music Direct, see the
README there) into one precedent bank per genre, data/vocals/precedents/mlDataRaw-real-<genre>.json, in the format of
the other banks: every section in C (a minor song in its relative major's C, as the older banks keep them), 8 bars of 4
beats from bar 1 (a pickup in bar 0 makes the section start at bar 1), one note per syllable (a syllable sung over
several notes, marked "-", is one note of its first pitch held for all of them: Casperaki sings one note per syllable),
chords per beat. A section printed at half the speed we recorded (its bars twice as long) is stretched onto our grid.
The 3/4 and 6/8 transcriptions (<genre>/non-4-4/, and 4/4 files mapped from those metres) go into metre banks,
data/vocals/precedents/metre/ (see "3/4 and 6/8" below); the 4/4 banks never see them.

    python3 scripts/transcriptions/convert.py
    python3 scripts/transcriptions/convert.py --song <file>    one 3/4 or 6/8 file converted, printed as JSON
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
    ('beyond-the-sea.json', 'Bridge', 1): 'changes key inside its 8 bars (A major, then C major): no one key fits it',
    ('leave-the-door-open.json', 'Bridge', 1): 'moves down a whole step inside its 8 bars (C, then Bb): no one key fits',
    ('islands-in-the-stream.json', 'Bridge', 1): 'melody and chords disagree (A, B, D, E sung over Db, Ab, Fb): misread',
}
# Every section is moved into C by the key it is labelled with, so a wrong label teaches the profiles wrong scale steps.
# The check: the share of the section's sung beats and chord notes that fall in its labelled key's scale (a minor key
# by its relative major's scale with its own raised seventh added) must be within KEY_SLACK of the best-fitting key's share. Sections
# whose label is right though another key fits better (modal or blues melodies) are listed here by name with the reason;
# a listed section that passes the check or no longer exists is an error.
KEY_SLACK = 0.1
KEY_CHECKED = {
    ('aint-that-a-kick-in-the-head.json', 'Bridge', 1): 'Eb major; its passing G7 and F7 chords bring B and A naturals',
    ('candyman.json', 'Verse', 1): 'a blues in E over E7 and A7: flat thirds and sevenths (G, D)',
    ('candyman.json', 'Pre-chorus', 1): 'a blues in E over E7 and A7: flat thirds and sevenths (G, D)',
    ('candyman.json', 'Bridge', 1): 'a blues in E over E7 and A7: flat thirds and sevenths (G, D)',
    ('cant-stop-the-feeling.json', 'Pre-chorus', 1): 'C major with borrowed Bb, Ab and Fm chords',
    ('man-i-feel-like-a-woman.json', 'Verse', 1): 'a blues in Bb over Bb5 and Eb5 power chords (Db, Ab)',
    ('get-lucky.json', 'Verse', 1): 'B dorian (G sharp) over the Bm, D, F#m, E loop',
    ('get-lucky.json', 'Pre-chorus', 1): 'B dorian (G sharp) over the Bm, D, F#m, E loop',
    ('corner-of-the-sky.json', 'Verse', 1): 'C mixolydian: its second half sits on B flat, its chorus is plain C',
    ('seasons-of-love.json', 'Chorus', 1): 'F major gospel with a flat seventh (Eb) over Bb and Eb/Bb',
    ('seasons-of-love.json', 'Bridge', 1): 'F major gospel with a flat seventh (Eb) over Bb and Eb/Bb',
    ('you-cant-stop-the-beat.json', 'Verse', 1): 'a blues in Ab over Ab7 (Gb)',
    ('unwritten.json', 'Verse', 1): 'F mixolydian (Eb) over F',
    ('bang-bang.json', 'Chorus', 1): 'a blues in C over a C chord (Bb, with a few E naturals), like its C minor verse',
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


MAJOR = (0, 2, 4, 5, 7, 9, 11)


def chord_notes(chord: str) -> list[int]:
    """The root, third and fifth of a chord symbol (its bass after a slash left out), as pitch classes."""
    m = re.match(r'([A-G])(#|b)?(.*)', chord.split('/')[0])
    if not m:
        fail(f'not a chord: {chord!r}')
    r, q = PC[m.group(1)] + ACC[m.group(2) or ''], m.group(3)
    if q.startswith('dim'):
        steps = (0, 3, 6)
    elif q.startswith('m') and not q.startswith('maj'):
        steps = (0, 3, 7)
    elif 'sus' in q or q == '5':
        steps = (0, 7)
    elif q.startswith('aug') or q.startswith('+'):
        steps = (0, 4, 8)
    else:
        steps = (0, 4, 7)
    return [(r + x) % 12 for x in steps]


def key_fits(notes: list, chords: list) -> tuple[list[float], list[float]]:
    """For each major tonic (0 = C), the share of sung beats and chord notes (half a beat each) in its scale; and the
    same with the raised seventh of its relative minor counted in, for a section labelled minor."""
    weight = [0.0] * 12
    for n in notes:
        weight[n['midi'] % 12] += n['length']
    for c in chords:
        if c['chord'].replace('.', '').upper() != 'NC':
            for p in chord_notes(c['chord']):
                weight[p] += 0.5
    total = sum(weight)
    major = [sum(weight[(t + i) % 12] for i in MAJOR) / total for t in range(12)]
    return major, [major[t] + weight[(t + 8) % 12] / total for t in range(12)]


def transpose_chord(chord: str, shift: int) -> str:
    def one(part: str) -> str:
        m = re.match(r'([A-G])(#|b)?', part)
        if not m:
            fail(f'not a chord: {chord!r}')
        return NAMES[(PC[m.group(1)] + ACC[m.group(2) or ''] + shift) % 12] + part[m.end():]

    return '/'.join(one(p) for p in chord.split('/'))


# Genres with no older rhythm bank of their own: their songs keep the bars the sheet prints (nothing to compare against).
NOT_RECORDED = {'brightPop', 'schlager', 'musical', 'bigBand', 'children', 'childrenFilm', 'christmas', 'country'}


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


def section_notes(song: dict, section: dict, beats_per_bar: float, unit: float):
    """The section's notes and chords on one time line (beat 0 = bar 1's downbeat), syllables over several notes merged.
    `unit`: beats (quarter notes) per unit the file counts in (1; 6/8 files count eighths, 0.5)."""
    notes, chords = [], []
    at = -beats_per_bar  # bar 0 starts one bar before bar 1
    bars = sorted(section['bars'], key=lambda b: b['bar'])
    if bars and bars[0]['bar'] not in (0, 1):
        fail(f'{song["title"]} {section["type"]}: its bars start at {bars[0]["bar"]}')
    for b in bars:
        length = b['beats'] * unit if 'beats' in b else beats_per_bar
        start = (b['bar'] - 1) * beats_per_bar if b['bar'] <= 1 else at
        for n in sorted(b['notes'], key=lambda n: n['start']):
            note = {'start': start + n['start'] * unit, 'length': n['length'] * unit, 'midi': midi(n['pitch'])}
            if n.get('syllable') == '-' and notes:
                prev = notes[-1]
                prev['length'] = max(prev['length'], note['start'] + note['length'] - prev['start'])
            else:
                notes.append(note)
        for c in b.get('chords', []):
            chords.append({'start': start + c['start'] * unit, 'chord': c['chord']})
        at = start + length
    # A note ends where the next one starts at the latest.
    for a, b in zip(notes, notes[1:]):
        if a['start'] + a['length'] > b['start'] + EPS:
            a['length'] = b['start'] - a['start']
        if a['length'] <= EPS:
            fail(f'{song["title"]} {section["type"]}: two notes start together at beat {a["start"]}')
    return notes, chords


def section_entry(f: Path, song: dict, section: dict, entry_id: int, bpb: int, unit: float, scale: int, pulse: float | None,
                  left_out: set, key_checked: set, rhythm_only: bool):
    """One bank entry of a section: its first BARS bars of `bpb` beats from bar 1, in C, chords per beat (`pulse`
    None: the 4/4 banks) or per pulse of `pulse` beats (3/4 and 6/8: a chord starting between two pulses is an error).
    None when the section is left out (LEFT_OUT)."""
    why = LEFT_OUT.get((f.name, section['type'], section.get('appearance', 1)))
    if why:
        left_out.add((f.name, section['type'], section.get('appearance', 1)))
        print(f'left out: {f.name} {section["type"]} {section.get("appearance", 1)}: {why}')
        return None
    song_tonic, song_shift = tonic_shift(song['key'], song.get('mode'))
    # A section after a key change names its own key (and mode, when that changes too).
    tonic, shift = tonic_shift(section['key'], section.get('mode', song.get('mode'))) if 'key' in section else (song_tonic, song_shift)
    stype = 'Instrumental' if rhythm_only else TYPES.get(re.sub(r'[^a-z]', '', section['type'].lower()))
    if not stype:
        fail(f'{f.name}: section type {section["type"]!r}')
    if pulse is None and 'tempo' not in song:
        fail(f'{f.name}: no tempo (every 4/4 transcription names one, README)')
    notes, chords = section_notes(song, section, float(bpb), unit)  # float: the 4/4 banks' lengths print as 4.0
    name = (f.name, section['type'], section.get('appearance', 1))
    fits, minor_fits = key_fits(notes, chords)
    mode = section.get('mode', song.get('mode'))
    own = (minor_fits if mode == 'minor' else fits)[tonic % 12]
    best = max(range(12), key=lambda t: fits[t])
    wrong = fits[best] - own > KEY_SLACK
    if name in KEY_CHECKED:
        if not wrong:
            fail(f'{f.name} {section["type"]}: in KEY_CHECKED but its labelled key fits; take it out of the list')
        key_checked.add(name)
    elif wrong:
        fail(f'{f.name} {section["type"]} {name[2]}: labelled {section.get("key", song["key"])} '
             f'{mode} ({own:.0%} of it in that key), but '
             f'{fits[best]:.0%} is in the scale of {NAMES[best]} major: fix its "key"/"mode" (README), or list '
             f'it in KEY_CHECKED with the reason its label is right')
    for n in notes:
        n['start'] *= scale
        n['length'] *= scale
    for c in chords:
        c['start'] *= scale
    span = BARS * bpb
    has_bars = max(b['bar'] for b in section['bars']) * bpb * scale
    end_bars = min(BARS, int(round(has_bars / bpb)))
    pickup = any(n['start'] < -EPS for n in notes)
    lead = bpb if pickup else 0
    # A note held past its bar line (tied over it) stays one note, in the bar where it starts (README).
    notes = [n for n in notes if n['start'] >= -bpb - EPS and n['start'] < span - EPS]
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
    for c in chords if pulse else []:
        if abs(c['start'] / pulse - round(c['start'] / pulse)) > EPS:
            fail(f'{f.name} {stype}: a chord ({c["chord"]}) starts at beat {c["start"]}, between two pulses of '
                 f'{pulse} beats (a bar keeps one chord per pulse)')
    current = None
    step = pulse or 1
    for k in range(-round(lead / step), end_bars * round(bpb / step)):
        beat = k * step
        for c in chords:
            if c['start'] <= beat + EPS:
                current = None if c['chord'].replace('.', '').upper() == 'NC' else c['chord']  # "N.C.": no chord
        if current:
            by_beat[f'{float(beat + lead)}'] = {'chord': transpose_chord(current, shift)}
    pitches = [x['midi'] for v in melody.values() for x in v]
    return {
        'id': str(entry_id),
        'properties': {
            'name': song['title'],
            'originalKey': NAMES[tonic % 12],
            'key': 'C',
            # Every 4/4 file has a tempo; a 3/4 or 6/8 edition may give a verbal marking only (non-4-4/README.md).
            **({'tempo': str(round(song['tempo'] * scale))} if pulse is None or 'tempo' in song else {}),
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
    }


def convert(genre: str, start_id: int, left_out: set, key_checked: set):
    rec = recorded(genre)
    entries = []
    for f in sorted((SRC / genre).glob('*.json')):
        song = json.loads(f.read_text())
        num, den = (int(x) for x in song['timeSignature'].split('/'))
        beats_per_bar = num * 4 / den
        if beats_per_bar != BEATS:
            fail(f'{f.name}: {song["timeSignature"]} is not 4 beats a bar')
        ours = rec['tempo'].get(rec['norm'](song['title']))
        scale = 2 if ours and 1.7 <= ours / song['tempo'] <= 2.3 else 1
        for section in song['sections']:
            entry = section_entry(f, song, section, start_id + len(entries), BEATS, 1, scale, None, left_out, key_checked, False)
            if entry:
                entries.append(entry)
    return entries


# ---- 3/4 and 6/8 (docs/superpowers/specs/2026-12-19-three-four-six-eight-design.md) ----
#
# The metres Casperaki makes besides 4/4. Their transcriptions are in <genre>/non-4-4/ (3/4 files count quarter notes,
# 6/8 files eighth notes: halved to quarter beats, the beat of every song); a song a 4/4 file maps from 3/4 or 6/8
# (`sourceTimeSignature`: each 3-beat bar stretched onto 4 beats) is read back onto its own bars (every place and length
# x 3/4). Each metre's sections go into one bank per genre, precedents/metre/mlDataRaw-real-<genre>-<3-4|6-8>.json: 8
# bars of 3 beats from bar 1, chords per pulse (3/4: each beat; 6/8: each dotted quarter, beats 0 and 1.5 of a bar), every
# entry naming its `timeSignature`. The 4/4 banks above are untouched by this.
METRES = {'3/4': {'bpb': 3, 'pulse': 1, 'unit': 1}, '6/8': {'bpb': 3, 'pulse': 1.5, 'unit': 0.5}}
# Transcriptions in <genre>/non-4-4/ (or mapped from another metre) that go into no bank, by name, with the reason.
# Every run prints them; a listed file that no longer exists, or that would convert (in 3/4 or 6/8 with sections, a
# FORM_ONLY file whose sections have been filled in), is an error.
SKIPPED = {
    ('children', 'do-re-mi.json'): '2/4, a metre Casperaki does not make (3/4 and 6/8 only)',
    ('children', 'twinkle-twinkle-little-star.json'): '2/4, a metre Casperaki does not make (3/4 and 6/8 only)',
    ('children', 'brahms-lullaby.json'): 'its form only: no melody transcribed yet (empty "sections"), so nothing to learn',
    ('organicVibes', 'perfect.json'): 'mapped from 12/8, a metre Casperaki does not make (3/4 and 6/8 only)',
    ('ballad', 'a-thousand-years.json'): 'mapped from 12/8, a metre Casperaki does not make (3/4 and 6/8 only)',
}
# Skipped files whose reason is that no melody is transcribed yet (empty "sections"): once filled in, they convert.
FORM_ONLY = {('children', 'brahms-lullaby.json')}
# Transcriptions with no words (a piano solo): their sections teach rhythm only, never words, lines or pitch. Every
# section of a listed file must have no syllables; a section without syllables in a file not listed is an error.
RHYTHM_ONLY = {
    ('children', 'hickory-dickory-dock.json'): 'the edition prints a piano solo: no words under the notes',
}


def metre_sources(genre: str):
    """The genre's transcriptions in 3/4 or 6/8, or mapped from them: (file, song, metre, unit, tempo scale)."""
    out = []
    for f in sorted((SRC / genre / 'non-4-4').glob('*.json')) if (SRC / genre / 'non-4-4').is_dir() else []:
        out.append((f, json.loads(f.read_text()), 'own'))
    for f in sorted((SRC / genre).glob('*.json')):
        song = json.loads(f.read_text())
        if 'sourceTimeSignature' in song:
            out.append((f, song, 'mapped'))
    return out


def metre_song(genre: str, f: Path, song: dict, how: str, start_id: int, left_out: set, key_checked: set, skipped: set):
    """A metre transcription's entries and metre, or (None, reason) when it is skipped."""
    ts = song['timeSignature'] if how == 'own' else song['sourceTimeSignature']
    why = SKIPPED.get((genre, f.name))
    if why:
        if (genre, f.name) in FORM_ONLY:
            if song['sections']:
                fail(f'{genre}/{f.name}: skipped as form only, but its sections are filled in now: take it out of SKIPPED and FORM_ONLY')
        elif ts in METRES:
            fail(f'{genre}/{f.name}: skipped, but it is in {ts} and would convert: take it out of SKIPPED')
        skipped.add((genre, f.name))
        return None, why
    if ts not in METRES:
        fail(f'{genre}/{f.name}: in {ts}, which Casperaki does not make: list it in SKIPPED with the reason')
    if how == 'mapped' and song['timeSignature'] != '4/4':
        fail(f'{genre}/{f.name}: mapped from {ts}, but printed in {song["timeSignature"]}, not 4/4')
    if not song['sections']:
        fail(f'{genre}/{f.name}: no sections (no melody): list it in SKIPPED with the reason')
    m = METRES[ts]
    # A mapped song's bars were stretched from 3 beats to 4: x 3/4 takes every place, length and its tempo back.
    unit = m['unit'] if how == 'own' else m['bpb'] / BEATS
    # bpm counts quarter notes in every metre: a 6/8 file's tempo is in dotted quarters (x 3/2).
    tempo_unit = (1.5 if ts == '6/8' else 1) if how == 'own' else m['bpb'] / BEATS
    # A note's syllable is written or null (a wordless note).
    wordless = [s for s in song['sections'] if not any(isinstance(n.get('syllable'), str) for b in s['bars'] for n in b['notes'])]
    rhythm_only = (genre, f.name) in RHYTHM_ONLY
    if rhythm_only and len(wordless) != len(song['sections']):
        fail(f'{genre}/{f.name}: in RHYTHM_ONLY, but some of its sections have words: take it out of the list')
    if wordless and not rhythm_only:
        fail(f'{genre}/{f.name}: {wordless[0]["type"]} has no syllables: list the file in RHYTHM_ONLY with the reason')
    read = {**song, **({'tempo': song['tempo'] * tempo_unit} if 'tempo' in song else {})}
    entries = []
    for section in song['sections']:
        entry = section_entry(f, read, section, start_id + len(entries), m['bpb'], unit, 1, m['pulse'], left_out,
                              key_checked, rhythm_only)
        if entry:
            entry['properties']['timeSignature'] = ts
            if rhythm_only:
                entry['properties']['rhythmOnly'] = True
            entries.append(entry)
    return (ts, entries), None


def convert_metres(genre: str, left_out: set, key_checked: set, skipped: set) -> dict:
    banks = {ts: [] for ts in METRES}
    for f, song, how in metre_sources(genre):
        done, why = metre_song(genre, f, song, how, 1, left_out, key_checked, skipped)
        if why:
            print(f'skipped: {genre}/{f.name}: {why}')
            continue
        ts, entries = done
        for e in entries:
            e['id'] = str(len(banks[ts]) + 1)
            banks[ts].append(e)
    return banks


def main() -> None:
    if sys.argv[1:2] == ['--song']:
        # One metre transcription converted, printed as JSON (the tests' entry point): {"timeSignature", "entries"} or
        # {"skipped": reason}. Writes nothing.
        f = Path(sys.argv[2]).resolve()
        genre = (f.parent.parent if f.parent.name == 'non-4-4' else f.parent).name
        song = json.loads(f.read_text())
        how = 'own' if f.parent.name == 'non-4-4' else 'mapped'
        done, why = metre_song(genre, f, song, how, 1, set(), set(), set())
        print(json.dumps({'skipped': why} if why else {'timeSignature': done[0], 'entries': done[1]}))
        return
    genres = sys.argv[1:] or sorted(p.name for p in SRC.iterdir() if p.is_dir())
    left_out, key_checked, skipped = set(), set(), set()
    for genre in genres:
        entries = convert(genre, 1, left_out, key_checked)
        out = OUT / f'mlDataRaw-real-{genre}.json'
        out.write_text(json.dumps(entries, indent=1) + '\n')
        print(f'{out.name}: {len(entries)} sections of {len({e["properties"]["name"] for e in entries})} songs')
    for genre in genres:
        for ts, entries in convert_metres(genre, left_out, key_checked, skipped).items():
            out = OUT / 'metre' / f'mlDataRaw-real-{genre}-{ts.replace("/", "-")}.json'
            if not entries:
                if out.exists():
                    fail(f'{out.name}: no {ts} sections of {genre} any more: delete the file')
                continue
            out.parent.mkdir(exist_ok=True)
            out.write_text(json.dumps(entries, indent=1) + '\n')
            print(f'metre/{out.name}: {len(entries)} sections of {len({e["properties"]["name"] for e in entries})} songs')
    if not sys.argv[1:] and left_out != set(LEFT_OUT):
        fail(f'LEFT_OUT names sections that do not exist: {sorted(set(LEFT_OUT) - left_out)}')
    if not sys.argv[1:] and key_checked != set(KEY_CHECKED):
        fail(f'KEY_CHECKED names sections that do not exist: {sorted(set(KEY_CHECKED) - key_checked)}')
    if not sys.argv[1:] and skipped != set(SKIPPED):
        fail(f'SKIPPED names files that do not exist: {sorted(set(SKIPPED) - skipped)}')


if __name__ == '__main__':
    main()
