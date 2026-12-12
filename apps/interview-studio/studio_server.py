"""Marbox studio: the interview page plus the pipeline that turns a recorded call into the side-by-side episode.

Serves studio/index.html on http://localhost:8091. When a recorded call is hung up, the page uploads its three files
here; "Make video" then runs, in order:
  1. clean   the host's voice: DeepFilterNet3 noise removal, then high-pass, presence boost, compression, -16 LUFS
  2. words   her words with their times (faster-whisper small.en, word timestamps) from her voice track
  3. send    the take to the RTX (datigator), into the interview data folder's takes/
  4. render  on the RTX: rtx/make_episode.py from the Casperaki repo there (its master copy, apps/interview-studio):
             her H3 shots on casdgx01, then the podcast layout; its log streams here
  5. fetch   the episode back: TAKES/<take>/episode.mp4, and a copy in ~/Downloads
Takes are kept in ~/Movies/marbox-studio/<take>/. Each step fails loudly; the page shows the error and the log.

Run: python3 studio_server.py   (needs ffmpeg, uv, ssh access to roli79@datigator; the Sophon tunnel is separate)
"""
import json
import os
import re
import shlex
import shutil
import subprocess
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
PAGE_DIR = os.path.join(HERE, "studio")
TAKES = os.path.expanduser("~/Movies/marbox-studio")
DOWNLOADS = os.path.expanduser("~/Downloads")
RTX = "roli79@datigator"
RTX_CODE = "apps/casperaki/apps/interview-studio"              # this folder in Casperaki's master copy on the RTX
RTX_TAKES = "casperaki-data/videos/h3-marbox-interview/takes"  # takes on the RTX (data, not in git)
H3_ENCODER_URL = "http://spark-fa14:8195"
PORT = 8091
TAKE_FILES = ("you.webm", "marbox.webm", "timeline.json")
TAKE_NAME = re.compile(r"^[a-z0-9][a-z0-9-]{3,80}$")
CHAIN = ("highpass=f=80,equalizer=f=3000:t=o:w=1.6:g=6,highshelf=f=7000:g=4,"
         "acompressor=threshold=-26dB:ratio=3:attack=5:release=120,loudnorm=I=-16:TP=-1.5:LRA=11")
SSH = ["ssh", "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=30", RTX]

jobs = {}           # take -> {"state": "running"|"done"|"failed", "step": str, "log": [str], "error": str|None}
jobs_lock = threading.Lock()


def take_dir(take):
    if not TAKE_NAME.match(take):
        raise ValueError(f"bad take name: {take!r}")
    return os.path.join(TAKES, take)


def run(cmd, job, cwd=None):
    """Runs a command, adds its output to the job's log, raises with the output's tail if it fails."""
    p = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True)
    out = (p.stdout + p.stderr).strip()
    if out:
        add_log(job, *out.splitlines()[-6:])
    if p.returncode:
        raise RuntimeError(f"{' '.join(cmd[:3])} … failed ({p.returncode}): {out[-800:]}")
    return p.stdout


def add_log(job, *lines):
    with jobs_lock:
        job["log"].extend(lines)
        del job["log"][:-400]


def step(job, name):
    with jobs_lock:
        job["step"] = name
    add_log(job, f"== {name}")


def clean_voice(d, job):
    step(job, "clean: the host's voice (DeepFilterNet3 + podcast chain)")
    raw, df_dir = os.path.join(d, "you-raw.wav"), os.path.join(d, "df")
    run(["ffmpeg", "-v", "error", "-y", "-i", os.path.join(d, "you.webm"), "-vn", "-ac", "1", "-ar", "48000", raw], job)
    run(["uv", "run", "-q", "--python", "3.11", "--with", "deepfilternet", "--with", "torch==2.0.1", "--with",
         "torchaudio==2.0.2", "--with", "numpy<2", "deepFilter", raw, "-o", df_dir], job)
    cleaned = os.path.join(df_dir, "you-raw_DeepFilterNet3.wav")
    if not os.path.exists(cleaned):
        raise FileNotFoundError(f"DeepFilterNet wrote no {cleaned}")
    run(["ffmpeg", "-v", "error", "-y", "-i", cleaned, "-af", CHAIN, "-ar", "48000",
         os.path.join(d, "you-enhanced.wav")], job)


def time_words(d, job):
    step(job, "words: timing her words (faster-whisper)")
    run(["uv", "run", "-q", "--python", "3.12", "--with", "faster-whisper", "--with", "soundfile", "python",
         os.path.join(HERE, "mac", "her_words.py"), os.path.join(d, "marbox.webm"), os.path.join(d, "her_words.json")], job)


def send(take, d, job):
    step(job, "send: the take to the RTX")
    remote = f"{RTX_TAKES}/{take}"
    run(SSH + [f"mkdir -p {shlex.quote(remote)}"], job)
    files = [os.path.join(d, f) for f in (*TAKE_FILES, "you-enhanced.wav", "her_words.json")]
    run(["rsync", "-a", *files, f"{RTX}:{remote}/"], job)


