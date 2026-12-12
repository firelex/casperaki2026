"""Marbox interview: one take folder in, its side-by-side episode out (TAKE_DIR/episode.mp4).

Steps: plan her shots, cut her voice per shot, upload to casdgx01, render on the free GPUs, wait for each job, fetch
the shots, compose the video. The studio server on the Mac runs this over ssh after it has put the take here; every
line it prints is shown on the interview page. Needs H3_ENCODER_URL (the H3 text encoder on the Spark).

Usage: H3_ENCODER_URL=http://spark-fa14:8195 python3 make_episode.py TAKE_DIR
"""
import sys
import time

import compose
import interview as iv


def main(folder):
    t0 = time.time()
    take = iv.Take(folder)
    shots = take.shots()
    iv.log(f"STEP plan: {len(shots)} shots of her, {take.end:.1f} s in all")
    for n, a, b in shots:
        iv.log(f"  {n}: {a:.1f}-{b:.1f} s, says: " + " ".join(w["word"] for w in take.words_in(a, b)))
    iv.log("STEP audio: her voice per shot")
    iv.make_audio(take)
    iv.log("STEP upload: card, still and audio to casdgx01")
    iv.upload(take)
    iv.log("STEP render: MiniMax-H3 on casdgx01 (about 15 minutes per shot, in parallel)")
    jobs = iv.submit(take)
    outputs = iv.wait(jobs)
    iv.log("STEP fetch: her shots")
    iv.fetch(take, outputs)
    iv.log("STEP compose: the podcast video")
    out = compose.main(take)
    iv.log(f"DONE {out} in {(time.time() - t0) / 60:.1f} min")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    main(sys.argv[1])
