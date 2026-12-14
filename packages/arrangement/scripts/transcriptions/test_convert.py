"""Regression tests for sparse score sections in the melody bank."""

import contextlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import convert


class SparseMelodyTest(unittest.TestCase):
    def convert_song(self, note_count, flag=False):
        notes = [
            {'pitch': 'C4', 'start': beat, 'length': 1, 'syllable': 'la'}
            for beat in range(note_count)
        ]
        bridge = {
            'type': 'Bridge',
            'bars': [{'bar': 1, 'notes': notes, 'chords': []}],
            'sparseMelody': flag,
        }
        verse = {
            'type': 'Verse',
            'bars': [{'bar': 1, 'notes': [
                {'pitch': 'D4', 'start': beat, 'length': 1, 'syllable': 'la'}
                for beat in range(4)
            ], 'chords': []}],
        }
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            genre = root / 'bigBand'
            genre.mkdir()
            (genre / 'test-song.json').write_text(json.dumps({
                'title': 'Test Song', 'artist': 'Test Artist',
                'timeSignature': '4/4', 'tempo': 100, 'key': 'C',
                'sections': [bridge, verse],
            }))
            with patch.object(convert, 'SRC', root):
                return convert.convert('bigBand', 1)

    def test_marked_sparse_bridge_is_skipped_and_verse_is_exported(self):
        log = io.StringIO()
        with contextlib.redirect_stderr(log):
            entries = self.convert_song(2, flag=True)
        self.assertEqual([entry['properties']['type'] for entry in entries], ['Verse'])
        self.assertIn('only 2 notes (marked sparse)', log.getvalue())

    def test_unmarked_sparse_bridge_is_rejected(self):
        with self.assertRaisesRegex(SystemExit, 'Bridge: only 2 notes'):
            self.convert_song(2)

    def test_empty_marked_bridge_is_rejected(self):
        with self.assertRaisesRegex(SystemExit, 'Bridge: only 0 notes'):
            self.convert_song(0, flag=True)

    def test_four_note_bridge_is_exported_even_if_marked(self):
        entries = self.convert_song(4, flag=True)
        self.assertEqual([entry['properties']['type'] for entry in entries], ['Bridge', 'Verse'])
