// Integration unit test for the ported sampler voice model (Sampler.h) — the
// structural/synthetic audio oracle at the voice level (the 8-genre energy oracle
// in scripts/validate-audio.mjs covers the full mix). We drive the Sampler with a
// known synthetic sample and assert the analytic consequences of the port:
//   (1) unison gain   — a note at keyNote (ratio 1) sustains at the hardcoded-0.75
//        voice gain dbToGain(-5) ≈ 0.562 times the source amplitude.
//   (2) octave-up      — a note an octave above keyNote (ratio 2) plays out in
//        about half as many energetic output samples (samplesLeftToPlay halves).
//   (3) one-shot ends  — a non-openEnded voice finishes after its sample plays out.
//   (4) layering        — two zones covering the same note stack two voices, ~2x
//        the sustained amplitude (note->sound is EVERY matching zone).

#include "../src/audio/Sampler.h"

#include <cmath>
#include <cstdio>
#include <memory>
#include <vector>

using namespace casperaki;

namespace {
int failures = 0;
void check(bool cond, const char* msg) {
    if (!cond) { std::printf("FAIL: %s\n", msg); ++failures; }
}
void checkNear(double a, double b, double tol, const char* msg) {
    if (std::fabs(a - b) > tol) {
        std::printf("FAIL: %s (%.6f vs %.6f, tol %.6f)\n", msg, a, b, tol);
        ++failures;
    }
}

// A synthetic decoded sample: `frames` of a unit sine, padded like the renderer.
std::shared_ptr<SampleData> makeSine(int frames, double samplesPerCycle, int sampleRate) {
    auto d = std::make_shared<SampleData>();
    const int pad = 8192;
    d->audio.setSize(1, frames + pad);
    float* x = d->audio.getWritePointer(0);
    const double w = 2.0 * M_PI / samplesPerCycle;
    for (int i = 0; i < frames; ++i) x[i] = (float)std::sin(w * i);
    d->frames = frames;
    d->sampleRate = sampleRate;
    return d;
}

// Render `numFrames` of a sampler into a stereo buffer (pull-style 128 blocks).
AudioBuffer renderAll(Sampler& s, int numFrames) {
    AudioBuffer out(2, numFrames);
    AudioBuffer block(2, 128);
    for (int b = 0; b < numFrames; b += 128) {
        const int n = std::min(128, numFrames - b);
        block.clear();
        s.processBlock(block, n);
        for (int ch = 0; ch < 2; ++ch) {
            const float* src = block.getReadPointer(ch);
            float* dst = out.getWritePointer(ch, b);
            for (int i = 0; i < n; ++i) dst[i] += src[i];
        }
    }
    return out;
}

float peakInRange(const AudioBuffer& b, int from, int to) {
    float p = 0.0f;
    for (int i = from; i < to; ++i) p = std::max(p, std::fabs(b.getReadPointer(0)[i]));
    return p;
}

int energeticSamples(const AudioBuffer& b, float thr) {
    int c = 0;
    for (int i = 0; i < b.getNumSamples(); ++i)
        if (std::fabs(b.getReadPointer(0)[i]) > thr) ++c;
    return c;
}
} // namespace

