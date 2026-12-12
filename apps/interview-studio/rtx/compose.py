"""Marbox interview: the side-by-side podcast video (owner 2026-12-12: side by side, two scenes, a casting backing
track, laid out like a podcast on YouTube).

  intro   INTRO s: a title card over the start of the casting show's "The Grand Entrance".
  main    the call (recording seconds 0..END): the host's camera left, Marbox's H3 renders right (shots s1.. joined),
          a title bar, name tags, and a border lit round whoever is speaking (her: her timed words; the host: the
          noise gate's open spans from the call's timeline). Sound: the host's cleaned-up voice, her voice as it played
          (not H3's re-generated audio), "Poised and Ready" low underneath.
  outro   OUTRO s: an end card over the casting show's outro sting.

Usage: python3 compose.py TAKE_DIR [--end SECONDS]
  writes TAKE_DIR/episode.mp4 (her shots must be in TAKE_DIR/renders); --end cuts the conversation at that many seconds
  of the recording (voices fade out over 0.3 s there), e.g. before she is set off again by background noise
"""
import json
import os
import subprocess
import sys

from PIL import Image, ImageDraw, ImageFilter, ImageFont

import interview as iv

HERE = os.path.dirname(os.path.abspath(__file__))
FONT = os.path.expanduser("~/casperaki-data/videos/h3-chorus1/card/inter-600.ttf")
MUSIC = os.path.expanduser("~/casperaki-data/casting-music")
INTRO, OUTRO = 4.0, 4.4
W, H, FPS = 1920, 1080, 30
PW, PH, PY = 900, 792, 168           # panel size and top
LX, RX = 40, W - 40 - 900            # left (host) and right (Marbox) panel x
PINK, BG = (255, 79, 216), (13, 10, 18)
TITLE = "CASPERAKI SESSIONS"
HOST_NAME, HOST_ROLE = "Host", "Casperaki"
HOST_CENTER_X = 0.30                 # where the host sits in the camera picture (fraction of its width): the crop centres there
HER_NAME, HER_ROLE = "Marbox", "AI singer  ·  made with Casperaki"


def font(size):
    return ImageFont.truetype(FONT, size)


def spaced(d, xy, text, f, fill, spacing):
    x, y = xy
    for ch in text:
        d.text((x, y), ch, font=f, fill=fill)
        x += d.textlength(ch, font=f) + spacing


def background():
    img = Image.new("RGB", (W, H), BG)
    glow = Image.new("RGB", (W, H), BG)
    ImageDraw.Draw(glow).ellipse((W * 0.55, -H * 0.4, W * 1.3, H * 0.6), fill=(70, 18, 64))
    return Image.blend(img, glow.filter(ImageFilter.GaussianBlur(220)), 0.9)


def layout_png(path, episode):
    """The main section's still parts: background, title bar, panel frames and name tags (panels are cut out later)."""
    img = background().convert("RGBA")
    d = ImageDraw.Draw(img)
    spaced(d, (LX, 52), TITLE, font(40), PINK + (255,), 6)
    f = font(28)
    d.text((W - 40 - d.textlength(episode, font=f), 60), episode, font=f, fill=(255, 255, 255, 190))
    d.line((LX, 128, W - 40, 128), fill=(255, 255, 255, 40), width=2)
    for x, name, role in ((LX, HOST_NAME, HOST_ROLE), (RX, HER_NAME, HER_ROLE)):
        d.rounded_rectangle((x - 2, PY - 2, x + PW + 1, PY + PH + 1), 18, outline=(255, 255, 255, 30), width=2)
        d.text((x + 4, PY + PH + 22), name, font=font(36), fill=(255, 255, 255, 255))
        d.text((x + 4 + d.textlength(name, font=font(36)) + 18, PY + PH + 34), role, font=font(22),
               fill=(255, 255, 255, 150))
    img.save(path)


def card_png(path, lines):
    img = background()
    d = ImageDraw.Draw(img)
    y = H / 2 - sum(s for _t, s, _c in lines) * 0.75
    for text, size, colour in lines:
        f = font(size)
        sp = 8 if size < 80 else 4
        tw = sum(d.textlength(ch, font=f) + sp for ch in text) - sp
        spaced(d, ((W - tw) / 2, y), text, f, colour, sp)
        y += size * 1.5
    img.save(path)


