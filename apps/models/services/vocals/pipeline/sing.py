"""The sing stage: every vocal of the song sung by SoulX-Singer, the recipe of the owner's approved demo
(apps/models/ace-vocal-tests/soulx_sing.py and other-models/harmony_from_lead.py, vocal_chain.py, shared tree):

- lead: SoulX-Singer sings each section straight from its Vocal lane's notes and phonemes (score control, the
  lane's own pitch), in the singer's voice the brain names (`voice`: the voice reference and its description; the
  singers are listed in voices/singers.json and the owner's data folder);
- backing vocals: the section's lead take re-pitched to each backing line's notes with SoulX-Singer-SVC, so timing,
  words and voice are the lead's and only the pitch changes (pipeline.svc);
- every take through the vocal chain (pipeline.chain: EQ, compressor, exciter at -6 dB, limiter);
- levels: a backing take is matched to `backing_db` under its section's lead (loudness of the singing parts,
  pipeline.levels); a lead take keeps the level the chain gives it. Every take is cut to its section plus a 0.15 s
  fade-out and written as 44.1 kHz stereo float WAV (the renderer needs 44.1 kHz).

params = {"bpm", "beats_per_bar" and "time_signature" (the song's metre, music.metre: a bar is four beats in common
time, three in three-four and six-eight; section_bars and the sung lines count bars of it), "backing_db" (dB, negative: the backings under the lead), "formant_semitones" (the singer's formant
shift made on every take before the chain, pipeline.formant; 0 = none),
"sections": [{"segment", "section_bars", "rest_after_beats", "notes": [SungNote], "line_of_note": [int] (each note's
line, the brain's sungLines index; checked against this service's grouping, soulx.phrase_groups), optional
"sing_lines": [int] (sing only these lines) with "kept_lines": [{"index", "file" (absolute path, 24 kHz mono WAV, a
line recording of an earlier sing), "start_sample"}] (every other line)}] (each section sung, notes in song order),
"backings": [{"track", "segment" (one of the sections), "notes": [{"start", "duration", "midi"}]}]}.
A SungNote is {"start", "duration" (beats from the section start), "midi" (sung pitch), "word", "phonemes"}.
Every key is required.

Writes sing.json = {"takes": [{"segment", "track", "kind": "soulx-vocal", "file" (a name in this job's folder, listed
by the levels step), "durationSeconds", "variants": {"dry", "loose", "looseDry"} (file names: the take without the
vocal chain, as sung, and as sung without the chain; loose ones only when tightening), "leadInBeats" (only on a section
with a pickup: the take starts this many beats before the section, a bar), and on lead takes "lines":
[{"index", "file" (<segment>_line<k>.wav, SoulX's rate, mono), "start_sample", "sample_rate"}] (every line of the section
as placed in it before tightening, formant shift and chain; kept lines copied as given)}]}.
Line takes: docs/superpowers/specs/2026-12-11-line-takes-design.md. A section is built from its line recordings, then
tightened, re-pitched for its backings, formant-shifted, chained and levelled as a whole.

Steps, in model order (one model on the GPU at a time, released after its phase): soulx:<segment> (SoulX sings the
lead), harmony:<track>:<segment> (the lead re-pitched to the backing line), then on the CPU chain:<segment> /
chain:<track>:<segment>, and levels.
"""
from __future__ import annotations

import gc
import json
import os
import re
import shutil
from pathlib import Path

import numpy as np
import soundfile as sf

from . import chain, formant, levels, tighten, word_check
from . import render_phrase as rp
from .music import metre
from .soulx import phrase_groups, phrases, tail_beats

OUT_SR = 44100
LEAD_TRACK = "Vocal"
KIND = "soulx-vocal"
REQUIRED = ("bpm", "backing_db", "tighten", "sections", "backings", "voice", "formant_semitones")
# A formant shift raises or lowers a voice by at most this many semitones (the cartoon singer: +3).
MAX_FORMANT_SEMITONES = 12
# A pickup (song-schema pickup.ts, owner 2026-12-13) is sung up to a bar before its section: a section with one is sung
# with a lead-in of a bar (beats_per_bar beats), its take starting that much before the section ("lead_in_beats" in
# sing.json).


