// The live layer's stand-in master (main_render_wasm.cpp, live mastering): what the
// live player plays until the song's matched-mastering profile arrives.
//
//   boost (kBoostDb) -> NC-17 (Louder 0, Output 0.89) -> true-peak limiter (kCeilingDbtp)
//
// It was the legacy production stage (+5 dB into NC-17, MixGraph's mixer_set_mastering),
// which played a median 2.6 LU louder than the matched master with overs up to +2.1 dBTP
// (docs/67-renderer-parity-audit.md, "Live stand-in master", has the measurements). kBoostDb is set so the
// stand-in's integrated loudness sits at the matched master's (median over four songs
// of four genres); the limiter keeps its 4x oversampled peak at kCeilingDbtp, 0.2 dB
// under the -1 dBTP target, the margin covering a gain that moves inside the true-peak
// interpolator's window (the worst test signal reads -1.195 dBTP).
//
// The limiter looks latencyFrames() ahead: the live layer feeds the stand-in the ring
// that many frames past the frame it outputs (it renders kConvolutionBlock frames
// ahead anyway), so the stand-in stays on the same clock as the matched master.
#pragma once

#include "MixTables.h"
#include "TruePeakLimiter.h"
#include "airwindows/AwPlugins.h"

#include <memory>
#include <stdexcept>

namespace casperaki {

class LiveStandIn {
public:
    static constexpr float kBoostDb = 2.0f;
    static constexpr double kCeilingDbtp = -1.2;
    static constexpr double kReleaseSec = 0.1;

    /** `boostDb`: kBoostDb in the engine (the measurement tool sweeps it). Draws NC-17's rand() dither seeds. */
    LiveStandIn(double sampleRate, float boostDb)
        : boost_(mix::dbToGain(boostDb)), limiter_(kCeilingDbtp, kReleaseSec, sampleRate) {
        nc17_ = aw::makeNC17();
        nc17_->setSampleRate(sampleRate);
        nc17_->setParam(0, 0.0f);   // Louder: 0 dB (Casperaki_NC17::setParams(0.0, 0.89))
        nc17_->setParam(1, 0.89f);  // Output
    }

    static constexpr int latencyFrames() { return TruePeakLimiter::latencyFrames(); }

    /** A jump in the input (seek, loop re-prime): the limiter forgets its lookahead. NC-17 keeps its state. */
    void reset() { limiter_.reset(); }

    /** In place: the input is the raw mix; the output is the stand-in master of the input latencyFrames() earlier. */
    void process(float* left, float* right, int frames) {
        if (frames < 0) throw std::invalid_argument("LiveStandIn: negative frame count");
        for (int i = 0; i < frames; ++i) {
            left[i] *= boost_;
            right[i] *= boost_;
        }
        float* io[2] = {left, right};
        nc17_->process(io, io, frames);
        limiter_.process(left, right, frames);
    }

private:
    float boost_;
    std::unique_ptr<aw::Plugin> nc17_;
    TruePeakLimiter limiter_;
};

} // namespace casperaki
