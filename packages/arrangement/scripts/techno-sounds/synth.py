"""Synthesized techno sounds for Casperaki Techno (owner 2026-12-02: "Synthesize the techno sounds yourself").

Writes, into <out dir>, one file per sound in the sample library's layout and naming
(<family>/<lowLevel>/<family> - <lowLevel> - edm - casperakiSynth - <preset>.wav):
  - drum one-shots: kicks (909 punch, rumble, hard), closed and open hats, clap, rim, ride;
  - basses on the library's bass grid (bassNotes.json: 8 long notes of 4 s from 0.5 s, then 8 short notes of 0.25 s;
    the grid's 'c2' sounds as MIDI 24): an acid bass (saw through a resonant filter with an envelope) and a rumble sub;
  - synths on the pad-and-synth grid (padAndSynthNotes.json: 17 notes of 4.8 s, 'c2' = MIDI 36): a techno stab and a
    dark pad.
Levels as the library's: drums about -19 LUFS, tonal sounds -24 LUFS (normalised after rendering, by ffmpeg in
make.sh). Deterministic (fixed seeds).

usage: python synth.py <out dir>
"""
import json
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

SR = 44100
rng = np.random.default_rng(2026_12_02)
GRIDS = Path(__file__).resolve().parents[4] / 'packages/engine-adapter/data/vst-slice-timings'


def t(sec):
    return np.arange(int(sec * SR)) / SR


def exp_env(sec, decay):
    return np.exp(-t(sec) / decay)


def onepole_lp(x, hz):
    a = np.exp(-2 * np.pi * hz / SR)
    y = np.empty_like(x)
    acc = 0.0
    for i, v in enumerate(x):
        acc = (1 - a) * v + a * acc
        y[i] = acc
    return y


def svf(x, cutoff, res):
    """Chamberlin state-variable low-pass; cutoff (Hz) may vary per sample."""
    cutoff = np.broadcast_to(np.asarray(cutoff, dtype=float), x.shape)
    q = 1.0 - res  # 0 (self-oscillating) .. 1 (no resonance)
    low = band = 0.0
    out = np.empty_like(x)
    for i, v in enumerate(x):
        f = 2 * np.sin(np.pi * min(cutoff[i], SR / 6) / SR)
        low += f * band
        high = v - low - q * band
        band += f * high
        out[i] = low
    return out


def bandpass(x, lo, hi):
    return onepole_lp(x, hi) - onepole_lp(onepole_lp(x, hi), lo)


def saw(freq, sec, detune=0.0, phase=0.0):
    ph = (phase + np.cumsum(np.full(int(sec * SR), freq * (1 + detune) / SR))) % 1.0
    # a little band-limiting: soften the edge
    return onepole_lp(2 * ph - 1, min(12000, freq * 40))


def stereo(x, width=0.0, delay_ms=0.0):
    if width == 0.0:
        return np.stack([x, x], axis=1)
    d = int(delay_ms * SR / 1000)
    r = np.concatenate([np.zeros(d), x])[: len(x)]
    return np.stack([x * (1 - width / 2) + r * width / 2, r * (1 - width / 2) + x * width / 2], axis=1)


# ---- drums -------------------------------------------------------------------------------------------------------

def kick(sec=0.5, start_hz=160, end_hz=48, sweep=0.035, decay=0.30, click=0.6, drive=1.6):
    tt = t(sec)
    freq = end_hz + (start_hz - end_hz) * np.exp(-tt / sweep)
    body = np.sin(2 * np.pi * np.cumsum(freq) / SR) * np.exp(-tt / decay)
    clk = bandpass(rng.standard_normal(len(tt)), 1500, 6000) * np.exp(-tt / 0.004) * click
    return np.tanh(drive * (body + clk)) / np.tanh(drive)


