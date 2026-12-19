"""The shared table of song-schema (packages/song-schema/test/fixtures/sung-lines.json) pins soulx.phrase_groups: the
TypeScript rule `sungLines` (packages/song-schema/src/sung-lines.ts) must give the same lines for every row."""
import json
from pathlib import Path

import pytest

from pipeline import soulx

TABLE = Path(__file__).resolve().parents[5] / "packages" / "song-schema" / "test" / "fixtures" / "sung-lines.json"
ROWS = json.loads(TABLE.read_text())


@pytest.mark.parametrize("row", ROWS, ids=[r["name"] for r in ROWS])
def test_phrase_groups_match_the_table(row):
    notes = row["notes"]
    groups = soulx.phrase_groups(notes, beats_per_bar=4)
    index = {id(n): i for i, n in enumerate(notes)}
    assert [[index[id(n)] for n in g] for g in groups] == row["groups"]
