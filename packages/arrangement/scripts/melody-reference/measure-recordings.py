"""Melody habits measured from recordings (docs/superpowers/specs/2026-12-04-catchier-melodies-design.md).

  PY=~/apps/casperaki/apps/models/services/vocals/.venv/bin/python     (BS-RoFormer, Whisper)
  $PY measure-recordings.py prepare <work>            per <work>/<song>/song.wav: vocals.wav, beats.json, words.json
  $PY measure-recordings.py outline <work> <song>     the sung bars, to choose the sections in SONGS
  $PY measure-recordings.py notes <work>              notes.json per song: each section's notes on the beat grid

Then build-habits.ts --recordings <work> turns the notes into numbers (recordings.json). Everything else stays in <work>,
outside the repo: no recording, tune or lyric is ever committed.
"""
import io, json, os, re, subprocess, sys, urllib.request, uuid
from collections import Counter
from pathlib import Path

import numpy as np
import soundfile as sf

REPO = Path(__file__).resolve().parents[4]
VOCALS = REPO / "apps/models/services/vocals"
HUM_URL = os.environ.get("HUM_SERVICE_URL", "http://127.0.0.1:16510")
BEAT_PY = os.environ.get("BEAT_THIS_PYTHON", str(Path.home() / ".local/share/casperaki/venvs/beat-this/bin/python"))

# group, published bpm, sections: type -> (first bar, bars). Bars as `outline` numbers them.
SONGS = json.loads((Path(__file__).parent / "songs.json").read_text())


def prepare(work: Path):
    sys.path[:0] = [str(VOCALS)]
    import torch
    from pipeline import paths
    sys.path.insert(0, str(paths.BS_ROFORMER_CODE))
    from pipeline.separate import SR, Separator
    from pipeline.rap_pick import WHISPER
    from transformers import pipeline as hf
    device = torch.device("cuda")
    sep = Separator(device)
    asr = hf("automatic-speech-recognition", model=WHISPER, device=device, dtype=torch.float16)
    for song in SONGS:
        d = work / song
        y, sr = sf.read(d / "song.wav", dtype="float32", always_2d=True)
        if not (d / "vocals.wav").exists():
            v, _ = sep.separate(y, sr)
            sf.write(d / "vocals.wav", v.mean(0), SR)
        if not (d / "beats.json").exists():
            r = subprocess.run([BEAT_PY, str(REPO / "apps/brain/python/beat_track.py"), str(d / "song.wav")], capture_output=True, text=True, check=True)
            (d / "beats.json").write_text(r.stdout)
        if not (d / "words.json").exists():
            import librosa
            v, _ = librosa.load(d / "vocals.wav", sr=16000, mono=True)
            out = asr(v, chunk_length_s=30, return_timestamps="word", generate_kwargs={"language": "english"})
            (d / "words.json").write_text(json.dumps([{"w": c["text"].strip(), "t": c["timestamp"][0]} for c in out["chunks"]]))
        print(song, "prepared", flush=True)


def grid(d: Path, bpm: float):
    """(seconds per beat, time of bar 0): a steady grid at the published tempo's neighbourhood, fitted to the beats."""
    b = json.loads((d / "beats.json").read_text())
    beats, downs = np.array(b["beats"]), np.array(b["downbeats"])
    guess = 60 / bpm
    k = np.round((beats - beats[len(beats) // 2]) / guess)
    period, t0 = np.polyfit(k, beats, 1)
    for _ in range(4):
        r = beats - (period * k + t0)
        m = np.abs(r) < 0.04
        if m.sum() < 30: raise SystemExit(f"{d.name}: the beats do not sit on a steady {bpm} bpm grid")
        period, t0 = np.polyfit(k[m], beats[m], 1)
    phase = np.bincount(np.round((downs - t0) / period).astype(int) % 4, minlength=4).argmax()
    t0 = (t0 + phase * period) % (4 * period)
    return period, t0


def words_by_line(d, period, t0, bar, bars):
    ws = json.loads((d / "words.json").read_text())
    lines = [[] for _ in range(bars // 2)]
    for w in ws:
        if w["t"] is None: continue
        beat = (w["t"] - t0) / period - bar * 4 + 0.75   # a pickup belongs to the line it leads into
        i = int(beat // 8)
        if 0 <= i < len(lines): lines[i].append(w["w"])
    return lines


def runs(words):
    """Every three words in a row, as plain letters: lines compare by these, so a misheard word does not hide a repeat."""
    w = [re.sub("[^a-z]", "", x.lower()) for x in words]
    return [" ".join(w[i:i + 3]) for i in range(len(w) - 2)]


def outline(work: Path, song: str):
    period, t0 = grid(work / song, SONGS[song]["bpm"])
    print(f"{song}: {60 / period:.2f} bpm, bar 0 at {t0:.2f} s")
    for i, l in enumerate(words_by_line(work / song, period, t0, 0, 160)):
        if l: print(f"  bar {i * 2:3d}: {' '.join(l[:3])} ({len(l)})")


def transcribe(y, sr, bpm):
    buf = io.BytesIO(); sf.write(buf, y, sr, format="WAV")
    b = uuid.uuid4().hex
    body = b"".join(f'--{b}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode() for k, v in
                    {"mode": "click", "bpm": bpm, "firstBeatSec": 0}.items())
    body += f'--{b}\r\nContent-Disposition: form-data; name="audio"; filename="a.wav"\r\nContent-Type: audio/wav\r\n\r\n'.encode() + buf.getvalue() + f"\r\n--{b}--\r\n".encode()
    req = urllib.request.Request(f"{HUM_URL}/transcribe", body, {"Content-Type": f"multipart/form-data; boundary={b}"})
    return json.loads(urllib.request.urlopen(req, timeout=300).read())["notes"]


def notes(work: Path):
    for song, s in SONGS.items():
        d = work / song
        period, t0 = grid(d, s["bpm"])
        y, sr = sf.read(d / "vocals.wav", dtype="float32")
        song_runs = Counter(runs([w for l in words_by_line(d, period, t0, 0, 160) for w in l]))
        out = []
        for type_, (bar, bars) in s["sections"].items():
            a = t0 + bar * 4 * period
            clip = y[int(a * sr):int((a + bars * 4 * period) * sr)]
            got = []
            for n in transcribe(clip, sr, 60 / period):
                start = round(n["onsetSec"] / period * 2) / 2
                end = max(start + 0.5, round(n["offsetSec"] / period * 2) / 2)
                if start < bars * 4 and not any(g["start"] == start for g in got):
                    got.append({"start": start, "duration": min(end, bars * 4) - start, "midi": int(round(n["midi"]))})
            lines = [runs(l) for l in words_by_line(d, period, t0, bar, bars)]
            lines = [l for l in lines if l]
            repeated = sum(sum(song_runs[r] > 1 for r in l) >= len(l) / 2 for l in lines) / len(lines)
            out.append({"type": type_, "bars": bars, "notes": got, "repeatedLines": round(repeated, 2)})
            print(f"{song:22s} {type_:10s} bar {bar:3d} {a:6.1f} s  {len(got):3d} notes  repeated lines {repeated:.2f}", flush=True)
        (d / "notes.json").write_text(json.dumps({"song": song, "group": s["group"], "sections": out}))


if __name__ == "__main__":
    cmd, work, *rest = sys.argv[1:]
    {"prepare": prepare, "outline": outline, "notes": notes}[cmd](Path(work), *rest)