def lead_in_beats(notes, beats_per_bar: int) -> float:
    """The lead-in a section's take is sung with: a bar (beats_per_bar beats) when a note starts before the section,
    else none."""
    bar = float(beats_per_bar)
    first = min(float(n["start"]) for n in notes)
    if first < -bar - 1e-9:
        raise ValueError(f"a note at beat {first:g} starts more than a bar before its section")
    return bar if first < -1e-9 else 0.0


def on_take(notes, lead: float) -> list[dict]:
    """The notes in beats from the take's start (the section start less its lead-in): for what works on the audio."""
    return [dict(n, start=float(n["start"]) + lead) for n in notes]
SECTION_KEYS = ("segment", "section_bars", "rest_after_beats", "notes", "line_of_note")
KEPT_LINE_KEYS = ("index", "file", "start_sample")
KEPT_PART_KEYS = ("index", "file", "start_sample", "cut_before", "cut_after")
BACKING_KEYS = ("track", "segment", "notes")
SUNG_NOTE_KEYS = ("start", "duration", "midi", "word", "phonemes")
PITCH_NOTE_KEYS = ("start", "duration", "midi")


def _required(d: dict, key: str, where: str):
    if key not in d:
        raise ValueError(f"{where}: missing {key!r}")
    return d[key]


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")


def _check_notes(notes, keys, what: str) -> None:
    if not isinstance(notes, list) or not notes:
        raise ValueError(f"{what}: no notes")
    for i, n in enumerate(notes, 1):
        for k in keys:
            if k not in n:
                raise ValueError(f"{what}: note {i} lacks {k!r}")
        if "phonemes" in keys and not n["phonemes"]:
            raise ValueError(f"{what}: note {i} ({n['word']!r}) has no phonemes")


def _is_int(x) -> bool:
    return isinstance(x, int) and not isinstance(x, bool)


def _check_cut(cut, what: str):
    """A cut zone [from_beat, to_beat] (the rest a kept part is cut in) or None (the line's own start or end)."""
    if cut is None:
        return None
    if (not isinstance(cut, list) or len(cut) != 2 or any(isinstance(x, bool) or not isinstance(x, (int, float)) for x in cut)
            or not cut[0] < cut[1]):
        raise ValueError(f"{what}: a cut must be [from_beat, to_beat] with from before to, or null, got {cut!r}")
    return (float(cut[0]), float(cut[1]))


def _check_parts(s: dict, only: set, count: int, what: str) -> dict:
    """A lines re-sing's kept parts (optional "kept_parts"): {line: [(file, start_sample, cut_before, cut_after)]}, each
    on a sung line and cut somewhere (a part with no cut is the whole line: a kept line)."""
    parts: dict[int, list] = {}
    for x in s.get("kept_parts", []):
        for key in KEPT_PART_KEYS:
            _required(x, key, f"{what}: a kept part")
        k, path, start = x["index"], x["file"], x["start_sample"]
        if not _is_int(k) or not 0 <= k < count or k not in only:
            raise ValueError(f"{what}: kept part of line {k!r}, which is not one of the lines sung")
        if not isinstance(path, str) or not os.path.isabs(path) or not os.path.isfile(path):
            raise ValueError(f"{what}: kept part of line {k}: file {path!r} is not an existing absolute file path")
        if not _is_int(start) or start < 0:
            raise ValueError(f"{what}: kept part of line {k}: start_sample {start!r} must be a whole number of samples, 0 or more")
        before, after = _check_cut(x["cut_before"], what), _check_cut(x["cut_after"], what)
        if before is None and after is None:
            raise ValueError(f"{what}: kept part of line {k} has no cut: keep the whole line instead")
        parts.setdefault(k, []).append((path, start, before, after))
    return parts