def speaking_spans(take):
    """(her spans, host spans) in recording seconds."""
    her = []
    for w in take.words:
        if her and w["start"] - her[-1][1] < 0.35:
            her[-1][1] = w["end"]
        else:
            her.append([w["start"], w["end"]])
    host = [[y["startSec"], y["endSec"]] for y in take.timeline["you"]]
    return her, host


def enable(spans):
    return "+".join(f"between(t,{a:.2f},{b:.2f})" for a, b in spans) or "0"


def run(cmd):
    subprocess.run(cmd, check=True)


def her_video(take, work, path):
    """Her shots joined, each trimmed or padded to its exact length, at FPS."""
    parts = []
    for name, a, b in take.shots():
        src = os.path.join(take.renders, f"{name}.mp4")
        if not os.path.exists(src):
            raise FileNotFoundError(f"no render for {name}: {src}")
        part = os.path.join(work, f"her_{name}.mp4")
        run(["ffmpeg", "-v", "error", "-y", "-i", src, "-an", "-vf",
             f"fps={FPS},tpad=stop_mode=clone:stop_duration=1,trim=duration={b - a:.3f},setpts=PTS-STARTPTS",
             "-c:v", "libx264", "-crf", "14", "-preset", "fast", part])
        parts.append(part)
    lst = os.path.join(work, "her_parts.txt")
    open(lst, "w").write("".join(f"file '{p}'\n" for p in parts))
    run(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", lst, "-c", "copy", path])


def crop_to_panel(src_w, src_h, center_x=0.5):
    """Crop to the panel's aspect around center_x (kept inside the picture), then scale to the panel."""
    aspect = PW / PH
    if src_w / src_h > aspect:
        cw, ch = round(src_h * aspect / 2) * 2, src_h
    else:
        cw, ch = src_w, round(src_w / aspect / 2) * 2
    x = min(max(0, round(center_x * src_w - cw / 2)), src_w - cw)
    return f"crop={cw}:{ch}:{x}:{(src_h - ch) // 2},scale={PW}:{PH}:flags=lanczos"


def episode_label(take):
    """The title bar's right side: the call's date and her name, e.g. '12 DEC 2026  ·  MARBOX'."""
    import datetime
    d = datetime.datetime.fromisoformat(take.timeline["recordedAt"].replace("Z", "+00:00"))
    return f"{d.day} {d.strftime('%b').upper()} {d.year}  ·  MARBOX"


def main(take, end=None):
    if end is not None and not 0 < end <= take.end:
        raise ValueError(f"--end {end} is outside the recording (0 to {take.end} s)")
    work = os.path.join(take.dir, "work")
    os.makedirs(work, exist_ok=True)
    out = os.path.join(take.dir, "episode.mp4")
    end = take.end if end is None else end
    layout, intro, outro = (os.path.join(work, n) for n in ("layout.png", "intro.png", "outro.png"))
    layout_png(layout, episode_label(take))
    card_png(intro, [(TITLE, 44, PINK), ("MARBOX", 150, (255, 255, 255)), ("AI singer  ·  \"Hold Me Now\"", 40, (200, 200, 210))])
    card_png(outro, [(TITLE, 44, PINK), ("Thanks for watching", 80, (255, 255, 255)), ("Marbox is an AI singer made with Casperaki", 34, (200, 200, 210))])
    her = os.path.join(work, "her.mp4")
    her_video(take, work, her)
    cam = take.timeline["camera"]
    her_spans, host_spans = speaking_spans(take)
    # panel masks with round corners
    mask = Image.new("L", (PW, PH), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, PW - 1, PH - 1), 18, fill=255)
    mask_path = os.path.join(work, "mask.png")
    mask.save(mask_path)
    border = lambda x, spans, colour: (f"drawbox=x={x - 6}:y={PY - 6}:w={PW + 12}:h={PH + 12}:color={colour}:t=5:"
                                       f"enable='{enable(spans)}'")
    fc = ";".join([
        f"[0:v]loop=-1:1,fps={FPS},trim=duration={end:.3f},format=yuva420p[bg]",
        f"[1:v]fps={FPS},setpts=PTS-STARTPTS,{crop_to_panel(cam['width'], cam['height'], HOST_CENTER_X)},format=yuva420p[cam0]",
        f"[3:v]format=gray,loop=-1:1[m1]", f"[cam0][m1]alphamerge[cam]",
        f"[2:v]fps={FPS},setpts=PTS-STARTPTS,{crop_to_panel(iv.W, iv.H)},format=yuva420p[her0]",
        f"[3:v]format=gray,loop=-1:1[m2]", f"[her0][m2]alphamerge[herp]",
        f"[bg][cam]overlay={LX}:{PY}:shortest=1[a]", f"[a][herp]overlay={RX}:{PY}:shortest=1[b]",
        f"[b]{border(LX, host_spans, '0xFFFFFF@0.85')},{border(RX, her_spans, '0xFF4FD8')},format=yuv420p[main]",
    ])
    main_mp4 = os.path.join(work, "main.mp4")
    run(["ffmpeg", "-v", "error", "-y", "-loop", "1", "-i", layout, "-i", take.you, "-i", her,
         "-loop", "1", "-i", mask_path, "-filter_complex", fc, "-map", "[main]", "-t", f"{end:.3f}", "-r", str(FPS),
         "-c:v", "libx264", "-crf", "16", "-preset", "medium", "-pix_fmt", "yuv420p", main_mp4])
    cards = []
    for png, dur, name in ((intro, INTRO, "intro.mp4"), (outro, OUTRO, "outro.mp4")):
        p = os.path.join(work, name)
        run(["ffmpeg", "-v", "error", "-y", "-loop", "1", "-i", png, "-t", f"{dur:.3f}", "-r", str(FPS), "-vf",
             f"fade=in:st=0:d=0.6,fade=out:st={dur - 0.6:.2f}:d=0.6,format=yuv420p", "-c:v", "libx264", "-crf", "16", p])
        cards.append(p)
    lst = os.path.join(work, "video_parts.txt")
    open(lst, "w").write("".join(f"file '{p}'\n" for p in (cards[0], main_mp4, cards[1])))
    video = os.path.join(work, "video.mp4")
    run(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", lst, "-c", "copy", video])
    total = INTRO + end + OUTRO
    ms = lambda s: f"{s * 1000:.0f}"
    afc = ";".join([
        f"[0:a]aresample=48000,atrim=0:{end:.3f},afade=t=out:st={end - 0.3:.3f}:d=0.3,adelay={ms(INTRO)}:all=1[host]",
        f"[1:a]aresample=48000,loudnorm=I=-16:TP=-1.5:LRA=11,atrim=0:{end:.3f},afade=t=out:st={end - 0.3:.3f}:d=0.3,"
        f"adelay={ms(INTRO)}:all=1[her]",
        f"[2:a]aresample=48000,atrim=0:{INTRO + 3:.2f},afade=t=out:st={INTRO - 0.5:.2f}:d=3.5,volume=0.8[intro]",
        f"[3:a]aresample=48000,atrim=0:{end + 1:.2f},volume=0.07,afade=t=in:st=0:d=2,"
        f"afade=t=out:st={end - 1:.2f}:d=2,adelay={ms(INTRO)}:all=1[bed]",
        f"[4:a]aresample=48000,volume=0.8,adelay={ms(INTRO + end)}:all=1[outro]",
        "[host][her][intro][bed][outro]amix=inputs=5:normalize=0:duration=longest,"
        f"atrim=0:{total:.3f},alimiter=limit=0.89[mix]",
    ])
    run(["ffmpeg", "-v", "error", "-y", "-i", take.you_clean, "-i", take.her,
         "-i", os.path.join(MUSIC, "The Grand Entrance.mp3"), "-i", os.path.join(MUSIC, "Poised and Ready.mp3"),
         "-i", os.path.join(MUSIC, "outro.mp3"), "-i", video, "-filter_complex", afc, "-map", "5:v", "-map", "[mix]",
         "-c:v", "copy", "-c:a", "aac", "-b:a", "256k", "-shortest", out])
    print("wrote", out, flush=True)
    return out


if __name__ == "__main__":
    args = sys.argv[1:]
    if len(args) == 3 and args[1] == "--end":
        main(iv.Take(args[0]), float(args[2]))
    elif len(args) == 1:
        main(iv.Take(args[0]))
    else:
        raise SystemExit(__doc__)