def rumble_kick():
    """A kick whose tail rumbles: the kick through a dark, decaying 'reverb' (filtered noise convolution) low-passed."""
    k = kick(sec=1.2, decay=0.25, drive=2.2)
    ir = onepole_lp(rng.standard_normal(int(0.9 * SR)), 900) * exp_env(0.9, 0.25)
    tail = np.convolve(k, ir)[: len(k)]
    tail = onepole_lp(onepole_lp(tail, 140), 140)
    tail /= np.abs(tail).max()
    # the rumble swells after the hit (as a ducked reverb does)
    swell = np.clip(t(1.2) / 0.12, 0, 1)
    return np.tanh(1.5 * (k + 0.8 * tail * swell))


METAL = [205.3, 304.4, 369.6, 522.7, 540.0, 800.0]


def metal(sec, scale=1.0):
    tt = t(sec)
    sq = sum(np.sign(np.sin(2 * np.pi * f * scale * tt)) for f in METAL) / len(METAL)
    return sq


def hat(sec, decay, tone=0.6):
    tt = t(sec)
    x = tone * metal(sec, 1.7) + (1 - tone) * rng.standard_normal(len(tt))
    x = x - onepole_lp(x, 6500)  # high-pass
    return x * np.exp(-tt / decay)


def clap():
    tt = t(0.45)
    env = np.zeros(len(tt))
    for k, at in enumerate([0.0, 0.011, 0.022]):
        i = int(at * SR)
        env[i:] += np.exp(-(tt[: len(tt) - i]) / 0.006) * (0.9 - 0.1 * k)
    env += np.exp(-np.maximum(tt - 0.03, 0) / 0.12) * (tt >= 0.03) * 0.6
    return bandpass(rng.standard_normal(len(tt)), 900, 2600) * env


def rim():
    tt = t(0.12)
    return (np.sin(2 * np.pi * 1700 * tt) * 0.6 + bandpass(rng.standard_normal(len(tt)), 2000, 6000) * 0.4) * np.exp(-tt / 0.012)


def ride():
    tt = t(1.6)
    x = metal(1.6, 2.9) * 0.7 + rng.standard_normal(len(tt)) * 0.3
    x = x - onepole_lp(x, 4000)
    return x * (np.exp(-tt / 0.6) * 0.7 + np.exp(-tt / 0.02) * 0.3)


# ---- tonal -------------------------------------------------------------------------------------------------------

def midi_hz(m):
    return 440.0 * 2 ** ((m - 69) / 12)


def acid_note(midi, sec, accent=False):
    """A 303-style note: saw through a resonant low-pass whose cutoff falls from a peak with an envelope."""
    hz = midi_hz(midi)
    tt = t(sec)
    osc = saw(hz, sec) * 0.8 + saw(hz, sec, detune=0.003) * 0.2
    peak = 3200 if accent else 2000
    cutoff = 180 + (peak - 180) * np.exp(-tt / (0.18 if accent else 0.12))
    y = svf(osc, cutoff, 0.82)
    amp = np.minimum(1, tt / 0.003) * (np.exp(-tt / 2.5) * 0.85 + 0.15)
    return np.tanh(2.2 * y * amp)


def sub_note(midi, sec):
    hz = midi_hz(midi)
    tt = t(sec)
    x = np.sin(2 * np.pi * hz * tt) + 0.18 * np.sin(4 * np.pi * hz * tt)
    return np.tanh(1.3 * x) * np.minimum(1, tt / 0.005) * (np.exp(-tt / 3.0) * 0.4 + 0.6)


def stab_note(midi, sec):
    """A dub-techno stab: detuned saws, a short filter pluck, a little stereo."""
    hz = midi_hz(midi)
    tt = t(sec)
    osc = (saw(hz, sec, -0.006) + saw(hz, sec, 0.0) + saw(hz, sec, 0.007)) / 3
    cutoff = 400 + 3000 * np.exp(-tt / 0.09)
    y = svf(osc, cutoff, 0.35) * np.exp(-tt / 0.35)
    return y


def pad_note(midi, sec):
    hz = midi_hz(midi)
    tt = t(sec)
    osc = sum(saw(hz, sec, d, p) for d, p in [(-0.008, 0.1), (0.0, 0.5), (0.009, 0.8)]) / 3
    lfo = 700 + 400 * np.sin(2 * np.pi * 0.15 * tt)
    y = svf(osc, lfo, 0.2)
    return y * np.minimum(1, tt / 0.8) * np.minimum(1, (sec - tt) / 0.3)