def _check_lines(s: dict, bpm: float, bars: int, beats_per_bar: int, rest_after, what: str) -> tuple[int, set | None, dict | None, dict]:
    """A section's lines: (how many, the lines to sing (None: all), the kept lines {index: (file, start_sample)} (None
    when all are sung), the kept parts of sung lines (_check_parts)). line_of_note must be this service's grouping (soulx.phrase_groups), and every phrase SoulX
    sings must be one line."""
    notes, line_of_note = s["notes"], s["line_of_note"]
    if not isinstance(line_of_note, list) or len(line_of_note) != len(notes):
        count = len(line_of_note) if isinstance(line_of_note, list) else line_of_note
        raise ValueError(f"{what}: line_of_note has {count} entries for {len(notes)} notes")
    order = sorted(range(len(notes)), key=lambda i: notes[i]["start"])
    position = {id(notes[i]): i for i in order}
    expected = [0] * len(notes)
    groups = phrase_groups([notes[i] for i in order], beats_per_bar=beats_per_bar)
    for k, g in enumerate(groups):
        for x in g:
            expected[position[id(x)]] = k
    for i, (got, want) in enumerate(zip(line_of_note, expected)):
        if not _is_int(got) or got != want:
            raise ValueError(f"{what}: note {i + 1} (beat {notes[i]['start']:g}) is in line {got!r}, but the service sings "
                             f"it in line {want}")
    for k, ph in enumerate(phrases(notes, bpm, bars * beats_per_bar, beats_per_bar=beats_per_bar, rest_after=rest_after, section=what)):
        lines = sorted({expected[i] for i in ph["notes"]})
        if lines != [k]:
            raise ValueError(f"{what}: {ph['text']!r} is sung as one phrase across lines {' and '.join(map(str, lines))}: "
                             f"a word held on at the same pitch over a line boundary cannot be split into lines")
    count = len(groups)
    if "sing_lines" not in s:
        if "kept_lines" in s or "kept_parts" in s:
            raise ValueError(f"{what}: kept_lines or kept_parts without sing_lines")
        return count, None, None, {}
    sing_lines = s["sing_lines"]
    if not isinstance(sing_lines, list) or not sing_lines or not all(_is_int(k) for k in sing_lines):
        raise ValueError(f"{what}: sing_lines must be a non-empty list of line indexes, got {sing_lines!r}")
    if len(set(sing_lines)) != len(sing_lines):
        raise ValueError(f"{what}: sing_lines names a line twice: {sing_lines}")
    for k in sing_lines:
        if not 0 <= k < count:
            raise ValueError(f"{what}: sing_lines names line {k}, but the section has {count} lines (0 to {count - 1})")
    kept_lines = _required(s, "kept_lines", what)
    if not isinstance(kept_lines, list):
        raise ValueError(f"{what}: kept_lines must be a list, got {kept_lines!r}")
    kept = {}
    for x in kept_lines:
        for key in KEPT_LINE_KEYS:
            _required(x, key, f"{what}: a kept line")
        k, path, start = x["index"], x["file"], x["start_sample"]
        if not _is_int(k) or not 0 <= k < count:
            raise ValueError(f"{what}: kept line {k!r} is not one of the section's {count} lines")
        if k in kept:
            raise ValueError(f"{what}: line {k} is kept twice")
        if not isinstance(path, str) or not os.path.isabs(path) or not os.path.isfile(path):
            raise ValueError(f"{what}: kept line {k}'s file {path!r} is not an existing absolute file path")
        if not _is_int(start) or start < 0:
            raise ValueError(f"{what}: kept line {k}'s start_sample {start!r} must be a whole number of samples, 0 or more")
        kept[k] = (path, start)
    only = set(sing_lines)
    for k in range(count):
        if k in only and k in kept:
            raise ValueError(f"{what}: line {k} is both sung and kept")
        if k not in only and k not in kept:
            raise ValueError(f"{what}: line {k} is neither sung nor kept")
    return count, only, kept, _check_parts(s, only, count, what)


