"""Stage `lines`: speak a list of lines, each in a described voice, each finished (post.finish).

params: {"stage": "lines", "lines": [{"id": "ice-1", "text": ..., "instruction": <voice description>, "seed": 7,
          "reference_text": <optional>, "reference_audio": <optional, absolute path; only with reference_text>,
          "direction": <optional, only with reference_text>, "tempo": <optional, 0.7-1.6>}]}
files:  <id>.wav for each line, and lines.json = {"lines": [{"id", "file", "seconds"}]}

A line with reference_text is copied from its voice's reference: the voice (instruction and seed) saying reference_text,
made once per voice in the job (raw, unfinished). Breeze copies a voice from a reference far more faithfully than it
keeps one from a description (similarity to the reference 0.95-0.98 against 0.81-0.90, accent included), and the
optional direction (the line's delivery, e.g. "dry, withering") steers the copy without changing the person.
A line with reference_audio is copied from that recording instead (a real person saying reference_text, word for
word); nothing is generated for its reference.

The references are made one by one (each from its voice's own seed) and kept between jobs (references_dir): a voice
sounds the same in every show and is made only once; the copied lines are then spoken in batches
(`plan`, `BATCH_SIZE`), which cannot keep each line's own seed (a batch samples from one random stream, started from its
first line's seed). A line spoken from its description alone keeps its own seed: it is spoken by itself.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
from pathlib import Path

from . import post

ID = re.compile(r"^[a-z0-9-]+$")


def check(lines) -> list[dict]:
    if not isinstance(lines, list) or not lines:
        raise ValueError("speech: no lines to speak")
    seen = set()
    for i, ln in enumerate(lines):
        where = f"speech: line {i + 1}"
        if not isinstance(ln, dict):
            raise ValueError(f"{where} is not an object")
        if not isinstance(ln.get("id"), str) or not ID.match(ln["id"]):
            raise ValueError(f"{where}: its id must be lower-case letters, digits and hyphens")
        if ln["id"] in seen:
            raise ValueError(f"{where}: the id {ln['id']!r} is used twice")
        seen.add(ln["id"])
        for key in ("text", "instruction"):
            if not isinstance(ln.get(key), str) or not ln[key].strip():
                raise ValueError(f"{where} ({ln['id']}): no {key}")
        if not isinstance(ln.get("seed"), int) or isinstance(ln.get("seed"), bool):
            raise ValueError(f"{where} ({ln['id']}): the seed must be a whole number")
        if "reference_text" in ln and (not isinstance(ln["reference_text"], str) or not ln["reference_text"].strip()):
            raise ValueError(f"{where} ({ln['id']}): the reference_text must be the words the reference says")
        if "reference_audio" in ln:
            if "reference_text" not in ln:
                raise ValueError(f"{where} ({ln['id']}): a reference_audio needs its exact words in reference_text")
            ref = ln["reference_audio"]
            if not isinstance(ref, str) or not Path(ref).is_absolute():
                raise ValueError(f"{where} ({ln['id']}): the reference_audio must be an absolute path")
            if not Path(ref).is_file():
                raise ValueError(f"{where} ({ln['id']}): there is no reference_audio at {ref}")
        if "tempo" in ln and (not isinstance(ln["tempo"], (int, float)) or isinstance(ln["tempo"], bool) or not 0.7 <= ln["tempo"] <= 1.6):
            raise ValueError(f"{where} ({ln['id']}): the tempo must be a number from 0.7 to 1.6")
        if "direction" in ln:
            if "reference_text" not in ln:
                raise ValueError(f"{where} ({ln['id']}): a direction needs a reference_text (it steers a copied voice)")
            if not isinstance(ln["direction"], str) or not ln["direction"].strip():
                raise ValueError(f"{where} ({ln['id']}): the direction must be words")
    return lines


# Lines spoken in one batched Breeze call. Each decoding step reads every weight once whatever the batch, so a batch
# takes about the time of its longest line: on a 22-line casting (2026-12-05) a batch of 16 took 29 s and one of 6 took
# 20 s, against about 9 s per line one by one. A batch of 16 added about 1 GB to Breeze's 8 GB on the shared GPU.
BATCH_SIZE = 16


def plan(lines: list[dict]) -> tuple[list[tuple], list[list[dict]]]:
    """What to generate: the references to make (one per voice: (instruction, seed, reference_text), in first-use order),
    and the batches of lines. Lines copied from a reference are grouped by Breeze template (with or without a direction),
    each template's lines kept together voice by voice (a voice's lines in script order, voices in first-use order),
    then cut into batches of at most BATCH_SIZE. A line spoken from its description alone is a batch of its own: its
    seed is its voice, and a batch cannot keep a line's own seed. Every line is in exactly one batch."""
    references: list[tuple] = []
    voices: dict[tuple, list[dict]] = {}
    singles: list[list[dict]] = []
    for ln in lines:
        if "reference_text" not in ln:
            singles.append([ln])
            continue
        if "reference_audio" in ln:
            voice = ("recording", ln["reference_audio"], ln["reference_text"].strip())
        else:
            voice = (ln["instruction"].strip(), ln["seed"], ln["reference_text"].strip())
            if voice not in references:
                references.append(voice)
        # Breeze's template: a copied line with a direction (ref_edit_tata) or without one (ref_clone_tata).
        voices.setdefault(("direction" in ln, voice), []).append(ln)
    by_template: dict[tuple, list[dict]] = {}
    for (template, _), group in voices.items():
        by_template.setdefault(template, []).extend(group)
    batches = [group[i:i + BATCH_SIZE] for group in by_template.values() for i in range(0, len(group), BATCH_SIZE)]
    return references, batches + singles


