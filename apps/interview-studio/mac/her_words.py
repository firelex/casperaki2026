"""Her words with their start and end times, from her voice track (faster-whisper small.en, word timestamps).

Usage: python her_words.py MARBOX.webm OUT.json      (run through uv with faster-whisper and soundfile)
"""
import json
import subprocess
import sys

import numpy as np
from faster_whisper import WhisperModel

src, out = sys.argv[1], sys.argv[2]
pcm = np.frombuffer(subprocess.run(["ffmpeg", "-v", "error", "-i", src, "-ac", "1", "-ar", "16000", "-f", "f32le", "-"],
                                   capture_output=True, check=True).stdout, np.float32)
model = WhisperModel("small.en", device="cpu", compute_type="int8")
segments, _ = model.transcribe(pcm, word_timestamps=True, vad_filter=False)
words = [{"word": w.word.strip(), "start": round(w.start, 2), "end": round(w.end, 2)} for s in segments for w in s.words]
json.dump(words, open(out, "w"), indent=1)
print(f"{len(words)} words, {words[0]['start'] if words else '-'} s to {words[-1]['end'] if words else '-'} s")