def check_params(params: dict) -> dict:
    """The params checked (every missing or wrong value raises), as the stage uses them."""
    for k in REQUIRED:
        _required(params, k, "sing: params")
    bpm = float(params["bpm"])
    if bpm <= 0:
        raise ValueError(f"sing: bpm {bpm} must be positive")
    bpb, ts = metre(params, "sing")
    backing_db = float(params["backing_db"])
    if backing_db > 0:
        raise ValueError(f"sing: backing_db {backing_db} must not put the backings above the lead")
    formant_semis = params["formant_semitones"]
    if isinstance(formant_semis, bool) or not isinstance(formant_semis, (int, float)):
        raise ValueError(f"sing: formant_semitones must be a number (the singer's formant shift, 0 = none), got {formant_semis!r}")
    if abs(formant_semis) > MAX_FORMANT_SEMITONES:
        raise ValueError(f"sing: formant_semitones {formant_semis} must be within +-{MAX_FORMANT_SEMITONES}")
    tight = params["tighten"]
    if not isinstance(tight, bool):
        raise ValueError(f"sing: tighten must be true or false (put the takes on the beat or not), got {tight!r}")
    if not isinstance(params["sections"], list) or not params["sections"]:
        raise ValueError("sing: no sections to sing")

    leads, by_segment = [], {}
    for s in params["sections"]:
        what = f"section {s.get('segment', '?')}"
        for k in SECTION_KEYS:
            _required(s, k, what)
        seg = s["segment"]
        if seg in by_segment:
            raise ValueError(f"sing: section {seg} appears twice")
        bars = int(s["section_bars"])
        if bars < 1:
            raise ValueError(f"{what}: section_bars {bars} must be at least 1")
        rest_after = s["rest_after_beats"]
        # Below 0 when the next section starts with a pickup (it is sung before this section ends).
        if rest_after is not None and (isinstance(rest_after, bool) or not isinstance(rest_after, (int, float)) or rest_after < -bpb):
            raise ValueError(f"{what}: rest_after_beats {rest_after} must be a number of beats, -{bpb} (a bar) or more, or null")
        _check_notes(s["notes"], SUNG_NOTE_KEYS, what)
        lead = lead_in_beats(s["notes"], bpb)
        line_count, only, kept, parts = _check_lines(s, bpm, bars, bpb, rest_after, what)
        # The section's last phrase may be sung past the bar line, into the rest before the next sung note
        # (pipeline.soulx): its takes are kept that much longer.
        tail = tail_beats(s["notes"], bars * bpb, rest_after)
        item = {"segment": seg, "track": LEAD_TRACK, "what": f"the lead of {seg}", "bars": bars, "notes": s["notes"],
                "lead_beats": lead, "take_notes": on_take(s["notes"], lead),
                "rest_after": rest_after, "tail_beats": tail, "tag": seg,
                "lines": line_count, "only": only, "kept": kept, "parts": parts, "take": f"take_{seg}_{_slug(LEAD_TRACK)}.wav"}
        leads.append(item)
        by_segment[seg] = item

    backings = []
    for b in params["backings"]:
        what = f"backing {b.get('track', '?')} in {b.get('segment', '?')}"
        for k in BACKING_KEYS:
            _required(b, k, what)
        seg, track = b["segment"], b["track"]
        if track == LEAD_TRACK:
            raise ValueError(f"{what}: a backing line cannot be the lead track")
        if seg not in by_segment:
            raise ValueError(f"{what}: the section is not among the sung sections (a backing is made from its lead)")
        _check_notes(b["notes"], PITCH_NOTE_KEYS, what)
        tag = f"{seg}_{_slug(track)}"
        lead = by_segment[seg]["lead_beats"]
        if min(float(n["start"]) for n in b["notes"]) < -lead - 1e-9:
            raise ValueError(f"{what}: a backing note starts before its lead's take")
        backings.append({"segment": seg, "track": track, "what": f"{track} in {seg}", "bars": by_segment[seg]["bars"],
                         "notes": b["notes"], "lead_beats": lead, "take_notes": on_take(b["notes"], lead),
                         "lead": by_segment[seg], "tag": tag, "take": f"take_{tag}.wav"})
    if len({(b["track"], b["segment"]) for b in backings}) != len(backings):
        raise ValueError("sing: a backing line appears twice")
    voice = params["voice"]
    if not isinstance(voice, dict) or set(voice) != {"audio", "meta"}:
        raise ValueError(f"sing: voice must be {{audio, meta}} (the singer's voice reference and its description), got {voice!r}")
    for k in ("audio", "meta"):
        path = voice[k]
        if not isinstance(path, str) or not os.path.isabs(path) or not os.path.isfile(path):
            raise ValueError(f"sing: voice {k} {path!r} is not an existing absolute file path")
    return {"bpm": bpm, "beats_per_bar": bpb, "time_signature": ts, "backing_db": backing_db, "tighten": tight, "formant_semitones": float(formant_semis), "leads": leads, "backings": backings, "voice": voice}