int main() {
    const int SR = 44100;
    const int FRAMES = 4410;  // 0.1 s source

    // (1) Unison gain: note == keyNote -> ratio 1, sustained amplitude ≈ 0.562
    //     (dbToGain(0 - 5) at velocity 0.75). Measure in the sustain region, past
    //     the 1 ms ADSR attack and the interpolator latency.
    {
        Sampler s(SR);
        SamplerSound snd;
        snd.data = makeSine(FRAMES, 32.0, SR);  // 32 samples/cycle
        snd.keyNote = 60; snd.minNote = 0; snd.maxNote = 127; snd.gainDb = 0.0f;
        s.addSound(snd);
        s.noteOn(60, 0);
        AudioBuffer out = renderAll(s, FRAMES + 1000);
        const float peak = peakInRange(out, 200, FRAMES - 200);
        checkNear(peak, std::pow(10.0f, -5.0f / 20.0f), 0.05, "unison sustain peak != dbToGain(-5)");
    }

    // (2) Octave up: note keyNote+12 -> ratio 2 -> ~half the energetic samples.
    int eUnison = 0, eOctave = 0;
    {
        Sampler s(SR);
        SamplerSound snd;
        snd.data = makeSine(FRAMES, 64.0, SR);
        snd.keyNote = 60; snd.minNote = 0; snd.maxNote = 127;
        s.addSound(snd);
        s.noteOn(60, 0);
        eUnison = energeticSamples(renderAll(s, FRAMES + 2000), 0.05f);

        Sampler s2(SR);
        s2.addSound(snd);
        s2.noteOn(72, 0);
        eOctave = energeticSamples(renderAll(s2, FRAMES + 2000), 0.05f);
    }
    check(eOctave < eUnison * 0.7 && eOctave > eUnison * 0.3,
          "octave-up should play out in roughly half the samples");

    // (3) One-shot ends: a non-openEnded voice is gone after the sample plays out
    //     plus the release tail.
    {
        Sampler s(SR);
        SamplerSound snd;
        snd.data = makeSine(FRAMES, 32.0, SR);
        snd.keyNote = 60; snd.minNote = 0; snd.maxNote = 127; snd.openEnded = false;
        s.addSound(snd);
        s.noteOn(60, 0);
        renderAll(s, FRAMES + 200);
        check(!s.hasActiveVoices(), "one-shot voice should finish after sample plays out");
    }

    // (4) Layering: two zones over the same note -> two stacked voices -> ~2x the
    //     sustained amplitude.
    {
        Sampler s(SR);
        SamplerSound snd;
        snd.data = makeSine(FRAMES, 32.0, SR);
        snd.keyNote = 60; snd.minNote = 0; snd.maxNote = 127; snd.gainDb = 0.0f;
        s.addSound(snd);
        s.addSound(snd);  // second identical zone
        s.noteOn(60, 0);
        AudioBuffer out = renderAll(s, FRAMES + 1000);
        const float peak = peakInRange(out, 200, FRAMES - 200);
        checkNear(peak, 2.0f * std::pow(10.0f, -5.0f / 20.0f), 0.08, "two layered voices != 2x gain");
    }

    // (5) Seek: restoreNote(elapsed) recreates a voice exactly where a render from
    //     the note-on has it (pitched up a fifth so the resampler phase matters),
    //     and a released note / a voice past its sample end is not recreated.
    {
        SamplerSound snd;
        snd.data = makeSine(FRAMES, 32.0, SR);
        snd.keyNote = 60; snd.minNote = 0; snd.maxNote = 127;
        const int SKIP = 1000 + 37;  // not block-aligned
        Sampler full(SR);
        full.addSound(snd);
        full.noteOn(67, 0, 0.6f);
        AudioBuffer ref = renderAll(full, SKIP + 2000);

        Sampler sought(SR);
        sought.addSound(snd);
        sought.restoreNote(67, 0.6f, SKIP, false);
        check(sought.hasActiveVoices(), "restoreNote should recreate a sounding voice");
        AudioBuffer got = renderAll(sought, 2000);
        double maxDiff = 0.0;
        for (int ch = 0; ch < 2; ++ch)
            for (int i = 0; i < 2000; ++i)
                maxDiff = std::max(maxDiff, (double)std::fabs(got.getReadPointer(ch)[i]
                                                              - ref.getReadPointer(ch)[SKIP + i]));
        check(maxDiff == 0.0, "restored voice must match the full render sample-exactly");

        Sampler released(SR);
        released.addSound(snd);
        released.restoreNote(67, 0.6f, SKIP, true);
        check(!released.hasActiveVoices(), "a released note should not be recreated");

        Sampler ended(SR);
        ended.addSound(snd);
        ended.restoreNote(60, 0.6f, FRAMES + 10, false);
        check(!ended.hasActiveVoices(), "a voice past its sample end should not be recreated");
    }

    // (7) One voice at a time (the guitar's strums; owner 2026-11-28: a strum stops when the next one starts, as on a
    //     real guitar): a new note stops what is sounding, whatever its pitch; without it the two ring together.
    {
        auto play = [&](bool mono) {
            Sampler s(SR);
            s.setMonophonic(mono);
            SamplerSound snd;
            snd.data = makeSine(FRAMES * 10, 32.0, SR);  // a long ring (1 s)
            snd.keyNote = 60; snd.minNote = 0; snd.maxNote = 127;
            s.addSound(snd);
            s.noteOn(60, 0);
            AudioBuffer first = renderAll(s, 1024);
            s.noteOn(64, 0);  // another chord
            AudioBuffer rest = renderAll(s, 4096);
            (void)first;
            return std::make_pair(s.numActiveVoices(), peakInRange(rest, 2048, 4096));
        };
        auto [monoVoices, monoPeak] = play(true);
        auto [polyVoices, polyPeak] = play(false);
        check(monoVoices == 1, "monophonic: only the new strum still sounds");
        check(polyVoices == 2, "not monophonic: both still sound");
        check(monoPeak < polyPeak, "monophonic: the first strum no longer adds to the second");
    }

    // (8) A minimum length (the strums: owner 2026-11-28 "It still sounds too short ... let's add a minimum time"):
    //     neither the next note nor a note-off stops a voice before it has played minimumFrames.
    {
        Sampler s(SR);
        s.setMonophonic(true);
        s.setMinimumFrames(4000);
        SamplerSound snd;
        snd.data = makeSine(FRAMES * 10, 32.0, SR);
        snd.keyNote = 60; snd.minNote = 0; snd.maxNote = 127;
        s.addSound(snd);
        s.noteOn(60, 0);
        renderAll(s, 1024);
        s.noteOn(64, 0);            // the next strum, 1024 frames in
        s.noteOff(64, 0);           // and its own note-off at once
        renderAll(s, 1024);         // 2048 in: the first has played 2048 of its 4000, the second 1024
        check(s.numActiveVoices() == 2, "minimum: both still sound before their minimum");
        renderAll(s, 2400);         // 4448 in: the first is past its 4000, the second at 3424
        check(s.numActiveVoices() == 1, "minimum: the first stops once it has played its minimum");
        renderAll(s, 1000);
        check(s.numActiveVoices() == 0, "minimum: the second stops at its minimum too");
    }

    // (9) A release (the piano, owner 2026-12-02 "too abrupt/robotic"; the earlier JUCE sampler's 2 s release): after
    //     the note-off the voice fades out over the release instead of stopping, never louder than before.
    {
        auto play = [&](int releaseFrames) {
            Sampler s(SR);
            s.setReleaseFrames(releaseFrames);
            SamplerSound snd;
            snd.data = makeSine(FRAMES * 20, 32.0, SR);
            snd.keyNote = 60; snd.minNote = 0; snd.maxNote = 127;
            s.addSound(snd);
            s.noteOn(60, 0);
            AudioBuffer held(2, 1024); s.processBlock(held, 1024);
            s.noteOff(60, 0);
            AudioBuffer a(2, 1024); s.processBlock(a, 1024);     // the first 1024 frames of the release
            AudioBuffer b(2, 1024); s.processBlock(b, 1024);     // the next 1024
            const int voices = s.numActiveVoices();
            return std::make_tuple(peakInRange(held, 0, 1024), peakInRange(a, 200, 1024), peakInRange(b, 0, 1024), voices);  // (a: after the stop fade of a note without release)
        };
        auto [heldNone, aNone, bNone, voicesNone] = play(0);
        check(aNone < heldNone * 0.05f && voicesNone == 0, "no release: the note stops at its note-off");
        auto [held, a, b, voices] = play(4096);
        check(a > held * 0.5f && a <= held * 1.001f, "release: the note keeps sounding, never louder");
        check(b < a && b > 0.0f, "release: and fades");
        check(voices == 1, "release: still playing half-way through it");
    }

    if (failures == 0) std::printf("sampler_test: OK\n");
    else std::printf("sampler_test: %d FAILURE(S)\n", failures);
    return failures == 0 ? 0 : 1;
}