def render(take, job):
    step(job, "render: her shots on casdgx01, then the podcast layout (about 20 minutes)")
    remote = f"{RTX_TAKES}/{take}"
    q = shlex.quote
    here = f'"$HOME"/{q(remote)}'
    start = (f"cd {q(RTX_CODE + '/rtx')} && rm -f {here}/make.exit && "
             f"(H3_ENCODER_URL={q(H3_ENCODER_URL)} nohup python3 -u make_episode.py {here} "
             f"> {here}/make.log 2>&1; echo $? > {here}/make.exit) > /dev/null 2>&1 < /dev/null &")
    run(SSH + [start], job)
    seen = 0
    while True:
        time.sleep(15)
        out = run_quiet(SSH + [f"cat {q(remote + '/make.log')} 2>/dev/null; echo '@@EXIT@@'; "
                               f"cat {q(remote + '/make.exit')} 2>/dev/null"])
        log_text, _, exit_text = out.partition("@@EXIT@@")
        lines = log_text.strip().splitlines()
        if len(lines) > seen:
            add_log(job, *lines[seen:])
            seen = len(lines)
        if exit_text.strip():
            if exit_text.strip() != "0":
                raise RuntimeError("make_episode.py failed on the RTX: " + " | ".join(lines[-5:]))
            return


def run_quiet(cmd):
    p = subprocess.run(cmd, capture_output=True, text=True)
    if p.returncode:
        raise RuntimeError(f"{' '.join(cmd[:4])} … failed: {(p.stdout + p.stderr)[-500:]}")
    return p.stdout


def fetch(take, d, job):
    step(job, "fetch: the episode")
    run(["rsync", "-a", f"{RTX}:{RTX_TAKES}/{take}/episode.mp4", os.path.join(d, "episode.mp4")], job)
    shutil.copy2(os.path.join(d, "episode.mp4"), os.path.join(DOWNLOADS, f"{take}.mp4"))
    add_log(job, f"saved {os.path.join(DOWNLOADS, take + '.mp4')}")


def make(take):
    d = take_dir(take)
    job = jobs[take]
    try:
        for f in TAKE_FILES:
            if not os.path.exists(os.path.join(d, f)):
                raise FileNotFoundError(f"the take has no {f}")
        clean_voice(d, job)
        time_words(d, job)
        send(take, d, job)
        render(take, job)
        fetch(take, d, job)
        with jobs_lock:
            job["state"], job["step"] = "done", "done"
    except Exception as e:  # noqa: BLE001 — the job's failure is reported to the page, with its log
        with jobs_lock:
            job["state"], job["error"] = "failed", f"{type(e).__name__}: {e}"
        add_log(job, f"FAILED: {type(e).__name__}: {e}")
        raise


def status(take):
    d = take_dir(take)
    with jobs_lock:
        job = jobs.get(take)
        s = dict(job, log=job["log"][-60:]) if job else {"state": "idle", "step": None, "log": [], "error": None}
    s["take"] = take
    s["files"] = sorted(f for f in os.listdir(d)) if os.path.isdir(d) else []
    s["video"] = f"/takes/{take}/episode.mp4" if os.path.exists(os.path.join(d, "episode.mp4")) else None
    return s


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=PAGE_DIR, **kw)

    def _json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _parts(self):
        return [p for p in self.path.split("?")[0].split("/") if p]

    def do_PUT(self):
        p = self._parts()
        if len(p) == 4 and p[:2] == ["api", "takes"] and p[3] in TAKE_FILES:
            d = take_dir(p[2])
            os.makedirs(d, exist_ok=True)
            n = int(self.headers["Content-Length"])
            with open(os.path.join(d, p[3]), "wb") as f:
                left = n
                while left:
                    chunk = self.rfile.read(min(left, 1 << 20))
                    if not chunk:
                        raise ConnectionError(f"upload of {p[3]} ended after {n - left} of {n} bytes")
                    f.write(chunk)
                    left -= len(chunk)
            return self._json(200, {"saved": os.path.join(d, p[3]), "bytes": n})
        self._json(404, {"error": "no such upload"})

    def do_POST(self):
        p = self._parts()
        if len(p) == 4 and p[:2] == ["api", "takes"] and p[3] == "make":
            take = p[2]
            take_dir(take)
            with jobs_lock:
                if take in jobs and jobs[take]["state"] == "running":
                    return self._json(409, {"error": "already running"})
                jobs[take] = {"state": "running", "step": "starting", "log": [], "error": None}
            threading.Thread(target=make, args=(take,), daemon=True).start()
            return self._json(202, status(take))
        self._json(404, {"error": "no such action"})

    def do_GET(self):
        p = self._parts()
        if len(p) == 4 and p[:2] == ["api", "takes"] and p[3] == "status":
            return self._json(200, status(p[2]))
        if p == ["api", "takes"]:
            names = sorted((n for n in os.listdir(TAKES) if TAKE_NAME.match(n)), reverse=True) if os.path.isdir(TAKES) else []
            return self._json(200, {"takes": [status(n) for n in names]})
        if len(p) == 3 and p[0] == "takes" and p[2] == "episode.mp4":
            path = os.path.join(take_dir(p[1]), "episode.mp4")
            if not os.path.exists(path):
                return self._json(404, {"error": "no episode yet"})
            return self._send_file(path, "video/mp4")
        return super().do_GET()

    def _send_file(self, path, ctype):
        size = os.path.getsize(path)
        rng = self.headers.get("Range")
        start, end = 0, size - 1
        if rng:
            m = re.match(r"bytes=(\d*)-(\d*)", rng)
            if m.group(1):
                start = int(m.group(1))
            if m.group(2):
                end = min(int(m.group(2)), size - 1)
            self.send_response(206)
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        else:
            self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        self.end_headers()
        with open(path, "rb") as f:
            f.seek(start)
            left = end - start + 1
            while left:
                chunk = f.read(min(left, 1 << 20))
                self.wfile.write(chunk)
                left -= len(chunk)


if __name__ == "__main__":
    os.makedirs(TAKES, exist_ok=True)
    print(f"Marbox studio on http://localhost:{PORT}  (takes in {TAKES})", flush=True)
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
