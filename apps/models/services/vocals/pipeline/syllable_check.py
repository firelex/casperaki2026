"""The syllable check after singing (owner 2026-12-06: "nobody in the second line of the chorus is again no b body.
Did Whisper not catch this?"; "wav2vec2 may be the way forward"). SoulX now and then sings a word with a syllable too
many ("no-b-body", "coun-it"). Whisper misses it: it hears the word it is told to expect (word_check scored such a
"Nobody" 0.67-0.80). A phoneme recogniser (wav2vec2 fine-tuned to write down sounds, espeak's phoneme set) writes down
what was sung instead. The line's sounds are force-aligned to the audio (free audio allowed before and after), and each
word's syllables as written (its dictionary vowels) are compared with those heard in its stretch (the recogniser's
vowels, a run of vowels counting once). A word heard with more syllables than it is written with has the line sung
again once (soulx.Singer.sing: a gate of one retry, never a block, owner 2026-12-06).

It must hear the dry vocal, straight from SoulX (owner 2026-12-06: "The phoneme checker should always get the dry
vocals"): effects, tightening and stretching add artefacts it could read as syllables.

Measured on the lines the owner judged by ear (tests/test_syllable_check.py): it catches the four broken lines with a
syllable too many (Whisper's known miss among them) and passes the five fine ones (Whisper's false alarm among them).
Over 947 lines already sung it flagged 26 distinct ones; the owner heard nothing clearly wrong in the others, which
were cut from takes with voice conversion and tightening, not dry.
"""
from __future__ import annotations

import gc
import json

import numpy as np

from . import paths

SR = 16000  # the recogniser's rate
# Vowel starts for tightening: a line aligned with ALIGN_PAD_S either side (stopping LINE_GAP_S before the next line),
# FRAME_S a recogniser frame, EDGE_FRAMES at either end of the stretch never taken.
ALIGN_PAD_S, LINE_GAP_S, FRAME_S, EDGE_FRAMES = 0.4, 0.05, 0.02, 2
EXTRA_SCORE = 0.0  # how a word with a syllable too many scores, next to Whisper's word likelihoods (word_check)

# The dictionary's sounds (ARPAbet, as the notes carry them) in espeak's symbols, which the recogniser writes.
IPA = dict(AA="ɑː", AE="æ", AH0="ə", AH="ʌ", AO="ɔː", AW="aʊ", AY="aɪ", EH="ɛ", ER0="ɚ", ER="ɜː", EY="eɪ", IH="ɪ", IY="iː",
           OW="oʊ", OY="ɔɪ", UH="ʊ", UW="uː", B="b", CH="tʃ", D="d", DH="ð", F="f", G="ɡ", HH="h", JH="dʒ", K="k", L="l",
           M="m", N="n", NG="ŋ", P="p", R="ɹ", S="s", SH="ʃ", T="t", TH="θ", V="v", W="w", Y="j", Z="z", ZH="ʒ")
VOWEL_LETTERS = set("aeiouɑæəʌɔɛɚɜɪʊɐᵻøœɒɤɯyʏ")


def ipa(phone: str) -> str:
    p = phone.upper()
    if p in IPA:
        return IPA[p]
    base = p.rstrip("012")
    if base not in IPA:
        raise ValueError(f"syllable check: no espeak symbol for the sound {phone!r}")
    return IPA[base]


def is_vowel(symbol: str) -> bool:
    return symbol[0] in VOWEL_LETTERS


def written_syllables(phones) -> int:
    """A word's syllables as written: its dictionary vowels."""
    return sum(is_vowel(ipa(p)) for p in phones)


def heard_syllables(symbols) -> int:
    """Syllables heard: vowels, a run of them counting once (a held or gliding vowel is often read as two)."""
    return sum(1 for i, s in enumerate(symbols) if is_vowel(s) and (i == 0 or not is_vowel(symbols[i - 1])))


