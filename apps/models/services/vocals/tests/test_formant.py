"""The formant shift on a sung take (pipeline.formant; owner 2026-12-10: the cartoon singer is Female singer 1 sung,
then its formants raised 3 semitones with Praat's Change gender; "we can definitely not use a vocoder")."""
import numpy as np
import pytest

from pipeline import formant

SR = 44100


def vowel(seconds=1.0, f0=220.0):
    """A sung "ah" on one pitch: harmonics of f0 shaped by formants at 700 and 1200 Hz."""
    t = np.arange(int(seconds * SR)) / SR
    x = sum(np.exp(-((k * f0 - 700) / 150) ** 2 - 0) * np.sin(2 * np.pi * k * f0 * t) + np.exp(-((k * f0 - 1200) / 200) ** 2) * np.sin(2 * np.pi * k * f0 * t) for k in range(1, 40))
    return (0.3 * x / np.abs(x).max()).astype(np.float32)


def centroid(y):
    s = np.abs(np.fft.rfft(y * np.hanning(len(y))))
    f = np.fft.rfftfreq(len(y), 1 / SR)
    return float((s * f).sum() / s.sum())


def pitch(y):
    import parselmouth
    p = parselmouth.Sound(y.astype(np.float64), SR).to_pitch(pitch_floor=75, pitch_ceiling=1000).selected_array["frequency"]
    return float(np.median(p[p > 0]))


def test_raises_the_formants_and_keeps_pitch_and_length():
    x = vowel()
    y = formant.shift(x, SR, 3)
    assert y.shape == x.shape and y.dtype == np.float32
    assert centroid(y) / centroid(x) == pytest.approx(2 ** (3 / 12), rel=0.08)
    assert 1200 * abs(np.log2(pitch(y) / pitch(x))) < 10


def test_no_shift_is_the_take_itself():
    x = vowel()
    assert formant.shift(x, SR, 0) is x


def test_a_take_must_be_mono():
    with pytest.raises(ValueError, match="mono"):
        formant.shift(np.zeros((100, 2), np.float32), SR, 3)