# Backing vocals sit apart from the centred lead (owner, 2026-11-25): Backing vocals 1 left, 2 right, at +-PAN.
PAN = 0.4
BACKING_PAN = {"Backing vocals 1": -PAN, "Backing vocals 2": PAN}


def panned(x: np.ndarray, pan: float) -> np.ndarray:
    """A dual-mono stereo take (samples x 2) panned by `pan` (-1 left .. 1 right), equal power: the same loudness as
    centred (each side's gain over the centre's 1/sqrt(2))."""
    if not -1.0 <= pan <= 1.0:
        raise ValueError(f"pan {pan} is outside -1..1")
    theta = (pan + 1.0) * np.pi / 4.0
    gains = np.array([np.cos(theta), np.sin(theta)], dtype=np.float32) / np.float32(np.cos(np.pi / 4.0))
    return x * gains[None, :]


def _stereo(x: np.ndarray, sr: int) -> np.ndarray:
    """samples (x channels) at sr -> OUT_SR stereo (samples x 2)."""
    import librosa

    x = np.asarray(x, dtype=np.float32)
    x = x[:, None] if x.ndim == 1 else x
    if sr != OUT_SR:
        x = librosa.resample(np.ascontiguousarray(x.T), orig_sr=sr, target_sr=OUT_SR).T
    return np.repeat(x[:, :1], 2, axis=1) if x.shape[1] == 1 else x[:, :2]


def _device():
    import torch

    if not torch.cuda.is_available():
        raise RuntimeError("sing: CUDA is not available")
    return torch.device("cuda")


def _release():
    import torch

    gc.collect()
    torch.cuda.empty_cache()


# Every take is written in versions (docs/superpowers/specs/2026-12-05-vocal-render-design.md): "tight" (put on the
# beat; only when the params say tighten) and "loose" (as sung), each processed and dry. The first version is the
# take's main file; the others are its variants in sing.json: {"dry", "loose", "looseDry"}.
VERSION_SUFFIX = {"tight": "", "loose": "_loose"}
DRY_OF = {"tight": "tightDry", "loose": "looseDry"}
VARIANT_FILE = {"dry": "dry", "loose": "loose", "looseDry": "loose_dry"}


def _versions(p) -> list[str]:
    return ["tight", "loose"] if p["tighten"] else ["loose"]


