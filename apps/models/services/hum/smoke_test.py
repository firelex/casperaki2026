"""Smoke test for the hum service (POST /transcribe), against labelled clips.

  services/hum/.venv/bin/python services/hum/smoke_test.py [--url http://127.0.0.1:16510]

1. A real hum (HumTrans test, a woman's recording, so the score octave is the sung one) in free mode.
2. A synthetic hum (round three test, 4/4, steady "perfect" timing) in click mode, with its labelled tempo and
   first downbeat.
3. The song's metre (beats_per_bar, time_signature) is required: a request without it is answered 400; in click mode
   with beats_per_bar 3 a synthetic 3/4 hum's downbeats are every third beat; in free mode the bar the tracker hears
   (beatsPerBar) is measured over the perfect-timing 3/4 and 4/4 clips of round three (made by the hum-beats
   generator). Measured 2026-12-19: 3/4 clips heard as 3 in 7 of 20, 4/4 clips as 3 in 13 of 47: the downbeat
   activations of the hum model are too weak to tell the metre (hum-beats REPORT.md: downbeat F about 0.3), so the
   rate is printed, not required.
Prints beat F-measure (70 ms), note accuracy (right MIDI pitch, onset within 100 ms) and latency. Exits non-zero
when a request fails or a score is clearly broken (beat F < 0.5 in click mode, no note right).
"""
import argparse
import glob
import json
import sys
import time
import urllib.request
import uuid

import mir_eval
import numpy as np

DATA = "/mnt/d/casperaki-data/hum-beats"


FOUR = {"beats_per_bar": 4, "time_signature": "4/4"}
THREE = {"beats_per_bar": 3, "time_signature": "3/4"}


def first_clip(meter, timing="perfect"):
    for f in sorted(glob.glob(f"{DATA}/r3/test/*.json")):
        s = json.load(open(f))
        if s["meter"] == meter and s["timing"] == timing:
            return f, s
    raise SystemExit(f"no {meter} {timing}-timing clip in r3/test")


def post(url, wav, fields, expect=200):
    boundary = uuid.uuid4().hex
    parts = []
    for k, v in fields.items():
        parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
    parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="audio"; filename="a.wav"\r\n'
                 f"Content-Type: audio/wav\r\n\r\n".encode() + open(wav, "rb").read() + b"\r\n")
    parts.append(f"--{boundary}--\r\n".encode())
    req = urllib.request.Request(url + "/transcribe", data=b"".join(parts),
                                 headers={"content-type": f"multipart/form-data; boundary={boundary}"})
    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            out = json.loads(r.read())
    except urllib.error.HTTPError as e:
        if e.code == expect:
            return json.loads(e.read()), time.perf_counter() - t0
        raise SystemExit(f"HTTP {e.code}: {e.read().decode()}") from None
    if expect != 200:
        raise SystemExit(f"expected HTTP {expect}, got 200")
    return out, time.perf_counter() - t0


