"""SoulX-Singer sings a section from its notes and phonemes (score control), in the voice of the owner's approved demo
(`yue2_female_dry2`, a dry female voice prompt kept in this service's voices/ folder: paths.VOICE_AUDIO / VOICE_META).

Ported from apps/models/ace-vocal-tests/soulx_sing.py (shared tree): the phrasing of the removed brain score builder
(a phrase per 4-bar lyric line, split at a rest of a beat or more, a short breath rest before each phrase). The service
does no g2p: every note carries the lane's Vocaloid phonemes (lowercase, stress digits), written for SoulX as
"en_" + the phonemes upper-cased and joined with "-". SoulX sings the lane's notes at their own pitch.
The SoulX repo (pipeline.paths.SOULX_REPO) must be on sys.path (the adapter's load() puts it there).
"""
from __future__ import annotations

import gc
import json

import numpy as np
import torch

from . import paths, syllable_check, word_check
from . import render_phrase as rp

LINE_BARS, SPLIT_REST_BEATS, LEAD_REST_SEC, MIN_REST_SEC = 4, 1.0, 0.25, 0.02
TAIL_S = 2.0  # room after the section for a last phrase's release
# A phrase's last note is sung up to CODA_BEATS longer, into the rest after it (keeping BREATH_BEATS before the next
# phrase or the section's end): given only the written length, SoulX swallowed final consonants ("walls", "stones":
# 27-28 dB under the vowel; extended, 13 and 22 dB; owner's idea, 2026-11-25). Only what SoulX is given changes.
CODA_BEATS, BREATH_BEATS = 1.0, 0.5
SIB_TAIL_S = 0.3  # a line ending in "s": kept clear before the next line for its "s" (0.3: 5 of 5 test takes kept it; 0.15:
# 3 of 5, the coda longer and the "s" sung later again; no coda: "shots" too short, owner 2026-12-12)
# SoulX sings every line after WARM_UP_S of rest (owner 2026-12-06: "sometimes the first syllable is rushed ... if we
# give it more time, whether it would get better"); what the song has no room for is cut off once sung, with a
# WARM_UP_FADE_S fade-in inside the line's own lead rest.
WARM_UP_S, WARM_UP_FADE_S = 1.0, 0.005
# A phrase's last word ending in "s" or "z" sings its final SIBILANT_S as a note of its own, an unvoiced "s": inside the
# word SoulX swallowed it ("stones": 22 dB under the vowel even with the longer note; its own "s" note: 9 dB; its own
# "z" note did not help).
SIBILANT_S = 0.12
# A long note whose word ends in a stop, sung straight into a word starting with a vowel, lost its stop ("all week"
# into "And": no closure before the k, owner 2026-12-06). It ends STOP_BREAK_S early, at the song's tempo, a rest
# giving the closure its silence (A/B on "Nobody knows": 80 and 150 ms both fixed it, 80 ms "maybe a bit better").
STOP_BREAK_S = 0.08
STOP_BREAK_MIN_BEATS = 1.0
STOPS = ("K", "T", "P", "B", "D", "G")
# How a phrase ends (its release, and its last note compressed before a close next phrase) and the slower singing:
# pipeline.render_phrase.


def _end(n) -> float:
    return float(n["start"]) + float(n["duration"]) if "duration" in n else float(n["end"])


def same_note_runs(notes) -> list[list[int]]:
    """The notes (sorted by "start"; each with "start", "duration" or "end" (beats), "midi", "word") as SoulX is given
    them, as runs of indexes: a note going on with the word before it (that word's syllable ends in "-", or the note
    is held, "-") at the same pitch, straight on (starting no later than the run's end), joins that note's run and is
    sung as one longer note with it (phrases). The one rule of song-schema's sungLines (sung-lines.ts)."""
    runs: list[list[int]] = []
    open_word, run_end = False, 0.0  # the last sung syllable ("Head-") goes on into the next note
    for i, n in enumerate(notes):
        word = n["word"]
        prev = notes[i - 1] if i else None
        if (prev is not None and (open_word or word == "-") and int(n["midi"]) == int(prev["midi"])
                and float(n["start"]) <= run_end + 1e-9):
            runs[-1].append(i)
            run_end = max(run_end, _end(n))
        else:
            runs.append([i])
            run_end = _end(n)
        if word != "-":
            open_word = word.endswith("-")
    return runs


