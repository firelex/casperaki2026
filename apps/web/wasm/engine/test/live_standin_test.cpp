// The live layer's stand-in master (src/audio/LiveStandIn.h): its gain and ceiling
// are pinned (docs/67-renderer-parity-audit.md, "Live stand-in master" has the measurements behind them),
// loud and inter-sample-heavy test signals come out at or below -1 dBTP as the
// console's loudness meter measures it (4x oversampling, apps/web/src/audio/loudness.ts),
// quiet material passes with the boost and no limiting, and the output is the input
// exactly latencyFrames() late.
#include "../src/audio/LiveStandIn.h"

#include <cmath>
#include <cstdio>
#include <functional>
#include <string>
#include <vector>

using namespace casperaki;

namespace {

constexpr double kSr = 44100.0;
constexpr double kPi = 3.14159265358979323846;
int failures = 0;

void check(bool ok, const std::string& what) {
    std::printf("%s %s\n", ok ? "ok  " : "FAIL", what.c_str());
    if (!ok) ++failures;
}

// The meter's true peak (loudness.ts truePeakPhases + the worklet's loop), written out
// again here rather than taken from TruePeakLimiter, so the test does not grade the
// limiter with its own detector.
double meterTruePeakDb(const std::vector<float>& l, const std::vector<float>& r) {
    const int over = 4, taps = 16, len = over * taps;
    std::vector<std::vector<double>> ph(over, std::vector<double>(taps));
    for (int k = 0; k < len; ++k) {
        const double t = (k - len / 2) / (double)over;
        const double sinc = t == 0 ? 1.0 : std::sin(kPi * t) / (kPi * t);
        const double w = 0.42 - 0.5 * std::cos(2 * kPi * k / len) + 0.08 * std::cos(4 * kPi * k / len);
        ph[k % over][k / over] = sinc * w;
    }
    for (auto& p : ph) {
        double s = 0;
        for (double c : p) s += c;
        for (double& c : p) c /= s;
    }
    double peak = 0;
    for (const auto* x : {&l, &r}) {
        for (size_t n = 0; n < x->size(); ++n) {
            for (const auto& h : ph) {
                double acc = 0;
                for (int j = 0; j < taps && j <= (int)n; ++j) acc += (*x)[n - j] * h[j];
                peak = std::max(peak, std::fabs(acc));
            }
        }
    }
    return 20 * std::log10(peak);
}

// Runs `l`/`r` through a fresh stand-in in 128-frame blocks (as live_pull does), then
// latencyFrames() of silence, and returns the output aligned with the input.
void runStandIn(std::vector<float>& l, std::vector<float>& r) {
    LiveStandIn s(kSr, LiveStandIn::kBoostDb);
    const int lat = LiveStandIn::latencyFrames();
    const size_t n = l.size();
    l.resize(n + lat, 0.0f);
    r.resize(n + lat, 0.0f);
    for (size_t p = 0; p < l.size(); p += 128) {
        const int k = (int)std::min<size_t>(128, l.size() - p);
        s.process(&l[p], &r[p], k);
    }
    l.erase(l.begin(), l.begin() + lat);
    r.erase(r.begin(), r.begin() + lat);
}

void signal(const std::string& name, const std::function<float(int, int)>& gen, double seconds = 3.0) {
    const int n = (int)(seconds * kSr);
    std::vector<float> l(n), r(n);
    for (int i = 0; i < n; ++i) {
        l[i] = gen(i, 0);
        r[i] = gen(i, 1);
    }
    const double inTp = meterTruePeakDb(l, r);
    runStandIn(l, r);
    const double outTp = meterTruePeakDb(l, r);
    char buf[200];
    std::snprintf(buf, sizeof buf, "%s: in %+.2f dBTP -> stand-in %+.3f dBTP (<= -1.0)", name.c_str(), inTp, outTp);
    check(outTp <= -1.0, buf);
}

} // namespace