def phrase_words(phrase) -> list[tuple[str, list[str]]]:
    """A sung line's words and their sounds from its SoulX score (soulx.phrases): a word over several notes is given
    whole on each (type 3 after the first) and counted once; a final "s" sung as its own note ("en_S") goes with the
    word before it; the words' names come from the line's text."""
    sounds: list[list[str]] = []
    for ph, ty in zip(phrase["phoneme"], phrase["type"]):
        if ph == "<SP>" or ty == 3:
            continue
        if not ph.startswith("en_"):
            raise ValueError(f"syllable check: a score sound {ph!r} is not English")
        if ph == "en_S" and sounds:
            sounds[-1].append("S")
            continue
        sounds.append(ph[3:].split("-"))
    names = phrase["text"].split()
    if len(names) != len(sounds):
        raise ValueError(f"syllable check: {len(sounds)} words in the score, {len(names)} in the text ({phrase['text']!r})")
    return list(zip(names, sounds))


class SyllableChecker:
    """The recogniser on the GPU; extra_syllables per sung line."""

    def __init__(self, device):
        import torch
        from transformers import Wav2Vec2FeatureExtractor, Wav2Vec2ForCTC

        self.torch, self.device = torch, device
        self.features = Wav2Vec2FeatureExtractor.from_pretrained(str(paths.PHONEME_MODEL))
        self.model = Wav2Vec2ForCTC.from_pretrained(str(paths.PHONEME_MODEL)).to(device).eval().half()
        self.vocab = json.loads((paths.PHONEME_MODEL / "vocab.json").read_text())
        self.symbols = {v: k for k, v in self.vocab.items()}
        self.blank = self.vocab["<pad>"]

    def _logprobs(self, audio16: np.ndarray) -> np.ndarray:
        with self.torch.no_grad():
            v = self.features(audio16, sampling_rate=SR, return_tensors="pt").input_values.to(self.device).half()
            return self.torch.log_softmax(self.model(v).logits[0].float(), -1).cpu().numpy()

    def _align(self, lp: np.ndarray, tokens: list[int]) -> list[int]:
        """The best CTC path of tokens through the frames, any frames before and after it free (read as their likeliest
        symbol). Per frame: -1 free, else the index of the token it belongs to (a blank goes to the token before it,
        or the first)."""
        T = len(lp)
        ext = [self.blank]
        for t in tokens:
            ext += [t, self.blank]
        S, NEG = len(ext), -1e18
        best, E = lp.max(1), lp[:, ext]
        # states: 0 free before, 1..S the CTC path (ext), S + 1 free after
        D = np.full((T, S + 2), NEG)
        P = np.zeros((T, S + 2), dtype=np.int64)
        D[0, 0], D[0, 1], D[0, 2] = best[0], E[0, 0], E[0, 1]
        idx = np.arange(1, S + 1)
        can_skip = np.array([s >= 3 and ext[s - 1] != self.blank and ext[s - 3] != ext[s - 1] for s in idx])
        for t in range(1, T):
            pr = D[t - 1]
            D[t, 0] = pr[0] + best[t]
            stay = pr[1:S + 1]
            step = np.concatenate([[pr[0]], pr[1:S]])  # from the state before (state 1 from free-before)
            skip = np.where(can_skip, np.concatenate([[NEG, NEG], pr[1:S - 1]]), NEG)
            skip[1] = pr[0]  # state 2 (the first token) straight from free-before
            c = np.stack([stay, step, skip])
            k = c.argmax(0)
            D[t, 1:S + 1] = c.max(0) + E[t]
            P[t, 1:S + 1] = np.where(k == 0, idx, np.where(k == 1, idx - 1, idx - 2))
            P[t, 2] = 0 if k[1] == 2 else P[t, 2]
            ends = [(pr[S + 1], S + 1), (pr[S], S), (pr[S - 1], S - 1)]
            v, p = max(ends)
            D[t, S + 1], P[t, S + 1] = v + best[t], p
        s = max((S + 1, S, S - 1), key=lambda q: D[T - 1, q])
        path = [0] * T
        for t in range(T - 1, -1, -1):
            path[t] = s
            s = int(P[t, s])
        out = []
        for s in path:
            if s == 0 or s == S + 1:
                out.append(-1)
            else:
                i = s - 1  # index in ext: odd = a token, even = a blank
                out.append(max(0, (i - 1) // 2 if i % 2 else i // 2 - 1))
        return out

    def extra_syllables(self, audio: np.ndarray, sr: int, words) -> list[tuple[str, int, int]]:
        """[(word, syllables written, syllables heard)] for a dry sung line; words: [(word, [ARPAbet sounds])]."""
        import librosa

        if not words:
            raise ValueError("syllable check: the line has no words")
        x = np.asarray(audio, dtype=np.float32)
        if x.ndim != 1:
            raise ValueError(f"syllable check: the line must be mono, got shape {x.shape}")
        x16 = librosa.resample(x, orig_sr=sr, target_sr=SR) if sr != SR else x
        lp = self._logprobs(x16)
        tokens, word_of = [], []
        for k, (_, phones) in enumerate(words):
            for p in phones:
                tokens.append(self.vocab[ipa(p)])
                word_of.append(k)
        frame_token = self._align(lp, tokens)
        likeliest = lp.argmax(1)
        heard: list[list[str]] = [[] for _ in words]
        prev, prev_word = None, None
        for t, tok in enumerate(frame_token):
            w = word_of[tok] if tok >= 0 else None
            a = int(likeliest[t])
            if w is not None and (a != prev or w != prev_word) and a != self.blank:
                heard[w].append(self.symbols[a])
            prev, prev_word = (a if w is not None else None), w
        return [(name, written_syllables(phones), heard_syllables(heard[k])) for k, (name, phones) in enumerate(words)]

    def vowel_starts(self, audio: np.ndarray, sr: int, notes: list[dict], bpm: float, *,
                     beats_per_bar: int) -> list[float | None]:
        """Where each note's vowel is heard (seconds in `audio`, a section sung from its start), notes sorted by start;
        None where it is not. notes: [{"start", "duration" (beats), "phonemes"}]; beats_per_bar: the song's metre.
        Each sung line (soulx.phrase_groups)
        is aligned on its own, from ALIGN_PAD_S before its first note to ALIGN_PAD_S after its last (never into the
        next line); a vowel at the very edge of that stretch is not taken (the aligner parks what it cannot place
        there). The recogniser's frames are FRAME_S long: tightening places the start exactly by pitch near it."""
        import librosa

        from .soulx import phrase_groups

        x = np.asarray(audio, dtype=np.float32)
        if x.ndim != 1:
            raise ValueError(f"vowel starts: the take must be mono, got shape {x.shape}")
        beat = 60.0 / float(bpm)
        ns = sorted(notes, key=lambda n: float(n["start"]))
        position = {id(n): i for i, n in enumerate(ns)}
        out: list[float | None] = [None] * len(ns)
        groups = phrase_groups(ns, beats_per_bar=beats_per_bar)
        for gi, g in enumerate(groups):
            a0 = max(0.0, float(g[0]["start"]) * beat - ALIGN_PAD_S)
            a1 = (float(g[-1]["start"]) + float(g[-1]["duration"])) * beat + ALIGN_PAD_S
            if gi + 1 < len(groups):
                a1 = min(a1, float(groups[gi + 1][0]["start"]) * beat - LINE_GAP_S)
            a1 = min(a1, len(x) / sr)
            seg = x[int(a0 * sr):int(a1 * sr)]
            lp = self._logprobs(librosa.resample(seg, orig_sr=sr, target_sr=SR) if sr != SR else seg)
            tokens, vowel_of = [], {}
            for k, n in enumerate(g):
                if not n.get("phonemes"):
                    raise ValueError(f"vowel starts: the note at beat {n['start']:g} has no phonemes")
                for ph in n["phonemes"]:
                    sym = ipa(ph)
                    if is_vowel(sym) and k not in vowel_of:
                        vowel_of[k] = len(tokens)
                    tokens.append(self.vocab[sym])
            first: dict[int, int] = {}
            for f, tok in enumerate(self._align(lp, tokens)):
                if tok >= 0 and tok not in first:
                    first[tok] = f
            for k, n in enumerate(g):
                f = first.get(vowel_of.get(k, -1))
                if f is None or f <= EDGE_FRAMES or f >= len(lp) - 1 - EDGE_FRAMES:
                    continue
                out[position[id(n)]] = a0 + f * FRAME_S
        return out

    def scores(self, audio: np.ndarray, sr: int, phrase) -> list[tuple[str, float]]:
        """As word_check scores: a word sung with a syllable too many scores EXTRA_SCORE (the line is sung again)."""
        return [(f"{w} (a syllable too many)", EXTRA_SCORE)
                for w, written, heard in self.extra_syllables(audio, sr, phrase_words(phrase)) if heard > written]

    def close(self):
        del self.model
        gc.collect()
        if self.torch.cuda.is_available():
            self.torch.cuda.empty_cache()
