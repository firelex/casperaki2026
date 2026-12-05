"""The word check after singing (owner 2026-12-05: "Let's do the confidence score first"): SoulX now and then fumbles a
line, at random from take to take: "no-b-body", "count 't down" (count it down), "crossing off the the days", the
"sing" of "crossing" gone. Whisper (large-v3) is given the phrase's lyrics and scores how likely each word is for the
sung audio; a phrase whose least likely word falls under THRESHOLD is sung again, up to MAX_TRIES takes, and the take
whose least likely word scores highest is kept.

Measured on nine lines the owner judged by ear (tests/test_word_check.py): THRESHOLD catches 5 of the 6 broken lines and
passes 2 of the 3 fine ones; a higher one would flag a line-opening "and" in nearly every verse (0.33-0.45). The line
before a phrase is given to Whisper as its lead-in (<|startofprev|>), so a phrase's first word has context.
"""
from __future__ import annotations

import gc
from dataclasses import dataclass
from typing import Callable

import numpy as np

from . import paths

THRESHOLD = 0.1
MAX_TRIES = 4
WHISPER_SR = 16000


def phrase_text(notes) -> str:
    """A phrase's lyrics from its notes: syllables ending in "-" join the next ("No-" "bo-" "dy" -> "Nobody"); a held
    note ("-") carries no word."""
    words, cur = [], ""
    for x in notes:
        w = str(x["word"])
        if w == "-":
            continue
        cur += w[:-1] if w.endswith("-") else w
        if not w.endswith("-"):
            words.append(cur)
            cur = ""
    if cur:
        words.append(cur)
    if not words:
        raise ValueError("word_check: the phrase has no words")
    # As a sentence: the lyrics are stored in title case, and Whisper finds a capital mid-line word unlikely whatever
    # is sung ("Knows" 0.01). "I" and its contractions stay capital.
    def cased(k: int, w: str) -> str:
        low = w.lower()
        if low == "i" or low.startswith("i'"):
            return "I" + low[1:]
        return low[:1].upper() + low[1:] if k == 0 else low
    return " ".join(cased(k, w) for k, w in enumerate(words))


@dataclass
class Report:
    """How a phrase's word check went: its lyrics, the takes sung, and the kept take's least likely word."""
    text: str
    tries: int
    word: str
    lowest: float

    @property
    def clear(self) -> bool:
        return self.lowest >= THRESHOLD


def sung_until_clear(sing_once: Callable[[], np.ndarray], score: Callable[[np.ndarray], list[tuple[str, float]]],
                     text: str) -> tuple[np.ndarray, Report]:
    """The phrase sung until its least likely word scores THRESHOLD or more, at most MAX_TRIES takes; the take whose
    least likely word scored highest, and the report. A phrase still under THRESHOLD after the last take is kept (the
    best of them) and its report says so (not clear): the caller names it."""
    best: tuple[np.ndarray, str, float] | None = None
    for tries in range(1, MAX_TRIES + 1):
        audio = sing_once()
        word, lowest = min(score(audio), key=lambda w: w[1])
        if best is None or lowest > best[2]:
            best = (audio, word, lowest)
        if lowest >= THRESHOLD:
            break
    assert best is not None
    return best[0], Report(text=text, tries=tries, word=best[1], lowest=best[2])


def describe(reports: list[Report]) -> str:
    """For the Sing step's text: the phrases sung more than once, and those still under THRESHOLD after the last take
    (the best kept); "" when every phrase cleared on its first take."""
    again = [r for r in reports if r.tries > 1 and r.clear]
    unclear = [r for r in reports if not r.clear]
    out = ""
    if again:
        out += "; sung again: " + ", ".join(f'"{r.text}" ({r.tries} takes)' for r in again)
    if unclear:
        out += f"; still unclear after {MAX_TRIES} takes, the best kept: " + ", ".join(f'"{r.text}" ("{r.word}" {r.lowest:.2f})' for r in unclear)
    return out


class WordScorer:
    """Whisper large-v3 on the GPU (half precision), scoring given lyrics against sung audio."""

    def __init__(self, device):
        import torch
        from transformers import WhisperForConditionalGeneration, WhisperProcessor

        if not (paths.WHISPER_MODEL / "config.json").is_file():
            raise FileNotFoundError(f"Whisper weights missing: {paths.WHISPER_MODEL}")
        self.torch = torch
        self.device = device
        self.proc = WhisperProcessor.from_pretrained(str(paths.WHISPER_MODEL))
        self.model = WhisperForConditionalGeneration.from_pretrained(str(paths.WHISPER_MODEL), dtype=torch.float16).to(device).eval()
        tok = self.proc.tokenizer
        self.prefix = tok.convert_tokens_to_ids(["<|startoftranscript|>", "<|en|>", "<|transcribe|>", "<|notimestamps|>"])
        self.prev = tok.convert_tokens_to_ids("<|startofprev|>")

    def score(self, audio: np.ndarray, sr: int, text: str, lead: str | None = None) -> list[tuple[str, float]]:
        """Each word of `text` with how likely Whisper finds it for the audio (its tokens' probabilities multiplied),
        `lead` (the line before) given as context."""
        import librosa

        torch, tok = self.torch, self.proc.tokenizer
        x = librosa.resample(np.asarray(audio, dtype=np.float32), orig_sr=sr, target_sr=WHISPER_SR) if sr != WHISPER_SR else np.asarray(audio, dtype=np.float32)
        if not np.any(np.abs(x) > 1e-4):
            raise ValueError(f"word_check: the phrase \"{text}\" is silent")
        feats = self.proc(x, sampling_rate=WHISPER_SR, return_tensors="pt").input_features.to(self.device, torch.float16)
        ids = tok(" " + text, add_special_tokens=False).input_ids
        head = ([self.prev] + tok(" " + lead, add_special_tokens=False).input_ids if lead else []) + self.prefix
        dec = torch.tensor([head + ids], device=self.device)
        with torch.no_grad():
            lp = torch.log_softmax(self.model(input_features=feats, decoder_input_ids=dec[:, :-1]).logits.float(), -1)[0]
        token_lp = [lp[len(head) - 1 + i, t].item() for i, t in enumerate(ids)]
        words: list[tuple[str, float]] = []
        cur, acc = "", 0.0
        for t, p in zip(ids, token_lp):
            piece = tok.decode([t])
            if piece.startswith(" ") and cur:
                words.append((cur, float(np.exp(acc))))
                cur, acc = "", 0.0
            cur += piece.strip()
            acc += p
        words.append((cur, float(np.exp(acc))))
        return words

    def close(self):
        self.model = None
        gc.collect()
        self.torch.cuda.empty_cache()
