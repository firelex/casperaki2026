"""The shared table of song-schema (packages/song-schema/test/fixtures/sung-lines.json) pins soulx.phrase_groups: the
TypeScript rule `sungLines` (packages/song-schema/src/sung-lines.ts) must give the same lines for every row."""
import json
from pathlib import Path

import pytest

from pipeline import soulx

TABLE = Path(__file__).resolve().parents[5] / "packages" / "song-schema" / "test" / "fixtures" / "sung-lines.json"
ROWS = json.loads(TABLE.read_text())
# Beats a bar of each metre the table holds (song-schema time-signature.ts beatsPerBar: a six-eight bar is three
# quarter-note beats). A row in any other metre is a KeyError.
BEATS_PER_BAR = {"4/4": 4, "3/4": 3, "6/8": 3}


@pytest.mark.parametrize("row", ROWS, ids=[r["name"] for r in ROWS])
def test_phrase_groups_match_the_table(row):
    notes = row["notes"]
    groups = soulx.phrase_groups(notes, beats_per_bar=BEATS_PER_BAR[row["timeSignature"]])
    index = {id(n): i for i, n in enumerate(notes)}
    assert [[index[id(n)] for n in g] for g in groups] == row["groups"]


def test_the_table_has_rows_in_every_metre():
    assert {r["timeSignature"] for r in ROWS} == set(BEATS_PER_BAR)
