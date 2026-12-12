"""Marbox interview: her side, rendered by MiniMax-H3 on casdgx01, lip-synced to her voice as it played in the call.

A take is a folder holding the interview page's three files, renamed by the studio server: you.webm (host camera and
raw microphone), marbox.webm (her voice as it played), timeline.json (her replies, the host's speaking spans, the
persona and voice), plus her_words.json (her words timed by faster-whisper) and you-enhanced.wav (the host's voice
cleaned up), both made on the Mac by studio_server.py.

Her side is cut into the fewest shots of at most MAX_SHOT seconds, about equal, each cut at the widest gap between her
words near its target. Every shot starts from the same studio still (stills/studio.png, MiniMax-H3-Image from her
model card) and is given her voice for that stretch, copied unchanged, with her exact words and when she speaks them.

Usage: python3 interview.py plan TAKE_DIR      print the shots, their spoken spans and words
"""
import json
import os
import subprocess
import sys
import time
import urllib.request

H3_CHAT = "/mnt/d/apps/h3-chat"     # the RTX's H3 graph builder (graph.py, shot_plan.py), loaded only to render
DATA = os.path.expanduser("~/casperaki-data/videos/h3-marbox-interview")   # stills and takes (data, not in git)
CARD = os.path.expanduser("~/casperaki-data/videos/h3-marbox/cards/marbox_model_card.png")
STILL = os.path.join(DATA, "stills", "studio.png")
REMOTE_IO = "mstrasser@casdgx01:casperaki-h3/io/"
SUB = "marbox-interview"            # the folder under casdgx01's ComfyUI input/ and output/
W, H, FPS = 1344, 768, 24
MAX_SHOT = 15.0
PORTS = [18300 + g for g in range(8)]   # casdgx01's GPUs 0-7, tunnelled to this machine
WHO = ("a young woman, the singer Marbox: a messy, choppy bob dyed in faded, grungy rainbow colours with dark roots, "
       "green eyes, smeared black and neon-green eyeliner, smudged hot-pink lipstick, wearing a cracked iridescent "
       "plastic jacket with patches and safety pins over a torn neon-yellow mesh top, black headphones around her neck")
STYLE = ("a podcast interview filmed in a small, moody studio: a static camera on a tripod, soft key light, warm pink "
         "neon behind, shallow depth of field, gentle film grain")
# Episode 1's middle shot came out as a close-up although asked for a medium shot: the framing is now stated firmly.
FRAMING = ("The framing stays exactly as in <Picture 2> for the whole shot: the same distance and size, her head and "
           "shoulders and the microphone as in that picture; no zoom, no push-in, no cut, no camera movement.")


def log(*a):
    print(*a, flush=True)