def run(params: dict, out_dir, job):
    p = check_params(params)
    out = Path(out_dir)
    bpb = p["beats_per_bar"]
    bar_s = bpb * 60.0 / p["bpm"]
    device = _device()
    try:
        sung, lines = _sing(p, out, device, job)
        _release()
        if p["backings"]:
            sung.update(_harmonies(p, out, device, job, sung))
    finally:
        _release()

    versions = _versions(p)
    if p["formant_semitones"]:
        _shift_formants(p, sung, versions, job)
    chained = {}
    for item in p["leads"] + p["backings"]:
        job.check_cancelled()
        step_id = f"chain:{item['segment']}" if item["track"] == LEAD_TRACK else f"chain:{item['track']}:{item['segment']}"
        st = job.step(step_id, f"Vocal chain on {item['what']}")
        names = []
        for v in versions:
            audio, sr = sung[item["tag"]][v]
            x = chain.process(audio[:, None], sr)
            name = f"{item['tag']}{VERSION_SUFFIX[v]}_chain.wav"
            sf.write(out / name, x, chain.OUT_SR)
            chained[item["tag"], v] = x
            names.append(name)
        st.done("EQ, compression, exciter and limiter", {}, names)

    job.check_cancelled()
    st = job.step("levels", "Set the levels")
    numbers, files, takes = {}, [], []
    # A backing take is the lead re-pitched: as long as its lead's.
    by_tag_tail = {i["tag"]: i["tail_beats"] if i["track"] == LEAD_TRACK else i["lead"]["tail_beats"] for i in p["leads"] + p["backings"]}
    for item in p["leads"] + p["backings"]:
        # Kept to the last phrase's end and its stop (render_phrase.END_RAMP_S).
        seconds = item["bars"] * bar_s + (item["lead_beats"] + by_tag_tail[item["tag"]]) * bar_s / bpb + rp.END_RAMP_S
        written = {}
        for v in versions:
            x = chained[item["tag"], v]
            if item["track"] != LEAD_TRACK:
                lead_x = chained[item["lead"]["tag"], v]
                x = levels.match(x, lead_x, p["backing_db"], name=item["what"])
                if v == versions[0]:
                    numbers[f"{item['tag']}_gain_db"] = round(levels.gain_db(chained[item["tag"], v], lead_x, p["backing_db"]), 2)
            x = _stereo(x, chain.OUT_SR)
            # Dry: as sung (and put on the beat, or not), no vocal chain, as loud as its processed sibling
            # (docs/superpowers/specs/2026-12-05-vocal-render-design.md: the Dry button compares sound, not level).
            audio, sr = sung[item["tag"]][v]
            dry = levels.match(_stereo(audio, sr), x, 0.0, name=f"{item['what']} (dry)")
            for kind, y in ((v, x), (DRY_OF[v], dry)):
                # The main version's dry take is the variant "dry" (also when it is the loose one).
                kind = "dry" if kind == DRY_OF[versions[0]] else kind
                if item["track"] in BACKING_PAN:
                    y = panned(y, BACKING_PAN[item["track"]])
                y = levels.fit(y, OUT_SR, seconds)
                name = item["take"] if kind == versions[0] else item["take"].replace(".wav", f"_{VARIANT_FILE[kind]}.wav")
                sf.write(out / name, y, OUT_SR, subtype="FLOAT")
                files.append(name)
                written[kind] = name
        main = written.pop(versions[0])
        take = {"segment": item["segment"], "track": item["track"], "kind": KIND, "file": main,
                "durationSeconds": round(len(sf.read(out / main, always_2d=True)[0]) / OUT_SR, 3), "variants": written}
        if item["lead_beats"] > 0:
            take["leadInBeats"] = item["lead_beats"]
        if item["track"] == LEAD_TRACK:
            take["lines"] = lines[item["tag"]]
        takes.append(take)
    st.done(f"{len(p['backings'])} backing takes {abs(p['backing_db']):g} dB under their lead; dry and as-sung versions",
            numbers, files)

    (out / "sing.json").write_text(json.dumps({"takes": takes}, indent=1))
    return {"file": str(out / "sing.json"), "kind": "json"}


def _shift_formants(p, sung, versions, job) -> None:
    """Every take (leads, backings; each version) with the singer's formant shift (pipeline.formant), before the vocal
    chain, so the chained and the dry variants both have it."""
    job.check_cancelled()
    st = job.step("formant", f"Move the voice's formants {p['formant_semitones']:+g} semitones")
    for item in p["leads"] + p["backings"]:
        for v in versions:
            audio, sr = sung[item["tag"]][v]
            sung[item["tag"]][v] = (formant.shift(audio, sr, p["formant_semitones"]), sr)
    st.done(f"{len(p['leads']) + len(p['backings'])} takes, formants {p['formant_semitones']:+g} semitones", {}, [])


