"""Shot cutting (rtx/interview.py): the fewest shots of at most 15 s, about equal, cut in gaps between her words.

Run: python3 -m unittest discover -s tests   (from apps/interview-studio)
"""
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "rtx"))
import interview as iv  # noqa: E402


def take(duration, words):
    d = tempfile.mkdtemp(prefix="marbox-interview-test-")
    json.dump({"durationSec": duration, "you": []}, open(os.path.join(d, "timeline.json"), "w"))
    json.dump([{"word": w, "start": s, "end": e} for w, s, e in words], open(os.path.join(d, "her_words.json"), "w"))
    return iv.Take(d)


def steady_speech(t0, t1, word=0.3, gap=0.1):
    out, t = [], t0
    while t + word <= t1:
        out.append(("la", round(t, 2), round(t + word, 2)))
        t += word + gap
    return out


class Shots(unittest.TestCase):
    def test_short_take_is_one_shot(self):
        t = take(12.0, steady_speech(2, 10))
        self.assertEqual(t.shots(), [("s1", 0.0, 12.0)])

    def test_shots_are_at_most_15_s_and_about_equal(self):
        t = take(44.47, steady_speech(6.5, 44))
        lengths = [b - a for _n, a, b in t.shots()]
        self.assertEqual(len(lengths), 3)
        self.assertTrue(all(x <= iv.MAX_SHOT + 1e-9 for x in lengths), lengths)
        self.assertLess(max(lengths) - min(lengths), 3.0, lengths)

    def test_cut_falls_in_the_widest_gap_near_the_target(self):
        words = steady_speech(0.5, 14.0) + steady_speech(15.0, 29.5)   # a 1 s pause around 14.4 s
        t = take(30.0, words)
        cut = t.cuts()[1]
        self.assertTrue(14.0 <= cut <= 15.0, cut)
        self.assertFalse(any(s < cut < e for _w, s, e in words), cut)

    def test_silent_take_is_refused(self):
        with self.assertRaises(ValueError):
            take(20.0, [])


if __name__ == "__main__":
    unittest.main()