int main() {
    // The measured choice (docs/67 "Live stand-in master"): +2 dB into NC-17, true-peak ceiling -1.2 dBTP.
    check(LiveStandIn::kBoostDb == 2.0f, "boost is +2 dB");
    check(LiveStandIn::kCeilingDbtp == -1.2, "ceiling is -1.2 dBTP");
    check(LiveStandIn::latencyFrames() <= 128, "lookahead fits the live layer's 128-frame render-ahead");

    const auto db = [](double d) { return std::pow(10.0, d / 20.0); };
    signal("997 Hz sine at +12 dBFS", [&](int i, int) { return (float)(db(12) * std::sin(2 * kPi * 997 * i / kSr)); });
    // fs/4 at 45 degrees: every sample at 0.707 of the peak, the true peak 3 dB over the samples.
    signal("fs/4 sine, samples at 0 dBFS, true peak +3 dB",
           [&](int i, int) { return (float)(std::sqrt(2.0) * std::sin(kPi / 2 * i + kPi / 4)); });
    signal("1 kHz square at 0 dBFS", [&](int i, int c) {
        return (float)((std::fmod(i * 1000.0 / kSr + 0.25 * c, 1.0) < 0.5) ? 1.0 : -1.0);
    });
    {
        uint32_t seed = 12345;
        signal("white noise, samples up to +6 dBFS", [&](int, int) {
            seed = seed * 1103515245u + 12345u;
            return (float)(db(6) * ((seed >> 8) / 8388608.0 - 1.0));
        });
    }
    // Silence, then a full-scale burst with a hard edge: the lookahead must catch the first sample.
    signal("silence then a +6 dBFS 3 kHz burst", [&](int i, int) {
        return i < (int)kSr ? 0.0f : (float)(db(6) * std::sin(2 * kPi * 3000 * i / kSr));
    });
    signal("kick-like 60 Hz thumps at +9 dBFS", [&](int i, int) {
        const int t = i % 22050;
        return (float)(db(9) * std::exp(-t / 2000.0) * std::sin(2 * kPi * 60 * t / kSr));
    });

    // Quiet material: the boost and NC-17's output level (0.89, -1.01 dB), nothing else: no limiting.
    {
        const int n = (int)(2 * kSr);
        std::vector<float> l(n), r(n), inL;
        for (int i = 0; i < n; ++i) l[i] = r[i] = (float)(db(-30) * std::sin(2 * kPi * 440 * i / kSr));
        inL = l;
        runStandIn(l, r);
        double ein = 0, eout = 0;
        for (int i = n / 2; i < n; ++i) {
            ein += (double)inL[i] * inL[i];
            eout += (double)l[i] * l[i];
        }
        const double gainDb = 10 * std::log10(eout / ein);
        char buf[160];
        const double expectDb = LiveStandIn::kBoostDb + 20 * std::log10(0.89);
        std::snprintf(buf, sizeof buf, "-30 dBFS sine gains %+.3f dB (+2 dB boost, NC-17 output %+.3f dB)", gainDb, expectDb);
        check(std::fabs(gainDb - expectDb) < 0.05, buf);
    }
    // Alignment: an impulse comes out at the same frame (runStandIn removes exactly latencyFrames()).
    {
        std::vector<float> l(4096, 0.0f), r(4096, 0.0f);
        l[1000] = r[1000] = 0.01f;
        runStandIn(l, r);
        int at = 0;
        for (int i = 1; i < 4096; ++i)
            if (std::fabs(l[i]) > std::fabs(l[at])) at = i;
        check(at == 1000, "an impulse at frame 1000 comes out at frame " + std::to_string(at));
    }
    // reset(): the lookahead forgets the audio before a jump.
    {
        LiveStandIn s(kSr, LiveStandIn::kBoostDb);
        std::vector<float> l(256, 0.5f), r(256, 0.5f);
        s.process(l.data(), r.data(), 256);
        s.reset();
        std::vector<float> z(LiveStandIn::latencyFrames(), 0.0f), z2(z);
        s.process(z.data(), z2.data(), (int)z.size());
        double m = 0;
        for (float v : z) m = std::max(m, (double)std::fabs(v));
        check(m < 1e-6, "after reset() the lookahead holds no earlier audio (NC-17 dither only)");
    }
    std::printf(failures ? "live_standin_test: %d FAILED\n" : "live_standin_test: all passed\n", failures);
    return failures ? 1 : 0;
}