def _kept_lines(item, sr: int) -> dict | None:
    """A section's kept line recordings, {index: (audio, start_sample)}, read sample for sample (None: all sung)."""
    if item["kept"] is None:
        return None
    kept = {}
    for k, (path, start) in item["kept"].items():
        info = sf.info(path)
        if info.format != "WAV" or info.samplerate != sr or info.channels != 1:
            raise ValueError(f"section {item['segment']}: kept line {k} ({path}) is {info.samplerate} Hz "
                             f"{'mono' if info.channels == 1 else f'{info.channels} channels'} {info.format}, the singer "
                             f"sings at {sr} Hz mono WAV")
        audio, _ = sf.read(path, dtype="float32")
        kept[k] = (audio, start)
    return kept


def _kept_parts(item, sr: int) -> dict:
    """A section's kept parts with their recordings read: {line: [(audio, start_sample, cut_before, cut_after)]}."""
    out = {}
    for k, xs in item["parts"].items():
        out[k] = []
        for path, start, before, after in xs:
            info = sf.info(path)
            if info.format != "WAV" or info.samplerate != sr or info.channels != 1:
                raise ValueError(f"section {item['segment']}: a kept part of line {k} ({path}) is {info.samplerate} Hz "
                                 f"{info.channels} channel(s) {info.format}, the singer sings at {sr} Hz mono WAV")
            audio, _ = sf.read(path, dtype="float32")
            out[k].append((audio, start, before, after))
    return out


def _line_files(item, lines, sr: int, out: Path) -> list[dict]:
    """Every line of a section written as its own file (<segment>_line<k>.wav; a kept line copied as given)."""
    listed = []
    for x in lines:
        k = x["index"]
        name = f"{item['tag']}_line{k}.wav"
        if item["kept"] is not None and k in item["kept"]:
            shutil.copyfile(item["kept"][k][0], out / name)
        else:
            sf.write(out / name, x["audio"], sr, subtype="FLOAT")
        listed.append({"index": k, "file": name, "start_sample": int(x["start_sample"]), "sample_rate": sr})
    if [x["index"] for x in listed] != list(range(item["lines"])):
        raise RuntimeError(f"section {item['segment']}: the singer gave lines {[x['index'] for x in listed]}, "
                           f"the section has {item['lines']}")
    return listed


