"""Rap word alignment (docs/superpowers/plans/2026-12-01-rap-fx.md, Task R1): the known rap lyrics of a section
force-aligned to its rap take, so each word gets its start and end (seconds from the section start, where the take
starts).

The letter recogniser is wav2vec2 trained for English speech recognition (facebook/wav2vec2-base-960h, as in
pipeline/add_singer.py): for every 20 ms of audio it gives the probability of each capital letter, the apostrophe,
the word separator "|" and a "nothing new" blank. Forced alignment (torchaudio.functional.forced_align, CTC) finds
the most likely way the known letters, in order, run through those frames; each word then spans the frames its letters
were given.

The lyrics as letters (lyric_words), a rule applied to each whitespace-separated token of a line:
- curly apostrophes (’ ‘) are apostrophes; thousands separators are joined ("1,000" is 1000);
- a token with a currency sign ("$100", "£5") or with digits against letters ("2nd", "90s", "2am") is refused, naming
  it: neither can be spelled reliably, so the lyric must be written out in words;
- symbols spoken as words become them first: "&" "and", "%" "percent", "@" "at", "+" "plus";
- accents are taken off (NFKD, combining marks dropped: "café" is CAFE);
- a token with no letter or digit (a dash, an ellipsis) is punctuation, not a word, and is dropped;
- a word's text is the token with its leading and trailing punctuation removed ("skipped!" is "skipped");
- inside a word, every run of digits is a whole number spelled in English words ("24" TWENTY FOUR, "1999" ONE THOUSAND
  NINE HUNDRED NINETY NINE: cardinal, never read as a year), and every character that is not a letter, a digit or an
  apostrophe splits the word into parts ("hip-hop" HIP HOP, "a.m" A M, "24/7" TWENTY FOUR SEVEN); the parts are
  aligned with the separator between them and the word spans them all;
- letters the recogniser does not know (not A to Z after the accents are off) are dropped from a part; a word left
  with no letter is refused (AlignmentRefused, naming it), as is a line with no word.

A take is refused for its section (AlignmentRefused; the stage names it and goes on with the other sections, no partial
alignment) when the take has too few frames for its letters (the path is impossible), a word was given no frame, or a
line's words were not heard: the mean, over the line's words, of each word's mean letter probability on its frames is
under MIN_LINE_SCORE (a line the voice swallowed is forced into frames that say something else, at a probability near
zero).

Params: {"stage": "rap_align", "sections": [{"segment", "audio": base64 WAV (any rate, mono or stereo), "lines":
[str, one per rap line]}]}. Result rap_align.json: {"sections": [{"segment", "words": [{"text", "line", "start_s",
"end_s", "score"}]}], "refused": [{"segment", "why"}]}, words in lyric order.
"""
from __future__ import annotations

import base64
import gc
import io
import json
import re
import unicodedata
from dataclasses import dataclass
from pathlib import Path

import numpy as np

LETTERS = "facebook/wav2vec2-base-960h"
SR = 16000
SEPARATOR = "|"
# A line whose words' mean letter probability is under this was not heard (calibrated 2026-12-01 on the owner's Casper
# Pop rap take: see the Task R1 report).
MIN_LINE_SCORE = 0.2
SYMBOLS = {"&": " and ", "%": " percent ", "@": " at ", "+": " plus "}

_ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
         "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"]
_TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]


class AlignmentRefused(Exception):
    """The take cannot be aligned to its lyrics; the message says why."""


@dataclass(frozen=True)
class Span:
    """One target letter's frames on the path: its index in the targets, [start, end) frames, mean probability."""
    token: int
    start: int
    end: int
    score: float


