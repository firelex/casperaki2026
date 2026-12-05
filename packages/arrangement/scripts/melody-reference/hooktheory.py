"""Takes the sections (with their chords, key and tempo) of Dr. Luke's songs, and of the melody styles' songs, out of the Hooktheory annotations (Sheet Sage's release, CC BY-NC-SA 3.0, kept
outside the repo in ~/casperaki-data/hooktheory), for build-habits.ts --hooktheory and build-styles.ts to measure. Only numbers
reach the repo.
  python3 -I hooktheory.py <Hooktheory.json.gz> <work folder>
The data has no section names: of a song's sections that start in its first 85 seconds, the first is taken as the verse,
the last as the chorus and those between as the pre-chorus (13 of 14 right against our own labelled transcriptions).
Songs with fewer are left out. The list is of songs credited to him as writer or producer.
"""
import collections
import gzip
import json
import re
import sys

SONGS = {
    'katy-perry': 'birthday california-gurls dark-horse et hot-n-cold i-kissed-a-girl last-friday-night-tgif part-of-me teenage-dream the-one-that-got-away unconditionally wide-awake',
    'kesha': 'cmon die-young take-it-off we-r-who-we-r', 'kelly-clarkson': 'behind-these-hazel-eyes my-life-would-suck-without-you since-u-been-gone',
    'britney-spears': 'circus hold-it-against-me seal-it-with-a-kiss till-the-world-ends', 'miley-cyrus': 'party-in-the-usa wrecking-ball',
    'avril-lavigne': 'girlfriend', 'taio-cruz': 'dynamite hangover', 'flo-rida': 'good-feeling who-dat-girl', 'pitbull': 'timber-feat-kesha timber-ft-kesha',
    'doja-cat': 'say-so like-that', 'becky-g': 'shower', 'jessie-j': 'domino price-tag', 'kim-petras': 'i-dont-want-it-at-all', 'pink': 'who-knew u-and-ur-hand',
    'the-veronicas': '4ever', 'marina-and-the-diamonds': 'primadonna how-to-be-a-heartbreaker', 'maroon-5': 'sugar', 'rihanna': 'you-da-one where-have-you-been', 'nicki-minaj': 'va-va-voom',
}
# Whose songs each melody style is measured in (the spec of 2026-12-05).
STYLES = {'shortAndSweet': '^the-beatles', 'oneLineLoop': 'calvin-harris', 'growingTune': '^queen$|disney|alan-menken|lin-manuel', 'smoothFlow': '^abba'}


def harmony(a):
    """The chords of a section's first 8 bars, its key's tonic and whether the key is minor (for where lines end)."""
    key = a['keys'][0]
    chords = [{'start': c['onset'], 'end': min(c['offset'], 32), 'root': c['root_pitch_class'], 'intervals': list(__import__('itertools').accumulate(c['root_position_intervals']))} for c in a.get('harmony') or [] if c['onset'] < 32]
    return {'chords': chords, 'tonic': key['tonic_pitch_class'], 'minor': key['scale_degree_intervals'][:2] == [2, 1]}


def bpm(v):
    """The song's tempo, from its beats aligned to the recording by hand."""
    al = v['alignment']['user']  # every song taken has it (the refined one is missing on some)
    beats, times = al.get('beats') or [], al.get('times') or []
    if len(beats) < 2 or times[-1] <= times[0]:
        raise ValueError(f"{v['hooktheory']['id']}: no aligned beats to read a tempo from")
    return round(60 * (beats[-1] - beats[0]) / (times[-1] - times[0]), 1)


WANTED = {(a, s) for a, songs in SONGS.items() for s in songs.split()}

data = json.load(gzip.open(sys.argv[1]))
songs = collections.defaultdict(list)
for v in data.values():
    h, a, al = v['hooktheory'], v.get('annotations') or {}, (v.get('alignment') or {}).get('user')
    if (h['artist'], h['song']) not in WANTED or not al or not a.get('melody') or a['num_beats'] < 28:
        continue
    if len(a['keys']) != 1 or any(m['beats_per_bar'] != 4 for m in a['meters']):
        continue
    notes = [{'start': n['onset'], 'duration': min(n['offset'], 32) - n['onset'], 'midi': 60 + 12 * n['octave'] + n['pitch_class']} for n in a['melody'] if n['onset'] < 32 and n['offset'] > n['onset']]
    if len(notes) >= 10 and a.get('harmony'):
        songs[(h['artist'], h['song'])].append((al['times'][0], notes, {**harmony(a), 'bpm': bpm(v)}))
out = []
for (artist, song), sections in sorted(songs.items()):
    early = [(notes, chords) for start, notes, chords in sorted(sections, key=lambda s: s[0]) if start < 85]
    if len(early) < 2:
        continue
    for i, (notes, chords) in enumerate(early):
        out.append({'song': song, 'type': 'verse' if i == 0 else 'chorus' if i == len(early) - 1 else 'preChorus', 'bars': 8, 'notes': notes, **chords})
json.dump(out, open(f'{sys.argv[2]}/luke-notes.json', 'w'))
print(len(out), 'sections of', len({o['song'] for o in out}), 'songs')

styled = collections.defaultdict(list)
for v in data.values():
    h, a, al = v['hooktheory'], v.get('annotations') or {}, (v.get('alignment') or {}).get('user')
    style = next((s for s, artists in STYLES.items() if re.search(artists, h['artist'])), None)
    if not style or not al or not a.get('melody') or not a.get('harmony') or a['num_beats'] < 28:
        continue
    if len(a['keys']) != 1 or any(m['beats_per_bar'] != 4 for m in a['meters']) or sum(n['offset'] > n['onset'] for n in a['melody']) < 10:
        continue
    notes = [{'start': n['onset'], 'duration': min(n['offset'], 32) - n['onset'], 'midi': 60 + 12 * n['octave'] + n['pitch_class']} for n in a['melody'] if n['onset'] < 32 and n['offset'] > n['onset']]
    styled[(style, h['artist'], h['song'])].append((al['times'][0], notes, {**harmony(a), 'bpm': bpm(v)}))
out = []
for (style, artist, song), sections in sorted(styled.items()):
    sections.sort(key=lambda s: s[0])
    early = sum(start < 85 for start, _, _ in sections)
    for i, (_, notes, chords) in enumerate(sections):
        kind = 'any' if early < 2 or i >= early else 'verse' if i == 0 else 'chorus' if i == early - 1 else 'preChorus'
        out.append({'style': style, 'song': f'{artist}/{song}', 'type': kind, 'bars': 8, 'notes': notes, **chords})
json.dump(out, open(f'{sys.argv[2]}/style-notes.json', 'w'))
print(len(out), 'sections of', {s: len({o['song'] for o in out if o['style'] == s}) for s in STYLES})