def _sing(p, out, device, job) -> tuple[dict, dict]:
    """(tag -> {version: (the lead take, mono at SoulX's rate, its rate)} for every section: "tight" (put on the beat,
    when tightening) and "loose" (as sung); tag -> the section's line files as listed in sing.json). Only a section's
    sing_lines are sung; its kept lines are placed as they are (soulx.Singer.sing)."""
    from .soulx import Singer

    job.check_cancelled()
    singer = Singer(device, Path(p["voice"]["audio"]), Path(p["voice"]["meta"]))
    sung, lines = {}, {}
    try:
        for item in p["leads"]:
            job.check_cancelled()
            st = job.step(f"soulx:{item['segment']}", f"SoulX sings {item['what']}")
            raw, sung_lines = singer.sing(item["notes"], p["bpm"], item["bars"], item["segment"], item["rest_after"],
                                          lead_in=item["lead_beats"], only=item["only"], kept=_kept_lines(item, singer.sr),
                                          parts=_kept_parts(item, singer.sr), beats_per_bar=p["beats_per_bar"])
            lines[item["tag"]] = _line_files(item, sung_lines, singer.sr, out)
            line_names = [x["file"] for x in lines[item["tag"]]]
            checked = word_check.describe(singer.reports)  # the lines sung again (pipeline.word_check)
            # A lines re-sing says first what it sang (owner 2026-12-12: "lines 5 sung, 5 kept" over the whole take's note
            # count read as every line sung again): lines counted from 1, as the plan step names them.
            head = ""
            if item["only"] is not None:
                only = sorted(item["only"])
                head = (f"{'line' if len(only) == 1 else 'lines'} {', '.join(str(k + 1) for k in only)} sung again, "
                        f"the other {len(item['kept'])} kept; the whole take: ")
            if not p["tighten"]:
                # Sung as SoulX sang it: only Dance, Bright Pop, Latin and Schlager songs are put on the beat (the brain's
                # producedVocals, owner 2026-12-05).
                name = f"{item['tag']}_soulx.wav"
                sf.write(out / name, raw, singer.sr)
                sung[item["tag"]] = {"loose": (raw, singer.sr)}
                st.done(f"{head}{len(item['notes'])} notes, {len(raw) / singer.sr:.1f} s; as sung (not put on the beat){checked}",
                        {"notes": len(item["notes"]), "seconds": round(len(raw) / singer.sr, 2), "anchored": 0}, [name, *line_names])
                continue
            raw_name = f"{item['tag']}_soulx_untightened.wav"
            sf.write(out / raw_name, raw, singer.sr)
            # Tightened onto the score (pipeline.tighten); the backing vocals are re-pitched from this take, so they
            # come out tight too.
            # The notes the pitch alone does not find are looked for where the phoneme recogniser hears their vowels.
            heard = singer.syllables.vowel_starts(raw, singer.sr, item["take_notes"], p["bpm"], beats_per_bar=p["beats_per_bar"])
            audio, anc = tighten.tighten(raw, singer.sr, item["take_notes"], p["bpm"], heard, beats_per_bar=p["beats_per_bar"])
            name = f"{item['tag']}_soulx.wav"
            sf.write(out / name, audio, singer.sr)
            sung[item["tag"]] = {"tight": (audio, singer.sr), "loose": (raw, singer.sr)}
            moved = [abs(a - s) * 1000 for a, s in anc[1:-1]]
            st.done(f"{head}{len(item['notes'])} notes, {len(audio) / singer.sr:.1f} s; {len(moved)} notes put on the beat "
                    f"(median move {float(np.median(moved)) if moved else 0:.0f} ms){checked}",
                    {"notes": len(item["notes"]), "seconds": round(len(audio) / singer.sr, 2), "anchored": len(moved)},
                    [name, raw_name, *line_names])
    finally:
        singer.close()
    return sung, lines


def _harmonies(p, out, device, job, sung) -> dict:
    """tag -> {version: (the backing take, mono at SoulX's rate, its rate)} for every backing line: each version of
    the lead re-pitched (loose backings follow the loose lead; owner 2026-12-05)."""
    from .svc import Converter

    job.check_cancelled()
    conv = Converter(device)
    made = {}
    lead_file = {"tight": "_soulx.wav", "loose": "_soulx_untightened.wav" if p["tighten"] else "_soulx.wav"}
    try:
        for item in p["backings"]:
            job.check_cancelled()
            lead = item["lead"]
            st = job.step(f"harmony:{item['track']}:{item['segment']}", f"Re-pitch the lead of {item['segment']} to {item['track']}")
            made[item["tag"]], names = {}, []
            for v in _versions(p):
                audio, sr = sung[lead["tag"]][v]
                if sr != conv.sr:
                    raise RuntimeError(f"{item['what']}: the lead take is {sr} Hz, SoulX-SVC works at {conv.sr} Hz")
                y = conv.repitch(audio, out / f"{lead['tag']}{lead_file[v]}", p["bpm"], lead["take_notes"], item["take_notes"], out,
                                 item["what"])
                name = f"{item['tag']}{VERSION_SUFFIX[v]}_svc.wav"
                sf.write(out / name, y, conv.sr)
                made[item["tag"]][v] = (y, conv.sr)
                names.append(name)
            st.done(f"{len(item['notes'])} notes on the lead of {item['segment']}",
                    {"notes": len(item["notes"]), "seconds": round(len(made[item['tag']][_versions(p)[0]][0]) / conv.sr, 2)}, names)
    finally:
        conv.close()
    return made
