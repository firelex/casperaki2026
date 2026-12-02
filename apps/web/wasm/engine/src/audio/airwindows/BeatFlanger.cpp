// BeatFlanger — a stereo flanger whose sweep is locked to the song's beat (owner 2026-12-02, for Organic Vibes' pads:
// "a stereo flanging effect in line with the beat - like the pads in Cher's Believe"). Bespoke DSP, no third-party
// source: each channel's signal is delayed by a short time swept by a raised-cosine LFO, mixed back with the dry signal
// (the comb filter that sweeps is the flanging); the right channel's LFO runs a fraction of a cycle behind the left's,
// so the sweep moves across the stereo field. The LFO phase is a pure function of the song time (setTransport), so it
// stays on the beat and a seek lands on the same phase.
//
// Params (raw 0..1, so a song's mix can set them):
//   [0] mix       wet share; 0 = the dry signal untouched (bit-exact passthrough)
//   [1] cycle     the sweep's length in beats: 2^round(4·v) → 1, 2, 4, 8 or 16 beats
//   [2] depth     the sweep's width: the delay moves between 0.3 ms and 0.3 + 6·v ms
//   [3] feedback  0 .. 0.9 of the delayed signal fed back (a sharper, more metallic comb)
//   [4] spread    the right channel's LFO behind the left by this fraction of a cycle (0.25 = a quarter)
#include "AwPlugins.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <vector>

namespace casperaki {
namespace aw {
namespace {

struct BeatFlangerImpl : Plugin {
    static constexpr double kMinDelayMs = 0.3;
    static constexpr double kMaxSweepMs = 6.0;

    double mix = 0.0, cycleParam = 0.5, depth = 0.5, feedback = 0.0, spread = 0.25;
    double sampleRate = 44100.0, secPerBeat = 0.5, timeSec = 0.0;
    std::array<std::vector<float>, 2> line;
    int writePos = 0;

    int  numParams() const override { return 5; }
    void setSampleRate(double sr) override {
        sampleRate = sr;
        const int len = (int)std::ceil((kMinDelayMs + kMaxSweepMs) * 0.001 * sr) + 4;
        for (auto& l : line) l.assign((size_t)len, 0.0f);
        writePos = 0;
    }
    void setTransport(double spb, double t) override { secPerBeat = spb; timeSec = t; }
    void setParam(int i, float v) override {
        switch (i) {
            case 0: mix = v; break;
            case 1: cycleParam = v; break;
            case 2: depth = v; break;
            case 3: feedback = 0.9 * v; break;
            case 4: spread = v; break;
            default: break;
        }
    }

    double cycleBeats() const { return std::pow(2.0, std::round(4.0 * std::clamp(cycleParam, 0.0, 1.0))); }

    void process(float* const* in, float* const* out, int n) override {
        if (mix <= 0.0) {
            for (int ch = 0; ch < 2; ++ch)
                if (in[ch] != out[ch])
                    for (int s = 0; s < n; ++s) out[ch][s] = in[ch][s];
            return;
        }
        const int len = (int)line[0].size();
        const double cycle = cycleBeats();
        const double minD = kMinDelayMs * 0.001 * sampleRate;
        const double sweep = kMaxSweepMs * 0.001 * sampleRate * std::clamp(depth, 0.0, 1.0);
        const double twoPi = 6.283185307179586;
        double t = timeSec;
        for (int s = 0; s < n; ++s) {
            const double beats = t / secPerBeat;
            for (int ch = 0; ch < 2; ++ch) {
                double phase = std::fmod(beats / cycle + (ch == 1 ? spread : 0.0), 1.0);
                if (phase < 0) phase += 1.0;
                const double delay = minD + sweep * (0.5 - 0.5 * std::cos(twoPi * phase));
                double rp = (double)writePos - delay;
                while (rp < 0) rp += len;
                const int i0 = (int)rp;
                const int i1 = (i0 + 1) % len;
                const float frac = (float)(rp - i0);
                const float wet = line[(size_t)ch][(size_t)i0] * (1.0f - frac) + line[(size_t)ch][(size_t)i1] * frac;
                const float dry = in[ch][s];
                line[(size_t)ch][(size_t)writePos] = dry + (float)feedback * wet;
                out[ch][s] = (float)(dry * (1.0 - mix) + wet * mix);
            }
            writePos = (writePos + 1) % len;
            t += 1.0 / sampleRate;
        }
    }
};

} // namespace

std::unique_ptr<Plugin> makeBeatFlanger() { return std::make_unique<BeatFlangerImpl>(); }

} // namespace aw
} // namespace casperaki
