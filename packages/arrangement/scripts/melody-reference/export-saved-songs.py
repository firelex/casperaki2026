"""The melodies of our own saved songs with lyrics (test/fixtures/catchy/saved-songs.json): notes only, no words, no
owner. The scoring must prefer transcribed hits to these (test/catchy-cost.spec.ts). Reads the live database read-only."""
import json, os, re, sqlite3
from pathlib import Path

OUT = Path(__file__).resolve().parents[2] / "test/fixtures/catchy/saved-songs.json"
db = sqlite3.connect(f"file:{os.path.expanduser('~/casperaki-data/songs.sqlite')}?mode=ro", uri=True)
seen, out = set(), []
for (canonical,) in db.execute("select s.canonical from songs s join projects p on p.song_id = s.id order by s.created_at, s.id"):
    song = json.loads(canonical)
    if not (song.get("generator", {}).get("params", {}).get("params") or {}).get("lyricRhythms"): continue
    sections = {}
    for sec in song["songStructure"]:
        type_ = re.match("[A-Za-z]+", sec["name"])[0]
        lane = song["arrangement"].get(sec["name"], {}).get("overrides", {}).get("Vocal")
        if type_ in sections or type_ not in ("verse", "preChorus", "chorus", "bridge") or not lane: continue
        notes = sorted(([round(b * 4 + float(at), 3), n[0]["duration"], n[0]["note"]] for b, bar in enumerate(lane["bars"]) for at, n in bar["notes"].items() if n))
        if not notes: continue
        sections[type_] = {"bars": len(lane["bars"]), "notes": notes}
    key = json.dumps(sections, sort_keys=True)
    if not sections or key in seen: continue
    seen.add(key)
    out.append({"genre": song["genre"], "bpm": song["bpm"], "sections": sections})
OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text("[\n" + ",\n".join(json.dumps(s, separators=(",", ":")) for s in out) + "\n]\n")
print(len(out), "songs", {s["genre"] for s in out}, OUT.stat().st_size, "bytes")
