"""Record every sentence of Casperaki's piano-school voice (Kokoro, one voice) as MP3 files (48 kb/s mono: every
browser plays them, iPad Safari included).

Input: JSON lines {"file": "<hash>.mp3", "text": "..."} from apps/web/scripts/piano-voice-texts.ts.
Usage: python record_lines.py --voice af_heart --lines texts.jsonl --out ../../../web/public/schools/piano/voice
Files already there are kept (their names are the hash of their words); two sentences with one file name is an error.
"""
import argparse
import json
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import soundfile as sf

from say import SAMPLE_RATE, make_pipeline, render


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--voice", required=True)
    parser.add_argument("--lines", required=True)
    parser.add_argument("--out", required=True)
    args = parser.parse_args()

    entries = [json.loads(l) for l in Path(args.lines).read_text().splitlines() if l.strip()]
    seen: dict[str, str] = {}
    for e in entries:
        if e["file"] in seen and seen[e["file"]] != e["text"]:
            raise ValueError(f"two sentences share the file {e['file']}: {seen[e['file']]!r} and {e['text']!r}")
        seen[e["file"]] = e["text"]

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    todo = [e for e in entries if not (out / e["file"]).exists()]
    print(f"{len(entries)} sentences, {len(todo)} to record", file=sys.stderr)
    pipeline = make_pipeline(args.voice)
    start = time.perf_counter()
    for i, e in enumerate(todo):
        audio = render(pipeline, args.voice, e["text"])
        with tempfile.NamedTemporaryFile(suffix=".wav") as wav:
            sf.write(wav.name, audio, SAMPLE_RATE, subtype="PCM_16")
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", wav.name, "-ac", "1", "-b:a", "48k", str(out / e["file"])], check=True)
        if i % 100 == 0:
            print(f"{i}/{len(todo)} {e['text']!r}", file=sys.stderr)
    print(f"recorded {len(todo)} in {time.perf_counter() - start:.1f} s", file=sys.stderr)


if __name__ == "__main__":
    main()