def secs(s):
    parts = [float(p) for p in s.split('.')]
    if len(parts) == 3:
        return parts[0] * 60 + parts[1] + parts[2] / 100
    return parts[0] * 60 + parts[1] if len(parts) == 2 else parts[0]


NAMES = {'c': 0, 'c#': 1, 'd': 2, 'd#': 3, 'e': 4, 'f': 5, 'f#': 6, 'g': 7, 'g#': 8, 'a': 9, 'a#': 10, 'b': 11}


def grid_midi(note, octave_offset):
    name, octave = note[:-1], int(note[-1])
    return 12 * (octave + octave_offset) + NAMES[name]


def on_grid(grid_file, octave_offset, voice, total_sec, tail=0.0):
    grid = json.loads((GRIDS / grid_file).read_text())
    out = np.zeros(int(total_sec * SR))
    for slot in grid:
        a, b = secs(slot['start']), secs(slot['end'])
        n = voice(grid_midi(slot['note'], octave_offset), b - a - tail, slot['type'] == 'shortNote')
        i = int(a * SR)
        out[i : i + len(n)] += n[: len(out) - i]
    return out


def write(out_dir, family, low, preset, audio):
    d = Path(out_dir) / family / low
    d.mkdir(parents=True, exist_ok=True)
    audio = audio if audio.ndim == 2 else stereo(audio)
    audio = audio / max(1e-9, np.abs(audio).max()) * 0.89
    sf.write(d / f'{family} - {low} - edm - casperakiSynth - {preset}.wav', audio.astype(np.float32), SR, subtype='PCM_24')


def main(out_dir):
    write(out_dir, 'kickDrums', 'kickDrumsElectronic', '909 Punch', kick())
    write(out_dir, 'kickDrums', 'kickDrumsElectronic', 'Rumble', rumble_kick())
    write(out_dir, 'kickDrums', 'kickDrumsElectronic', 'Hard', kick(sec=0.45, start_hz=210, end_hz=52, sweep=0.025, decay=0.22, drive=4.0))
    write(out_dir, 'hiHatsClosed', 'hiHatsClosedElectronic', 'Tight', hat(0.12, 0.025))
    write(out_dir, 'hiHatsOpen', 'hiHatsOpenElectronic', 'Open', hat(0.6, 0.18))
    write(out_dir, 'clapsSnaps', 'clapsSnapsClapsElectronic', 'Warehouse', stereo(clap(), 0.3, 9))
    write(out_dir, 'percussionMisc', 'percussionMiscElectronicHigh', 'Rim', rim())
    write(out_dir, 'cymbals', 'cymbalsRideElectronic', 'Ride', stereo(ride(), 0.4, 7))
    # basses: the bass grid, 36.5 s, 'c2' = MIDI 24
    write(out_dir, 'basses', 'bassesSynthDistorted', 'Acid', on_grid('bassNotes.json', 0, lambda m, s, short: acid_note(m, s, accent=short), 36.5, tail=0.02))
    write(out_dir, 'basses', 'bassesSynthSub', 'Rumble Sub', on_grid('bassNotes.json', 0, lambda m, s, short: sub_note(m, s), 36.5, tail=0.02))
    # synths: the pad-and-synth grid, 82.6 s, 'c2' = MIDI 36
    write(out_dir, 'synths', 'synthsPlucked', 'Dub Stab', stereo(on_grid('padAndSynthNotes.json', 1, lambda m, s, short: stab_note(m, s), 82.6, tail=0.05), 0.5, 13))
    write(out_dir, 'synths', 'synthsSoftPad', 'Dark Pad', stereo(on_grid('padAndSynthNotes.json', 1, lambda m, s, short: pad_note(m, s), 82.6, tail=0.05), 0.6, 17))


if __name__ == '__main__':
    main(sys.argv[1])