class Take:
    def __init__(self, folder):
        self.dir = os.path.abspath(folder)
        self.name = os.path.basename(self.dir)
        self.timeline = json.load(open(os.path.join(self.dir, "timeline.json")))
        self.words = json.load(open(os.path.join(self.dir, "her_words.json")))
        self.you = os.path.join(self.dir, "you.webm")
        self.her = os.path.join(self.dir, "marbox.webm")
        self.you_clean = os.path.join(self.dir, "you-enhanced.wav")
        self.audio = os.path.join(self.dir, "audio")
        self.renders = os.path.join(self.dir, "renders")
        self.start = 0.0
        self.end = round(self.timeline["durationSec"], 2)
        if not self.words:
            raise ValueError(f"{self.name}: her_words.json is empty: she said nothing that was heard")

    def cuts(self):
        """The fewest shots of at most MAX_SHOT, about equal; each cut at the widest gap between her words within
        1.5 s of its target, never making a shot longer than MAX_SHOT (at the target when she is silent there)."""
        n = int(-(-(self.end - self.start) // MAX_SHOT))
        out = [self.start]
        for k in range(1, n):
            target = self.start + (self.end - self.start) * k / n
            lo = max(target - 1.5, self.end - MAX_SHOT * (n - k))
            hi = min(target + 1.5, out[-1] + MAX_SHOT)
            gaps = [(b["start"] - a["end"], (a["end"] + b["start"]) / 2) for a, b in zip(self.words, self.words[1:])
                    if lo <= (a["end"] + b["start"]) / 2 <= hi]
            inside = [w for w in self.words if w["start"] < hi and w["end"] > lo]
            out.append(round(target if not inside or not gaps else max(gaps)[1], 2))
        return out + [self.end]

    def shots(self):
        c = self.cuts()
        return [(f"s{i + 1}", a, b) for i, (a, b) in enumerate(zip(c, c[1:]))]

    def words_in(self, a, b):
        return [w for w in self.words if a <= (w["start"] + w["end"]) / 2 < b]

    def spans(self, a, b):
        """Where she speaks within the shot (shot seconds), gaps under 0.35 s bridged."""
        out = []
        for w in self.words_in(a, b):
            s, e = max(0.0, w["start"] - a), min(b - a, w["end"] - a)
            if out and s - out[-1][1] < 0.35:
                out[-1][1] = e
            else:
                out.append([s, e])
        return out

    def remote(self, name):
        """A shot's file name on casdgx01 (flat, the take's name first, so takes never collide)."""
        return f"{self.name}_{name}"


def prompt(take, a, b):
    ws = " ".join(w["word"] for w in take.words_in(a, b))
    sp = ", ".join(f"{s:.1f} s to {e:.1f} s" for s, e in take.spans(a, b))
    d = ("Static medium shot: <Subject 1> sits at the microphone in the podcast studio, talking with an interviewer who "
         "is off-camera to the left; the camera does not move and nobody else appears. " + FRAMING)
    if ws:
        speech = (f" <Subject 1> (S1) is speaking only from {sp}, lips matching every syllable of <Audio 1>: "
                  f"<d>[English] {ws}</d> Her lips stay closed whenever <Audio 1> is silent: then she listens to the "
                  "interviewer, with small nods, blinks and natural reactions.")
    else:
        speech = (" <Subject 1> keeps her mouth closed and speaks no words: she listens to the interviewer, with small "
                  "nods, blinks and natural reactions.")
    return "\n\n".join([
        "subject_definitions:\n"
        f"<Subject 1> is {WHO}, from <Picture 1>.\n"
        "<Picture 2> is the first frame of [Shot 1]: the shot begins exactly from it.\n"
        "<Audio 1> is the speaking voice of <Subject 1> (S1): the exact words and timing.",
        f"summary:\n[keyframe completion + reference generation + audio reuse] One continuous shot of {STYLE}: {d}",
        "retention_analysis:\n"
        "<Subject 1> (appears in [Shot 1]): fully_preserved - face, hair, make-up and clothes.\n"
        "<Picture 2> ([Shot 1] first frame): fully_preserved - the shot begins exactly from it, with the studio, its "
        "light and its framing.\n"
        "<Audio 1>: partially_copy - copied 1:1 as the speech of <Subject 1> (S1); nothing is added.",
        f"detailed_description:\n{STYLE[0].upper() + STYLE[1:]}.\n[Shot 1] {d}{speech} Natural, relaxed, restrained acting.",
        "overall_soundscape:\nThe speech from <Audio 1>, unchanged; the quiet room tone of the studio.",
        "non_diegetic_music:\nNone.",
    ])


def make_audio(take):
    os.makedirs(take.audio, exist_ok=True)
    for name, a, b in take.shots():
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", f"{a:.3f}", "-i", take.her, "-t", f"{b - a:.3f}",
                        "-ac", "2", "-ar", "44100", "-af", "apad", "-t", f"{b - a:.3f}",
                        os.path.join(take.audio, f"{take.remote(name)}.wav")], check=True)


def upload(take):
    files = [CARD, STILL] + [os.path.join(take.audio, f"{take.remote(n)}.wav") for n, _a, _b in take.shots()]
    subprocess.run(["rsync", "-a", *files, f"{REMOTE_IO}input/{SUB}/"], check=True)


def _get(port, path):
    return json.load(urllib.request.urlopen(f"http://127.0.0.1:{port}{path}", timeout=10))