def note_score(ref, est):
    if not est:
        return 0.0
    ri = np.array([[n[0], n[0] + 0.1] for n in ref])
    rp = mir_eval.util.midi_to_hz(np.array([n[1] for n in ref], dtype=float))
    ei = np.array([[n["onsetSec"], n["offsetSec"]] for n in est])
    ep = mir_eval.util.midi_to_hz(np.array([n["midi"] for n in est], dtype=float))
    p, r, f, _ = mir_eval.transcription.precision_recall_f1_overlap(ri, rp, ei, ep, onset_tolerance=0.1, pitch_tolerance=50,
                                                                     offset_ratio=None)
    return r


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://127.0.0.1:16510")
    args = ap.parse_args()
    ok = True

    # 1. real hum, free mode
    wav = f"{DATA}/test-humtrans/F01_0024_0001_2.wav"
    m = json.load(open(wav[:-4] + ".json"))
    lab = np.loadtxt(wav[:-4] + ".beats", ndmin=2)
    out, sec = post(args.url, wav, {"mode": "free", **FOUR})
    bf = mir_eval.beat.f_measure(mir_eval.beat.trim_beats(lab[:, 0]), mir_eval.beat.trim_beats(np.array(out["beats"])))
    ref = [(n["onset"], n["midi"]) for n in m["notes"]]
    nr = note_score(ref, out["notes"])
    print(f"free  {m['clip_id']}: {sec*1000:.0f} ms (service {out['tookMs']} ms); bpm {out['bpm']:.1f} (label {m['bpm']:.1f}); "
          f"beat F {bf:.2f}; notes {len(out['notes'])} (ref {len(ref)}), right {nr:.0%}; key {out['key']}")
    ok &= nr > 0

    # 2. synthetic hum, click mode
    f, s = first_clip("4/4")
    lab = np.loadtxt(f[:-5] + ".beats", ndmin=2)
    first = float(lab[lab[:, 1] == 1][0, 0])
    out, sec = post(args.url, f[:-5] + ".wav", {"mode": "click", "bpm": s["bpm"], "firstBeatSec": first, **FOUR})
    bf = mir_eval.beat.f_measure(mir_eval.beat.trim_beats(lab[:, 0]), mir_eval.beat.trim_beats(np.array(out["beats"])))
    ref = [(n["performed_onset"], n["midi"]) for n in s["notes"] if n["performed_onset"] is not None]
    nr = note_score(ref, out["notes"])
    print(f"click {s['clip_id']}: {sec*1000:.0f} ms (service {out['tookMs']} ms); bpm {out['bpm']:.1f}; beat F {bf:.2f}; "
          f"notes {len(out['notes'])} (ref {len(ref)}), right {nr:.0%}; key {out['key']} (label {s['key']})")
    ok &= bf >= 0.5 and nr > 0

    # 3. the metre: required (400 without it); the bar heard in free hums measured; click-mode bars of 3
    for missing in ("beats_per_bar", "time_signature"):
        fields = {"mode": "free", **{k: v for k, v in FOUR.items() if k != missing}}
        err, _ = post(args.url, wav, fields, expect=400)
        print(f"no {missing}: 400 {err['error']}")
        ok &= missing in err["error"]
    heard = {"3/4": [], "4/4": []}
    for c in sorted(glob.glob(f"{DATA}/r3/test/*.json"))[:1500]:
        m = json.load(open(c))
        if m["timing"] == "perfect" and m["meter"] in heard:
            out, _ = post(args.url, c[:-5] + ".wav", {"mode": "free", **FOUR})
            ok &= out["beatsPerBar"] in (3, 4)
            heard[m["meter"]].append(out["beatsPerBar"])
    for meter, got in heard.items():
        print(f"free, {meter} clips: heard as 3 beats a bar in {got.count(3)} of {len(got)}")
    f, s = first_clip("3/4")
    lab = np.loadtxt(f[:-5] + ".beats", ndmin=2)
    out, _ = post(args.url, f[:-5] + ".wav", {"mode": "free", **THREE})
    bf = mir_eval.beat.f_measure(mir_eval.beat.trim_beats(lab[:, 0]), mir_eval.beat.trim_beats(np.array(out["beats"])))
    print(f"free 3/4 {s['clip_id']} on a 3/4 grid: beat F {bf:.2f}, {len(out['downbeats'])} downbeats")
    ok &= bf >= 0.5
    first = float(lab[lab[:, 1] == 1][0, 0])
    out, _ = post(args.url, f[:-5] + ".wav", {"mode": "click", "bpm": s["bpm"], "firstBeatSec": first, **THREE})
    print(f"click 3/4 {s['clip_id']}: beatsPerBar {out['beatsPerBar']}; downbeats every 3rd beat: "
          f"{out['downbeats'] == out['beats'][::3]}")
    ok &= out["beatsPerBar"] == 3 and out["downbeats"] == out["beats"][::3]
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