def spell_number(n: int) -> str:
    """A whole number from 0 to 999,999,999 in English words, lowercase ("two thousand twenty six")."""
    if n < 0 or n >= 1_000_000_000:
        raise ValueError(f"rap_align: cannot spell the number {n}: only 0 to 999999999 are spelled")
    if n < 20:
        return _ONES[n]
    if n < 100:
        return _TENS[n // 10] + ("" if n % 10 == 0 else " " + _ONES[n % 10])
    if n < 1000:
        return _ONES[n // 100] + " hundred" + ("" if n % 100 == 0 else " " + spell_number(n % 100))
    for size, name in ((1_000_000, "million"), (1000, "thousand")):
        if n >= size:
            return spell_number(n // size) + " " + name + ("" if n % size == 0 else " " + spell_number(n % size))
    raise AssertionError(n)


def _plain(text: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", text) if not unicodedata.combining(c))


def _parts(text: str) -> list[str]:
    """A word's parts as the recogniser's letters (see the module's rule)."""
    out = []
    for chunk in re.findall(r"\d+|[^\W\d_]+(?:'[^\W\d_]+)*'?|'[^\W\d_]+(?:'[^\W\d_]+)*'?", text):
        if chunk.isdigit():
            out += spell_number(int(chunk)).upper().split()
        else:
            letters = "".join(c for c in chunk.upper() if "A" <= c <= "Z" or c == "'").strip("'")
            if letters:
                out.append(letters)
    return out


def lyric_words(lines: list[str]) -> list[dict]:
    """The words of the lines in order: {"text", "line" (0-based), "parts" (the recogniser's letters)}."""
    words = []
    for li, line in enumerate(lines):
        n = 0
        for raw in line.replace("\u2019", "'").replace("\u2018", "'").split():
            # thousands separators joined ("1,000" is one thousand)
            joined = re.sub(r"(?<=\d),(?=\d{3}(?!\d))", "", raw)
            if any(unicodedata.category(c) == "Sc" for c in raw):
                raise AlignmentRefused(f'the word "{raw}" of line {li + 1} is an amount of money, which cannot be '
                                       f"spelled reliably (write it out in words)")
            if re.search(r"\d[^\W\d_]|[^\W\d_]\d", raw):
                raise AlignmentRefused(f'the word "{raw}" of line {li + 1} has digits against letters (an ordinal or '
                                       f"an abbreviation such as 2nd or 90s), which cannot be spelled reliably (write "
                                       f"it out in words)")
            spoken = joined
            for sym, said in SYMBOLS.items():
                spoken = spoken.replace(sym, said)
            if spoken == joined and not any(c.isalnum() for c in raw):
                continue
            text = re.sub(r"^[^\w&%@+]+|[^\w&%@+]+$", "", raw) or raw
            parts = [p for sub in spoken.split() for p in _parts(_plain(sub))]
            if not parts:
                raise AlignmentRefused(f'the word "{text}" of line {li + 1} has no letter the letter recogniser '
                                       f"knows (A to Z), so it cannot be lined up")
            words.append({"text": text, "line": li, "parts": parts})
            n += 1
        if n == 0:
            raise AlignmentRefused(f'line {li + 1} ("{line}") has no word to line up')
    return words


def _targets(words: list[dict], vocab: dict) -> tuple[list[int], list[int]]:
    """The target token ids (every part's letters, the separator between parts and words) and, for each target, the
    index of its word (-1 for a separator)."""
    ids, owner = [], []
    for wi, w in enumerate(words):
        for pi, part in enumerate(w["parts"]):
            if ids:
                ids.append(vocab[SEPARATOR])
                owner.append(-1)
            for ch in part:
                if ch not in vocab:
                    raise ValueError(f"rap_align: the letter recogniser has no token {ch!r} (word \"{w['text']}\")")
                ids.append(vocab[ch])
                owner.append(wi)
    return ids, owner


def words_from_spans(spans: list[Span], words: list[dict], frame_s: float) -> list[dict]:
    """Each word's start and end (seconds) and score (the mean probability of its letters on their frames), from the
    path's spans (one per target, in target order). A word with no span is refused."""
    owner = []
    for wi, w in enumerate(words):
        for pi, part in enumerate(w["parts"]):
            if owner:
                owner.append(-1)
            owner += [wi] * len(part)
    by_word: dict[int, list[Span]] = {}
    for s in spans:
        if not 0 <= s.token < len(owner):
            raise ValueError(f"rap_align: a span names target {s.token}, but there are {len(owner)} targets")
        if owner[s.token] >= 0:
            by_word.setdefault(owner[s.token], []).append(s)
    out = []
    for wi, w in enumerate(words):
        mine = by_word.get(wi)
        need = sum(len(p) for p in w["parts"])
        if not mine or len(mine) != need:
            raise AlignmentRefused(f'the word "{w["text"]}" of line {w["line"] + 1} was given no frames of the take')
        out.append({"text": w["text"], "line": w["line"], "start_s": mine[0].start * frame_s,
                    "end_s": mine[-1].end * frame_s, "score": float(np.mean([s.score for s in mine]))})
    return out


def check_lines(aligned: list[dict]) -> None:
    """Refuses the take when a line's words were not heard (their mean score under MIN_LINE_SCORE); the line is named
    by its number and its words."""
    for li in sorted({w["line"] for w in aligned}):
        mine = [w for w in aligned if w["line"] == li]
        mean = float(np.mean([w["score"] for w in mine]))
        if mean < MIN_LINE_SCORE:
            said = " ".join(w["text"] for w in mine)
            raise AlignmentRefused(f'line {li + 1} ("{said}") was not heard in the take (its words scored {mean:.3f} '
                                   f"on average, under {MIN_LINE_SCORE})")


def align(log_probs, words: list[dict], vocab: dict, blank: int, frame_s: float) -> list[dict]:
    """The words aligned to the take's letter log-probabilities (T x C torch tensor, one row per frame_s)."""
    import torch
    from torchaudio.functional import forced_align, merge_tokens

    ids, _ = _targets(words, vocab)
    repeats = sum(1 for a, b in zip(ids, ids[1:]) if a == b)
    frames = int(log_probs.shape[0])
    if frames < len(ids) + repeats:
        raise AlignmentRefused(f"the take is too short for its words: {frames} frames of {frame_s * 1000:.0f} ms for "
                               f"{len(ids) + repeats} letters and separators")
    lp = log_probs.detach().to(torch.float32).cpu().unsqueeze(0)
    targets = torch.tensor([ids], dtype=torch.int32)
    path, scores = forced_align(lp, targets, blank=blank)
    merged = merge_tokens(path[0], scores[0].exp())
    if len(merged) != len(ids):
        raise AlignmentRefused(f"the alignment path gave {len(merged)} letters for the {len(ids)} asked for")
    spans = [Span(token=i, start=int(m.start), end=int(m.end), score=float(m.score)) for i, m in enumerate(merged)]
    aligned = words_from_spans(spans, words, frame_s)
    check_lines(aligned)
    return aligned


def _recogniser():
    """The letter recogniser: (emit(mono 16 kHz audio) -> (T x C log-probabilities, seconds per frame), its vocabulary
    (token -> id), the blank's id, close() freeing the model and the GPU memory). On the GPU."""
    import torch
    from transformers import Wav2Vec2ForCTC, Wav2Vec2Processor

    if not torch.cuda.is_available():
        raise RuntimeError("rap_align: CUDA is not available")
    device = torch.device("cuda")
    proc = Wav2Vec2Processor.from_pretrained(LETTERS)
    model = Wav2Vec2ForCTC.from_pretrained(LETTERS).eval().to(device)
    vocab = proc.tokenizer.get_vocab()
    blank = proc.tokenizer.pad_token_id

    held = {"model": model}

    def emit(y16: np.ndarray):
        with torch.no_grad():
            x = proc(y16, sampling_rate=SR, return_tensors="pt").input_values.to(device)
            logits = held["model"](x).logits[0]
        lp = torch.log_softmax(logits.float(), dim=-1).cpu()
        return lp, len(y16) / SR / lp.shape[0]

    def close():
        held.clear()
        gc.collect()
        torch.cuda.empty_cache()

    return emit, vocab, blank, close


def _need(d: dict, keys, where: str) -> None:
    for k in keys:
        if k not in d:
            raise ValueError(f"rap_align: missing param {k!r} in {where}")


def run(params: dict, out_dir, job):
    sections = params.get("sections")
    if not isinstance(sections, list) or not sections:
        raise ValueError("rap_align: param 'sections' must be a non-empty list")
    seen = set()
    for si, sec in enumerate(sections):
        if not isinstance(sec, dict):
            raise ValueError(f"rap_align: sections[{si}] must be an object, got {type(sec).__name__}")
        _need(sec, ("segment", "audio", "lines"), f"sections[{si}]")
        if not isinstance(sec["segment"], str) or not sec["segment"]:
            raise ValueError(f"rap_align: sections[{si}].segment must be a non-empty string")
        if sec["segment"] in seen:
            raise ValueError(f"rap_align: the section {sec['segment']!r} is sent more than once")
        seen.add(sec["segment"])
        lines = sec["lines"]
        if not isinstance(lines, list) or not lines or not all(isinstance(x, str) and x.strip() for x in lines):
            raise ValueError(f"rap_align: param 'lines' of section {sec['segment']!r} must be a non-empty list of "
                             f"non-empty strings")

    emit, vocab, blank, close = _recogniser()
    try:
        done, refused = _align_sections(sections, emit, vocab, blank, job)
    finally:
        # the GPU is shared by every stage: the model goes as the job ends (as add_singer.py releases its models)
        close()
    path = Path(out_dir) / "rap_align.json"
    path.write_text(json.dumps({"sections": done, "refused": refused}, indent=2))
    return {"file": str(path), "kind": "json"}


def _align_sections(sections, emit, vocab, blank, job):
    import librosa
    import soundfile as sf

    done, refused = [], []
    for sec in sections:
        job.check_cancelled()
        segment, lines = sec["segment"], sec["lines"]
        try:
            y, sr = sf.read(io.BytesIO(base64.b64decode(sec["audio"], validate=True)), dtype="float32", always_2d=True)
        except Exception as e:
            raise ValueError(f"rap_align: the take of {segment!r} is not a readable WAV file: {e}") from e
        if len(y) == 0:
            raise ValueError(f"rap_align: the take of {segment!r} is empty")
        st = job.step(segment, f"{segment}: lining up {len(lines)} lines")
        mono = y.mean(axis=1)
        y16 = mono if sr == SR else librosa.resample(mono, orig_sr=sr, target_sr=SR)
        try:
            words = lyric_words(lines)
            log_probs, frame_s = emit(np.ascontiguousarray(y16, dtype=np.float32))
            aligned = align(log_probs, words, vocab, blank, frame_s)
        except AlignmentRefused as e:
            refused.append({"segment": segment, "why": str(e)})
            st.done(f"{segment}: refused, {e}", {"words": 0}, [])
            continue
        done.append({"segment": segment, "words": aligned})
        st.done(f"{segment}: {len(aligned)} words lined up", {"words": len(aligned)}, [])
    return done, refused
