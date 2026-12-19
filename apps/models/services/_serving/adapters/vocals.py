"""Adapter: vocals (sing a song's vocal arrangement in the background; transcribe a recording into the Vocal lane;
make a new singer from a recording).

One service, six stages chosen by params["stage"]:
  sing        SoulX-Singer sings every section's lead from the Vocal lane, the backing vocals are the lead re-pitched
              with SoulX-Singer-SVC, every take through the vocal chain (Sing)
  transcribe  a recording the user brings of one section transcribed into notes for its Vocal lane (Transcribe melody)
  add_singer  a recording the user uploads made into a singer: cleaned, its silences cut, a ~10 s voice reference
              chosen and described for SoulX-Singer, and a test line sung in the new voice (Add a singer)
  clean       an uploaded or recorded track cleaned with the ticked steps: voice separation, room de-reverb, the
              vocal chain (Clean up...)
  fx          vocal effects on a section's take (telephone, underwater, stutter, tape stop, hard tune, delay throw,
              reverse swell): one patch per moment (Add vocal FX); with the loose take, each patch's loose version too
  fx_loose    loose versions of patches made before (put onto the as-sung take)
Models load per job inside the stage and are released after it (one GPU); `load` loads nothing heavy.
Code and weights are referenced by absolute path in vocals/pipeline/paths.py (see vocals/README.md).
"""
from __future__ import annotations

import sys
from pathlib import Path

import adapter_common as common

SERVICE_DIR = Path(__file__).resolve().parents[2] / "vocals"
STAGES = ("sing", "adlibs", "transcribe", "add_singer", "clean", "fx", "fx_loose")
# The stages that work in the song's bars and beats: their requests name the song's metre (`beats_per_bar`,
# `time_signature`, adapter_common.metre), common time included; a request without it is answered 400 (check_request).
METRE_STAGES = ("sing", "adlibs", "transcribe", "fx")

MANIFEST = {
    "id": "vocals",
    "label": "Vocals (sing and transcribe)",
    "description": "Sings a song's vocal arrangement (SoulX-Singer, SoulX-Singer-SVC), transcribes recordings (vocal separation, pitch) and makes new singers from recordings.",
    "kind": "json",
    "category": "model",
    "python": "3.10",
    "venv": ".venv",
    "setup": [
        ["$UV", "venv", "--python", "3.10", ".venv"],
        ["$UV", "pip", "install", "--python", ".venv/bin/python", "--index-strategy", "unsafe-best-match",
         "-r", "requirements.txt"],
    ],
    "setup_in_repo": False,
    "params": {},
}


def load(ctx):
    if str(SERVICE_DIR) not in sys.path:
        sys.path.insert(0, str(SERVICE_DIR))
    from pipeline import paths

    # SoulX-Singer (`import soulxsinger`, and `preprocess.tools` for its pitch extractor) and BS-RoFormer (`models.bs_roformer`, `utils`) are code folders, not packages.
    for code in (paths.SOULX_REPO, paths.BS_ROFORMER_CODE):
        if not code.is_dir():
            raise SystemExit(f"vocals: missing code folder {code}")
        if str(code) not in sys.path:
            sys.path.append(str(code))
    ctx.log("vocals: ready (models load per job)")
    return {"service_dir": SERVICE_DIR}


def check_request(params):
    """Run by the harness on POST /generate before the job is queued: a request of a METRE_STAGES stage without the
    song's metre (or with a wrong one) is answered 400 at once."""
    if not isinstance(params, dict):
        raise common.RequestError(400, "vocals: the params must be a JSON object.")
    if params.get("stage") in METRE_STAGES:
        common.metre(params, form=False)


def generate(handle, params, out_dir, job):
    stage = params.get("stage")
    if stage not in STAGES:
        raise ValueError(f"vocals: unknown stage {stage!r}; expected one of {list(STAGES)}")
    # Imported per stage so each stage's heavy imports load only when it runs.
    if stage == "sing":
        from pipeline import sing as module
    elif stage == "adlibs":
        from pipeline import adlibs as module
    elif stage == "add_singer":
        from pipeline import add_singer as module
    elif stage == "clean":
        from pipeline import clean as module
    elif stage == "fx":
        from pipeline import fx as module
    elif stage == "fx_loose":
        from pipeline import fx

        return fx.run_loose(params, out_dir, job)
    else:
        from pipeline import transcribe as module
    return module.run(params, out_dir, job)