def phrase_groups(notes, *, beats_per_bar: int) -> list[list[dict]]:
    """The notes (sorted by "start"; each with "start", "duration" (beats), "midi", "word") split into the phrases SoulX
    sings one at a time, the sung lines: a phrase per LINE_BARS-bar lyric line (bars of beats_per_bar beats, the
    song's metre: 16 beats in common time, 12 in three-four and six-eight), split again at a rest of
    SPLIT_REST_BEATS or more, a note sung as one with the note before it (same_note_runs) never starting one: a run
    goes by its first note's start and its last end. The rule of song-schema's sungLines (sung-lines.ts), both
    pinned by the table packages/song-schema/test/fixtures/sung-lines.json."""
    runs = same_note_runs(notes)
    heads = [{"start": float(notes[r[0]]["start"]), "end": max(_end(notes[i]) for i in r)} for r in runs]
    return [[notes[i] for k in g for i in runs[k]] for g in _timing_groups(heads, beats_per_bar)]


# A pickup into the next LINE_BARS block (owner 2026-12-13: "I'd" before "Bring my teddy" was sung as a line of its own)
# is sung with the line it leads into, as the lyric lines take it: the notes starting in the block's last PICKUP_BEATS,
# each at most PICKUP_NOTE long and running into the next note with less than PICKUP_GAP of rest, when the next block's
# first note starts within PICKUP_LEAD of the block line. song-schema sung-ends.ts has the same constants.
PICKUP_BEATS, PICKUP_NOTE, PICKUP_GAP, PICKUP_LEAD = 2.0, 1.0, 0.5, 1.0