# A voice's reference is kept between jobs (the owner: the panel sounds the same in every show; references were most
# of a job's time): one file per voice, named by its description, seed and words, made once and never changed.
REFERENCES_VERSION = 1


def references_dir() -> Path:
    """Where the voices' references are kept: SPEECH_REFERENCES_DIR, else references/ beside the service's code."""
    d = Path(os.environ.get("SPEECH_REFERENCES_DIR") or Path(__file__).resolve().parents[1] / "references")
    d.mkdir(parents=True, exist_ok=True)
    return d


def kept_reference(model, kept: Path, instruction: str, seed: int, text: str) -> Path:
    """The voice's reference: the kept one, or made now (written whole, then renamed, so a half file is never kept)."""
    key = hashlib.sha256(f"v{REFERENCES_VERSION}\0{instruction}\0{seed}\0{text}".encode()).hexdigest()[:24]
    path = kept / f"{key}.wav"
    if path.is_file():
        return path
    tmp = kept / f".{key}.{os.getpid()}.wav"
    model.speak(text, instruction, seed, tmp)
    tmp.replace(path)
    return path


def run(params, out_dir, job):
    """References first (one streamed generation per voice, with the voice's own seed, exactly as before), then the
    lines in batches (a batch's sampling starts from its first line's seed); a batch that fails fails the job, nothing
    is retried. Each line's step finishes when its batch does."""
    lines = check(params.get("lines"))
    out = Path(out_dir)
    from . import breeze

    model = breeze.shared()
    references, batches = plan(lines)
    made: dict[tuple, Path] = {}
    kept = references_dir()
    for instruction, seed, text in references:
        made[(instruction, seed, text)] = kept_reference(model, kept, instruction, seed, text)
    finished: dict[str, dict] = {}
    for batch in batches:
        steps = [job.step(ln["id"], ln["text"][:60]) if job else None for ln in batch]
        items = []
        for ln in batch:
            item = {"text": ln["text"], "out": out / "raw" / f"{ln['id']}.wav"}
            if "reference_audio" in ln:
                item.update(instruction=ln.get("direction"), ref_audio=Path(ln["reference_audio"]), ref_text=ln["reference_text"].strip())
            elif "reference_text" in ln:
                key = (ln["instruction"].strip(), ln["seed"], ln["reference_text"].strip())
                item.update(instruction=ln.get("direction"), ref_audio=made[key], ref_text=key[2])
            else:
                item.update(instruction=ln["instruction"])
            items.append(item)
        try:
            if len(items) == 1:  # as before batching: streamed, sampled from the line's own seed
                it = items[0]
                raws = [model.speak(it["text"], it["instruction"], batch[0]["seed"], it["out"], ref_audio=it.get("ref_audio"), ref_text=it.get("ref_text"))]
            else:
                raws = model.speak_batch(items, batch[0]["seed"])
        except Exception as e:
            for step in steps:
                if step:
                    step.fail(str(e))
            raise RuntimeError(f"speech: the batch of lines {[ln['id'] for ln in batch]} failed: {e}") from e
        for ln, raw, step in zip(batch, raws, steps):
            seconds = post.finish(raw, out / f"{ln['id']}.wav", tempo=float(ln.get("tempo", 1.0)))
            finished[ln["id"]] = {"id": ln["id"], "file": f"{ln['id']}.wav", "seconds": round(seconds, 3)}
            if step:
                step.done(f"{seconds:.1f} s", {"seconds": seconds}, [f"{ln['id']}.wav"])
    done = [finished[ln["id"]] for ln in lines]
    (out / "lines.json").write_text(json.dumps({"lines": done}))
    return {"file": str(out / "lines.json"), "kind": "json"}
