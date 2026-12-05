// A lookahead true-peak limiter: keeps the 4x oversampled peak of its output at or
// below a ceiling (dBTP), as the console's loudness meter measures it
// (apps/web/src/audio/loudness.ts truePeakPhases: a Blackman-windowed sinc, 4 phases
// of 16 taps, phase 0 = the input samples). Used by the live layer's stand-in master
// (LiveStandIn.h), so the live player never plays inter-sample overs before the
// matched master arrives.
//
// Per input sample t (stereo, linked):
//  1. the interpolator gives the peak q[s] of the interval [s, s + 1), s = t - 8
//     (its group delay);
//  2. the gain sample s needs: r[s] = ceiling / max(q[s - 1], q[s]) (both intervals
//     touching s), at most 1;
//  3. m[s] = min r over [s, s + kAttack): the gain looks kAttack frames ahead;
//  4. e[s] = min(m[s], release towards 1);
//  5. g[s] = mean of e over (s - kAttack, s]: a kAttack-frame ramp. Every term of that
//     mean covers s, so g[s] <= r[s]: the peak is reached at full reduction.
// Output y[s] = g[s] x[s], latencyFrames() = kAttack + 7 frames after the input.
// The gain is smooth, so the oversampled output stays at the ceiling to within the
// small error of a gain that moves inside the interpolator's window; the caller
// leaves a margin for that (LiveStandIn.h).
#pragma once

#include <algorithm>
#include <array>
#include <cmath>
#include <stdexcept>
#include <vector>

namespace casperaki {

class TruePeakLimiter {
public:
    static constexpr int kOversampling = 4;
    static constexpr int kTaps = 16;
    static constexpr int kInterpDelay = kTaps / 2;   // phase 0 outputs x[t - 8]
    static constexpr int kAttack = 64;               // lookahead / ramp, frames (~1.5 ms at 44.1 kHz)
    static constexpr int kLatency = kAttack + kInterpDelay - 1;

    TruePeakLimiter(double ceilingDbtp, double releaseSec, double sampleRate) {
        if (!(ceilingDbtp <= 0.0)) throw std::invalid_argument("TruePeakLimiter: the ceiling must be <= 0 dBTP");
        if (!(releaseSec > 0.0)) throw std::invalid_argument("TruePeakLimiter: the release must be positive");
        if (!(sampleRate > 0.0)) throw std::invalid_argument("TruePeakLimiter: the sample rate must be positive");
        ceiling_ = std::pow(10.0, ceilingDbtp / 20.0);
        release_ = std::exp(-1.0 / (releaseSec * sampleRate));
        // loudness.ts truePeakPhases(), same windows and normalisation.
        const int len = kOversampling * kTaps;
        const double centre = len / 2.0;
        const double pi = 3.14159265358979323846;
        for (int k = 0; k < len; ++k) {
            const double t = (k - centre) / kOversampling;
            const double sinc = t == 0.0 ? 1.0 : std::sin(pi * t) / (pi * t);
            const double w = 0.42 - 0.5 * std::cos(2.0 * pi * k / len) + 0.08 * std::cos(4.0 * pi * k / len);
            phases_[k % kOversampling][k / kOversampling] = sinc * w;
        }
        for (auto& p : phases_) {
            double sum = 0.0;
            for (double c : p) sum += c;
            for (double& c : p) c /= sum;
        }
        reset();
    }

    static constexpr int latencyFrames() { return kLatency; }

    /** Forget all audio: silence in every delay line, no gain reduction. */
    void reset() {
        for (auto& h : hist_) h.fill(0.0);
        histAt_ = 0;
        prevQ_ = 0.0;
        r_.fill(1.0);
        e_.fill(1.0);
        eSum_ = kAttack;
        eLast_ = 1.0;
        for (auto& d : delay_) d.fill(0.0f);
        n_ = 0;
    }

    /** In place, `frames` stereo frames; the output is the input of latencyFrames() earlier. */
    void process(float* left, float* right, int frames) {
        if (frames < 0) throw std::invalid_argument("TruePeakLimiter: negative frame count");
        float* io[2] = {left, right};
        for (int f = 0; f < frames; ++f) {
            // 1. the peak of [s, s + 1), s = n - 8, over both channels.
            histAt_ = histAt_ == 0 ? kTaps - 1 : histAt_ - 1;
            double q = 0.0;
            for (int c = 0; c < 2; ++c) {
                hist_[c][histAt_] = io[c][f];
                hist_[c][histAt_ + kTaps] = io[c][f];
                for (const auto& h : phases_) {
                    double acc = 0.0;
                    for (int j = 0; j < kTaps; ++j) acc += hist_[c][histAt_ + j] * h[j];
                    q = std::max(q, std::fabs(acc));
                }
            }
            // 2. the gain s needs.
            const double peak = std::max(q, prevQ_);
            prevQ_ = q;
            const double r = peak > ceiling_ ? ceiling_ / peak : 1.0;
            r_[(size_t)(n_ % kAttack)] = r;
            // 3.-5. for s' = s - kAttack + 1: the window r[s' .. s] is the ring.
            double m = 1.0;
            for (double v : r_) m = std::min(m, v);
            const double e = std::min(m, 1.0 - (1.0 - eLast_) * release_);
            eLast_ = e;
            const size_t ei = (size_t)(n_ % kAttack);
            const double eOld = e_[ei];
            e_[ei] = e;
            if (ei == 0) {   // re-add the window from scratch once per turn: no rounding drift
                eSum_ = 0.0;
                for (double v : e_) eSum_ += v;
            } else {
                eSum_ += e - eOld;
            }
            const double g = std::min(1.0, eSum_ / kAttack);
            // Output: x[s'] = x[n - kLatency] through the delay line.
            const size_t di = (size_t)(n_ % kLatency);   // holds x[n - kLatency]
            for (int c = 0; c < 2; ++c) {
                const float x = delay_[c][di];
                delay_[c][di] = io[c][f];
                io[c][f] = (float)(g * x);
            }
            ++n_;
        }
    }

private:
    double ceiling_ = 1.0, release_ = 0.0;
    std::array<std::array<double, kTaps>, kOversampling> phases_{};
    std::array<std::array<double, 2 * kTaps>, 2> hist_{};
    int histAt_ = 0;
    double prevQ_ = 0.0;
    std::array<double, kAttack> r_{}, e_{};
    double eSum_ = 0.0, eLast_ = 1.0;
    std::array<std::array<float, kLatency>, 2> delay_{};
    long long n_ = 0;
};

} // namespace casperaki