def free_ports():
    """casdgx01 GPUs whose ComfyUI answers, idle ones first (busy ones only queue the job behind others' work)."""
    up = []
    for p in PORTS:
        try:
            q = _get(p, "/queue")
        except OSError:
            continue
        up.append((len(q["queue_running"]) + len(q["queue_pending"]), p))
    if not up:
        raise RuntimeError("no casdgx01 ComfyUI answers on ports 18300-18307 (are the tunnels up?)")
    return [p for _n, p in sorted(up)]


def submit(take):
    sys.path.insert(0, H3_CHAT)
    from graph import build_graph
    from shot_plan import ShotPlan
    if "H3_ENCODER_URL" not in os.environ:
        raise RuntimeError("H3_ENCODER_URL is not set (the H3 text encoder on the Spark, http://spark-fa14:8195)")
    ports = free_ports()
    jobs = []
    for j, (name, a, b) in enumerate(take.shots()):
        plan = ShotPlan(integrated_multimodal_description="", overall_soundscape="", non_diegetic_music="",
                        duration_seconds=round(b - a, 3), width=W, height=H, note=f"marbox interview {take.name} {name}")
        g = build_graph(plan, seed=8600 + int(name[1:]), references=[
            f"{SUB}/{os.path.basename(CARD)}", f"{SUB}/{os.path.basename(STILL)}"],
            reference_audios=[f"{SUB}/{take.remote(name)}.wav"])
        g["5"]["inputs"]["prompt"] = prompt(take, a, b)
        g["15"]["inputs"]["filename_prefix"] = f"{SUB}/{take.remote(name)}"
        g["1"]["inputs"]["unet_name"] = "minimax_h3_ref2va_int8_convrot.safetensors"
        g["2"] = {"class_type": "CLIPLoader",
                  "inputs": {"clip_name": "qwen3vl_32b_minimax_h3_int8_convrot.safetensors", "type": "minimax"}}
        port = ports[j % len(ports)]
        req = urllib.request.Request(f"http://127.0.0.1:{port}/prompt", headers={"Content-Type": "application/json"},
                                     data=json.dumps({"prompt": g, "client_id": f"marbox-interview-{take.name}"}).encode())
        out = json.load(urllib.request.urlopen(req, timeout=30))
        if out.get("node_errors"):
            raise RuntimeError(f"{name} rejected: {out['node_errors']}")
        jobs.append((name, port, out["prompt_id"]))
        log(f"submitted {name} ({b - a:.1f} s) to GPU {port - 18300}")
    return jobs


def wait(jobs, poll=20):
    """Waits for every job to finish; returns {shot name: its output file name}. A failed job raises."""
    done, t0 = {}, time.time()
    while len(done) < len(jobs):
        for name, port, pid in jobs:
            if name in done:
                continue
            h = _get(port, f"/history/{pid}")
            if pid not in h:
                continue
            st = h[pid]["status"]
            if st.get("status_str") != "success":
                raise RuntimeError(f"{name} failed on GPU {port - 18300}: {json.dumps(st.get('messages'))[-1500:]}")
            files = [f for o in h[pid]["outputs"].values() for f in o.get("images", []) if f["filename"].endswith(".mp4")]
            if len(files) != 1:
                raise RuntimeError(f"{name}: expected one mp4 output, got {files}")
            done[name] = files[0]["filename"]
            log(f"rendered {name} in {(time.time() - t0) / 60:.1f} min")
        if len(done) < len(jobs):
            time.sleep(poll)
    return done


def fetch(take, outputs):
    os.makedirs(take.renders, exist_ok=True)
    for name, fname in outputs.items():
        subprocess.run(["rsync", "-a", f"{REMOTE_IO}output/{SUB}/{fname}", os.path.join(take.renders, f"{name}.mp4")],
                       check=True)


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] != "plan":
        raise SystemExit(__doc__)
    t = Take(sys.argv[2])
    for n, a, b in t.shots():
        log(f"{n}: {a:.2f}-{b:.2f} ({b - a:.2f} s) speaks {[[round(s, 2), round(e, 2)] for s, e in t.spans(a, b)]}")
        log("   " + " ".join(w["word"] for w in t.words_in(a, b)))