def _timing_groups(notes, beats_per_bar: int) -> list[list[int]]:
    """The notes (sorted by "start", each with "start" and "duration" or "end" in beats), as indexes: a group per
    LINE_BARS-bar block (bars of beats_per_bar beats), a pickup into the next block going with it (PICKUP_*; never the
    whole of its block), split again at a rest of SPLIT_REST_BEATS or more. The rule of song-schema's timingGroups
    (sung-ends.ts)."""
    if beats_per_bar not in (3, 4):
        raise ValueError(f"soulx: beats_per_bar must be 3 or 4, got {beats_per_bar!r}")
    eps = 1e-9
    span = LINE_BARS * beats_per_bar
    starts = [float(n["start"]) for n in notes]
    ends = [_end(n) for n in notes]
    # int() rounds towards zero: a pickup before the section (start in [-bar, 0), song-schema pickup.ts) is in block 0.
    block = [int(int(s / beats_per_bar + eps) // LINE_BARS) for s in starts]
    for i in range(len(notes) - 2, -1, -1):
        if block[i + 1] <= block[i] or starts[i + 1] - block[i + 1] * span > PICKUP_LEAD + eps:
            continue
        block_end = (block[i] + 1) * span
        first = i + 1
        k = i
        while k >= 0 and block[k] == block[i] and starts[k] >= block_end - PICKUP_BEATS - eps:
            if ends[k] - starts[k] > PICKUP_NOTE + eps or starts[k + 1] - ends[k] >= PICKUP_GAP - eps:
                break
            first = k
            k -= 1
        if first > i or first == 0 or block[first - 1] != block[i]:
            continue
        for k in range(first, i + 1):
            block[k] = block[i + 1]
    groups: list[list[int]] = []
    for i in range(len(notes)):
        if i == 0 or block[i] != block[i - 1] or starts[i] - min(ends[i - 1], starts[i]) >= SPLIT_REST_BEATS:
            groups.append([])
        groups[-1].append(i)
    return groups


def _sung_until(written_end: float, section_beats: float, rest_after, clear: float = 0.0) -> float:
    """Where a section's last phrase may be sung until: its coda runs on past the bar line into the next section too
    (owner, 2026-11-27: "space", an eighth on the bridge's last beat, was cut off there), keeping BREATH_BEATS (and
    `clear` beats more: a line ending in "s", SIB_TAIL_S) before the next section's first sung note, `rest_after` beats
    after the section end (None: nothing is sung after)."""
    written_end = min(written_end, section_beats)  # a note is written no further than the bar line
    nxt = section_beats + (rest_after if rest_after is not None else CODA_BEATS + BREATH_BEATS)
    return written_end + max(0.0, min(CODA_BEATS, nxt - BREATH_BEATS - clear - written_end))


def tail_beats(notes, section_beats, rest_after) -> float:
    """How far past the section end its singing goes (the take is kept that long)."""
    written_end = max(float(n["start"]) + float(n["duration"]) for n in notes)
    return max(0.0, _sung_until(written_end, float(section_beats), rest_after) - float(section_beats))


def phrases(notes, bpm, section_beats, *, beats_per_bar: int, rest_after=None, section: str = "section", song_bpm=None):
    """SoulX score phrases: [{"start" (seconds from the section start), "phoneme", "duration" (s), "pitch" (MIDI,
    0 for a rest), "type" (1 rest, 2 note), "notes" (the indexes in `notes` of the notes the phrase sings)}]. notes: [{"start", "duration" (beats), "midi", "phonemes"}]; beats_per_bar: the song's metre (phrase_groups); rest_after:
    beats from the section end to the next section's first sung note (None: nothing is sung after); song_bpm: the
    song's tempo when the phrases are laid out at another (a line sung at its own tempo), None when bpm is it."""
    beat_s = 60.0 / float(bpm)
    stop_break = STOP_BREAK_S * float(bpm if song_bpm is None else song_bpm) / 60.0  # in beats
    ns = []
    for src, n in sorted(enumerate(notes), key=lambda t: t[1]["start"]):
        if not n.get("phonemes"):
            raise ValueError(f"{section}: the note at beat {n['start']:g} has no phonemes")
        start = float(n["start"])
        ns.append({"start": start, "end": start + float(n["duration"]), "beats": float(n["duration"]), "word": str(n.get("word", "")),
                   "midi": int(n["midi"]), "phones": "en_" + "-".join(p.upper() for p in n["phonemes"]), "src": [src]})
    # A word over several notes is given whole on each of them, its first note a note (type 2) and the rest its
    # continuation (type 3), as in SoulX's own scores (example/audio/en_target.json: "beautiful" on two notes as
    # en_B-Y-UW1-T-AH0-F-AH0-L twice, types 2 and 3). A syllable by itself ("Head-" as HH-EH1, "phones" as
    # D-F-OW2-N-Z) is nothing SoulX was trained on, and it mispronounced them (owner, 2026-11-27). A note continues
    # the word before it when that word's syllable ends in "-" or the note is held ("-").
    words: list[list[dict]] = []
    open_word = False  # the last sung syllable ("Head-") goes on into the next note
    for x in ns:
        if words and (open_word or x["word"] == "-"):
            words[-1].append(x)
        else:
            words.append([x])
        if x["word"] != "-":
            open_word = x["word"].endswith("-")
    for wi, w in enumerate(words):
        phones = [p for x in w if x["word"] != "-" for p in x["phones"][3:].split("-")]
        for k, x in enumerate(w):
            x["phones"] = "en_" + "-".join(phones)
            x["type"] = 2 if k == 0 else 3
            x["wid"] = wi
    # A word going on at the same pitch, straight on, is one longer note (owner 2026-12-06: "Li-" a beat and "ving" on
    # the same pitch came out "living ving" in two takes: SoulX sang the whole word on the first note and its end again
    # on the continuation). A rest inside the word keeps its notes apart.
    # The runs are same_note_runs, the rule the sung lines are grouped by (phrase_groups).
    merged: list[dict] = []
    for run in same_note_runs(ns):
        p = ns[run[0]]
        for x in (ns[i] for i in run[1:]):
            if x["wid"] != p["wid"]:
                raise RuntimeError(f"{section}: the note at beat {x['start']:g} runs on from another word")
            p["end"] = max(p["end"], x["end"])
            p["beats"] += x["beats"]
            p["src"] = p["src"] + x["src"]
            if x["word"] != "-":
                p["word"] = (p["word"][:-1] if p["word"].endswith("-") else p["word"]) + x["word"]
        merged.append(p)
    ns = merged
    groups = [[ns[i] for i in g] for g in _timing_groups(ns, beats_per_bar)]
    for g in groups:
        g[0]["type"] = 2  # a phrase starts on a note of its own
    # Inside a word every note is sung up to the next one: a rest inside a word ("Ma- . ri-gold" in Marigold Static's
    # chorus) was sung as a gap (owner, 2026-11-25). A syllable that does not end its word is written with a "-"
    # ("Ma-"), a held note is "-" (it carries on the syllable before it). Between words the notes are sung as long as
    # they are written, rests and all (owner, 2026-11-27: the rhythms are made to fit the words now, so no lengthening).
    for g in groups:
        for a, b in zip(g, g[1:]):
            if a["word"].endswith("-") or b["word"] == "-":
                a["end"] = max(a["end"], b["start"])
    for g in groups:
        for a, b in zip(g, g[1:]):
            first = b["phones"][3:].split("-")[0]
            if (b.get("wid") != a.get("wid") and b["word"] != "-" and a["end"] >= b["start"]
                    and b["start"] - a["start"] >= STOP_BREAK_MIN_BEATS and a["phones"][3:].split("-")[-1] in STOPS
                    and first[-1:].isdigit()):
                a["end"] = b["start"] - stop_break
    sib_beats = SIBILANT_S / beat_s
    sib_tail = SIB_TAIL_S * float(bpm if song_bpm is None else song_bpm) / 60.0  # in beats, at the song's tempo
    limit = float(section_beats)
    for gi, g in enumerate(groups):
        last = g[-1]
        phones = last["phones"][3:].split("-")
        ends_in_s = len(phones) > 1 and phones[-1] in ("S", "Z") and last["end"] - last["start"] >= 2 * sib_beats
        # A line ending in "s" keeps SIB_TAIL_S more clear before the next line: SoulX's "s" runs on past its note, and
        # the line stops where it ends (Singer.sing). Without a coda "shots" (a quarter, If I was boss) was short; with a
        # full one its "ts" ran into the next line (owner 2026-12-12).
        if gi + 1 < len(groups):
            room = groups[gi + 1][0]["start"] - last["end"] - BREATH_BEATS - (sib_tail if ends_in_s else 0.0)
            if room > 0:
                last["end"] += min(CODA_BEATS, room)
        else:
            # the next section's first note keeps the same clear room after a final "s" (owner 2026-12-13: "face", the
            # last word of verse2 with the chorus on the next downbeat, lost its "s")
            last["end"] = _sung_until(last["end"], float(section_beats), rest_after, sib_tail if ends_in_s and rest_after is not None else 0.0)
            limit = max(limit, last["end"])
        end = last["end"]
        if ends_in_s:
            for x in g:
                if x["wid"] == last["wid"]:
                    x["phones"] = "en_" + "-".join(phones[:-1])
            last["end"] = end - sib_beats
            g.append({"start": end - sib_beats, "end": end, "midi": last["midi"], "phones": "en_S",
                      "type": 2, "wid": -1})
    out, prev_end = [], 0.0
    for gi, g in enumerate(groups):
        first = g[0]["start"] * beat_s
        lead = min(LEAD_REST_SEC, first - prev_end)
        ph, du, pi, ty = [], [], [], []
        if lead >= MIN_REST_SEC:
            ph.append("<SP>"); du.append(lead); pi.append(0); ty.append(1)
        end = first
        for i, n in enumerate(g):
            s = n["start"] * beat_s
            gap = s - end
            if gap >= MIN_REST_SEC:
                ph.append("<SP>"); du.append(gap); pi.append(0); ty.append(1)
            elif gap > 0 and du:
                du[-1] += gap
            nxt = g[i + 1]["start"] if i + 1 < len(g) else float("inf")
            nxt_group = groups[gi + 1][0]["start"] if gi + 1 < len(groups) else float("inf")
            e = min(n["end"], nxt, limit, nxt_group)
            if e <= n["start"]:
                raise ValueError(f"{section}: the note at beat {n['start']:g} has no length inside the section")
            ph.append(n["phones"]); du.append((e - n["start"]) * beat_s); pi.append(n["midi"]); ty.append(n["type"])
            end = e * beat_s
        out.append({"start": first - (lead if lead >= MIN_REST_SEC else 0), "phoneme": ph, "duration": du,
                    "pitch": pi, "type": ty, "text": word_check.phrase_text([x for x in g if "word" in x]),
                    "beats": [x["beats"] for x in g if "beats" in x], "notes": [i for x in g for i in x.get("src", [])]})
        prev_end = end
    return out



SPLICE_FADE_S = 0.02  # the crossfade at a cut between a kept part and the newly sung rest of its line
SPLICE_WINDOW_S = 0.01  # the loudness window a cut's quietest point is found with


def _quietest(level: np.ndarray, lo: int, hi: int, fade: int) -> int:
    """The quietest sample of `level` (smoothed) in [lo, hi], kept half a fade inside so the crossfade stays in it."""
    a, b = lo + fade // 2, hi - fade // 2
    if b <= a:
        return (lo + hi) // 2
    return a + int(np.argmin(level[a:b + 1]))


def splice_part(new: np.ndarray, new_i0: int, old: np.ndarray, old_i0: int, cut_before, cut_after, sr: int) -> tuple[np.ndarray, int]:
    """A sung line with one part kept as recorded (owner 2026-12-13): `new` (placed at section sample new_i0) everywhere
    but between the cuts, where `old` (placed at old_i0) plays. A cut is a (from, to) zone of section samples, the rest
    around the part, or None (the line's own start or end); each falls on the quietest point of the two recordings in its
    zone, with a SPLICE_FADE_S crossfade. Returns the line's audio and where it starts."""
    lo = min(new_i0, old_i0)
    hi = max(new_i0 + len(new), old_i0 + len(old))
    n = np.zeros(hi - lo, dtype=np.float32)
    o = np.zeros(hi - lo, dtype=np.float32)
    n[new_i0 - lo:new_i0 - lo + len(new)] = new
    o[old_i0 - lo:old_i0 - lo + len(old)] = old
    win = max(1, int(SPLICE_WINDOW_S * sr))
    level = np.convolve(np.abs(n) + np.abs(o), np.ones(win, dtype=np.float32) / win, mode="same")
    fade = max(2, int(SPLICE_FADE_S * sr))
    w = np.zeros(hi - lo, dtype=np.float32)  # the kept recording's weight

    def cut_at(zone) -> int:
        z0, z1 = max(0, zone[0] - lo), min(hi - lo - 1, zone[1] - lo)
        if z1 <= z0:
            raise ValueError(f"splice_part: the cut zone {zone} lies outside the line (samples {lo} to {hi})")
        return _quietest(level, z0, z1, fade)

    a = 0 if cut_before is None else cut_at(cut_before)
    b = hi - lo if cut_after is None else cut_at(cut_after)
    if b <= a:
        raise ValueError(f"splice_part: the kept part's cuts are out of order ({cut_before} then {cut_after})")
    w[a:b] = 1.0
    ramp = np.linspace(0.0, 1.0, fade, dtype=np.float32)
    if cut_before is not None:
        s0 = max(0, a - fade // 2)
        w[s0:s0 + fade] = ramp[: len(w[s0:s0 + fade])]
    if cut_after is not None:
        s1 = max(0, b - fade // 2)
        w[s1:s1 + fade] = ramp[::-1][: len(w[s1:s1 + fade])]
    return n * (1.0 - w) + o * w, lo


class Singer:
    def __init__(self, device: torch.device, voice_audio, voice_meta):
        """voice_audio / voice_meta: the singer's voice reference and its description (SoulX's prompt format)."""
        from . import soulx_compat

        soulx_compat.install()
        from soulxsinger.models.soulxsinger import SoulXSinger
        from soulxsinger.utils.data_processor import DataProcessor
        from soulxsinger.utils.file_utils import load_config

        repo = paths.SOULX_REPO
        if not paths.SOULX_SINGER_MODEL.is_file():
            raise FileNotFoundError(f"SoulX-Singer weights missing: {paths.SOULX_SINGER_MODEL}")
        self.config = load_config(str(repo / "soulxsinger" / "config" / "soulxsinger.yaml"))
        self.sr = int(self.config.audio.sample_rate)
        model = SoulXSinger(self.config).to(device)
        ckpt = torch.load(str(paths.SOULX_SINGER_MODEL), weights_only=False, map_location="cpu")
        model.load_state_dict(ckpt["state_dict"], strict=True)
        self.model = model.eval()
        self.dp = DataProcessor(hop_size=self.config.audio.hop_size, sample_rate=self.sr,
                                phoneset_path=str(repo / "soulxsinger" / "utils" / "phoneme" / "phone_set.json"),
                                device=str(device))
        for p in (voice_audio, voice_meta):
            if not p.is_file():
                raise FileNotFoundError(f"SoulX voice prompt missing: {p}")
        meta = json.loads(voice_meta.read_text())[0]
        self.prompt = self.dp.process(meta, str(voice_audio))
        # Every phrase is checked word by word after it is sung, and sung again while a word is unlikely
        # (pipeline.word_check); self.reports: the last section's phrases, how their checks went.
        self.scorer = word_check.WordScorer(device)
        # ... and syllable by syllable: a word sung with a syllable too many ("no-b-body") is sung again too
        # (pipeline.syllable_check). Both hear the line dry, as SoulX sang it, before anything is done to it.
        self.syllables = syllable_check.SyllableChecker(device)
        self.reports: list[word_check.Report] = []

    def sing(self, notes, bpm, bars: int, section: str, rest_after=None, lead_in: float = 0.0, only: set[int] | None = None,
             kept: dict[int, tuple[np.ndarray, int]] | None = None,
             parts: dict[int, list] | None = None, *, beats_per_bar: int) -> tuple[np.ndarray, list[dict]]:
        """The section sung (mono, self.sr) at the song's tempo, every phrase placed at its time; `bars` bars of
        beats_per_bar beats (the song's metre) +
        TAIL_S long, and its lines: [{"index", "start_sample", "audio"}], a line's recording as placed in the section
        (after the stretch, before anything done to the whole section). A line is a phrase (phrase_groups), its index
        its place in the section. rest_after: beats from the section end to the next section's first sung note (None:
        nothing is sung after). Every line is sung at its own tempo (rp.line_bpm) and stretched back to the song's.
        Every phrase ends in a release (rp.release), its last note compressed first when the next phrase is close
        (rp.fit_last_note).
        only: the lines to sing (None: every line); kept: every other line's recording and start sample, added to the
        section as it is, sample for sample (docs/superpowers/specs/2026-12-11-line-takes-design.md). parts: kept
        parts of sung lines, {line: [(audio, start_sample, cut_before, cut_after)]} (cuts: (from_beat, to_beat) or
        None): the line is sung whole, then its recording is kept between the cuts (splice_part)."""
        bpm = float(bpm)
        # lead_in: beats of take before the section (a pickup, sing.lead_in_beats): every sample counts from the take's start.
        pre = int(round(float(lead_in) * 60.0 / bpm * self.sr))
        beats = bars * beats_per_bar  # the section's beats
        out = np.zeros(pre + int((beats * 60.0 / bpm + TAIL_S) * self.sr), dtype=np.float32)
        at_song = phrases(notes, bpm, beats, beats_per_bar=beats_per_bar, rest_after=rest_after, section=section)
        if only is None:
            if kept is not None:
                raise ValueError(f"{section}: kept lines without lines to sing")
        else:
            kept = {} if kept is None else kept
            for k in sorted(set(only) | set(kept)):
                if not 0 <= k < len(at_song):
                    raise ValueError(f"{section}: line {k} is not among the section's {len(at_song)} lines")
            for k in range(len(at_song)):
                if k in only and k in kept:
                    raise ValueError(f"{section}: line {k} is both sung and kept")
                if k not in only and k not in kept:
                    raise ValueError(f"{section}: line {k} is neither sung nor kept")
        by_tempo: dict[float, list] = {}
        self.reports = []
        lines = []
        for k, q0 in enumerate(at_song):
            if only is not None and k not in only:
                # A kept line: placed as it was recorded, never processed again.
                a, i0 = kept[k]
                if a.ndim != 1 or a.dtype != np.float32:
                    raise ValueError(f"{section}: kept line {k} must be mono float32 audio, got {a.dtype} of shape {a.shape}")
                if not 0 <= i0 < len(out):
                    raise ValueError(f"{section}: kept line {k} starts at sample {i0}, outside the section's {len(out)} samples")
                out[i0:i0 + len(a)] += a[: len(out) - i0]
                lines.append({"index": k, "start_sample": int(i0), "audio": a})
                continue
            # The line at its own tempo (rp.line_bpm): its phrases laid out at that tempo, this one sung.
            sung = rp.line_bpm(q0["beats"], bpm)
            if sung not in by_tempo:
                by_tempo[sung] = phrases(notes, sung, beats, beats_per_bar=beats_per_bar, rest_after=rest_after,
                                         section=section, song_bpm=bpm)
                if len(by_tempo[sung]) != len(at_song):
                    raise RuntimeError(f"{section}: {len(by_tempo[sung])} phrases at {sung:.0f} bpm, {len(at_song)} at the song's tempo")
            ps_ = by_tempo[sung]
            p = ps_[k]
            fade = rp.END_RAMP_S * bpm / sung  # at sung tempo: END_RAMP_S once stretched back
            # The phrase, then RELEASE_ROOM_S of rest, so the audio reaches past its end.
            duration, phoneme = [*p["duration"], rp.RELEASE_ROOM_S], [*p["phoneme"], "<SP>"]
            pitch, kind = [*p["pitch"], 0], [*p["type"], 1]
            # The warm-up: the line's own lead rest made WARM_UP_S long, the extra cut off after singing.
            extra = WARM_UP_S - (duration[0] if phoneme[0] == "<SP>" else 0.0)
            if extra > 0:
                if phoneme[0] == "<SP>":
                    duration[0] += extra
                else:
                    duration, phoneme, pitch, kind = [extra, *duration], ["<SP>", *phoneme], [0, *pitch], [1, *kind]
            cut = int(round(max(0.0, extra) * self.sr))
            # The fade-in stays inside the line's own lead rest (none when the line starts straight away).
            fade_in = int(min(WARM_UP_FADE_S, WARM_UP_S - max(0.0, extra)) * self.sr)
            meta = {"duration": " ".join(f"{d:.4f}" for d in duration), "phoneme": " ".join(phoneme),
                    "note_pitch": " ".join(str(x) for x in pitch),
                    "note_type": " ".join(str(x) for x in kind), "language": "English"}
            # SoulX rewrites the description it is given: each take gets a copy (dict(meta)).
            def sing_once(meta=meta) -> np.ndarray:
                with torch.no_grad():
                    audio = self.model.infer({"prompt": self.prompt, "target": self.dp.process(dict(meta), None)}, auto_shift=False,
                                             pitch_shift=0, n_steps=self.config.infer.n_steps, cfg=self.config.infer.cfg,
                                             control="score", use_fp16=False)
                x = audio.squeeze().float().cpu().numpy()
                if cut == 0:
                    return x
                if len(x) <= cut:
                    raise RuntimeError(f"{section}: SoulX sang {len(x) / self.sr:.2f} s, shorter than the {cut / self.sr:.2f} s warm-up")
                x = x[cut:].copy()
                k = min(len(x), fade_in)
                x[:k] *= np.linspace(0.0, 1.0, k, dtype=np.float32)
                return x

            lead = at_song[k - 1]["text"] if k > 0 else None
            # The syllable check is a gate of one retry, never a block (owner 2026-12-06: "trigger one retry if it
            # flags but never block completely"): the first take it flags is sung again, and from then on the line's
            # takes are judged by the word check alone.
            retried = [False]

            def score(x, p=p, lead=lead):
                words = self.scorer.score(x, self.sr, p["text"], lead)
                if not retried[0]:
                    extra = self.syllables.scores(x, self.sr, p)
                    if extra:
                        retried[0] = True
                        words += extra
                return words

            a, report = word_check.sung_until_clear(sing_once, score, p["text"])
            self.reports.append(report)
            written_end = float(sum(p["duration"]))
            # The last word's last note; a final "s" sung as its own short note goes with the note before it.
            last = len(p["duration"]) - (2 if p["phoneme"][-1] == "en_S" and len(p["duration"]) > 1 else 1)
            note_start = float(sum(p["duration"][:last]))
            nxt = None
            if k + 1 < len(ps_):
                q = ps_[k + 1]
                nxt = q["start"] + (q["duration"][0] if q["phoneme"][0] == "<SP>" else 0.0) - p["start"]
            elif rest_after is not None:
                # The next section's first sung note.
                nxt = (beats + float(rest_after)) * 60.0 / sung - p["start"]
            a, end = rp.fit_last_note(a, self.sr, note_start, written_end, fade, nxt)
            if p["phoneme"][-1] == "en_S":
                # The line stops where its sung "s" ends. Heard for over the word's whole last note: SoulX may sing it
                # well before the end and voice on ("shots" sung "sho-ts-o", owner 2026-12-11), or after its written end,
                # so up to SIB_LATE_S past it, never into the next line or the release's room ("shots" cut before its
                # "ts", owner 2026-12-12); a word starting with a hiss ("sh") has that start skipped.
                onset = p["phoneme"][last].removeprefix("en_").split("-")[0]
                look_to = min(end + rp.SIB_LATE_S, len(a) / self.sr - fade, float("inf") if nxt is None else nxt - fade)
                sib = rp.sibilant_end(a, self.sr, note_start, max(end, look_to), onset in rp.SIB_ONSETS)
                if sib is None:
                    print(f"[soulx] {section}: no final s heard in {p['text']!r}; the line ends at its written end", flush=True)
                else:
                    end = sib
            a = rp.release(a, self.sr, end, fade)
            if sung != bpm:
                a = rp.stretch_to(a, self.sr, int(round(len(a) * sung / bpm)))
            # Placed at its start once stretched back: its notes on the song's beat.
            i0 = pre + int(p["start"] * sung / bpm * self.sr)
            if i0 < 0:
                raise ValueError(f"{section}: a phrase starts before the take (a pickup more than its lead-in early)")
            for old, old_i0, before, after in (parts or {}).get(k, []):
                at = lambda cut: None if cut is None else (pre + int(cut[0] * 60.0 / bpm * self.sr), pre + int(cut[1] * 60.0 / bpm * self.sr))
                a, i0 = splice_part(a, i0, old, old_i0, at(before), at(after), self.sr)
            if i0 >= len(out):
                raise ValueError(f"{section}: a phrase starts after the section ends")
            out[i0:i0 + len(a)] += a[: len(out) - i0]
            lines.append({"index": k, "start_sample": i0, "audio": a})
        if not np.any(np.abs(out) > 1e-3):
            raise RuntimeError(f"{section}: SoulX sang nothing")
        return out, lines

    def close(self):
        self.model = None
        self.prompt = None
        self.scorer.close()
        self.syllables.close()
        gc.collect()
        torch.cuda.empty_cache()
