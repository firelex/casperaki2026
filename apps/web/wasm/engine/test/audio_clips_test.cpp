// audioClips instruments (sung vocal takes; docs/superpowers/specs/2026-11-24-sung-vocals-design.md §5):
//   1. the resolver turns each clip into a one-shot wave clip on a track named after the instrument, from its
//      section's start, as long as the clip;
//   2. the sample library registers each clip's audio under its key from its sourcePath (an absolute path);
//   3. rendered with the mix on, the lane sounds while the clip plays and is silent after it.
// Uses the latin envelope (as lanes_test) plus one audioClips inst whose clip is a generated 2 s sine WAV.
#include "../src/Resolver.h"
#include "../src/audio/MixConfig.h"
#include "../src/audio/Mixer.h"
#include "../src/audio/SampleLibrary.h"
#include "../vendor/json.hpp"

#include <map>
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <string>
#include <vector>

namespace fs = std::filesystem;
using namespace casperaki;

namespace {
int failures = 0;
void check(bool cond, const std::string& msg) {
    if (!cond) { std::printf("FAIL: %s\n", msg.c_str()); ++failures; }
}

std::string readFile(const fs::path& p) {
    std::ifstream f(p, std::ios::binary);
    if (!f) throw std::runtime_error("cannot open " + p.string());
    std::stringstream ss;
    ss << f.rdbuf();
    return ss.str();
}

// 16-bit stereo 330 Hz sine WAV of `sec` seconds at `rate` (44.1 kHz by default), silent for its first `silentSec`.
void writeSineWav(const fs::path& p, double sec, int rate = 44100, double silentSec = 0) {
    const int ch = 2;
    const uint32_t n = (uint32_t)std::llround(sec * rate);
    std::ofstream f(p, std::ios::binary);
    auto u32 = [&](uint32_t v) { f.write(reinterpret_cast<const char*>(&v), 4); };
    auto u16 = [&](uint16_t v) { f.write(reinterpret_cast<const char*>(&v), 2); };
    f.write("RIFF", 4); u32(36 + n * ch * 2); f.write("WAVE", 4);
    f.write("fmt ", 4); u32(16); u16(1); u16(ch); u32(rate); u32(rate * ch * 2); u16(ch * 2); u16(16);
    f.write("data", 4); u32(n * ch * 2);
    for (uint32_t i = 0; i < n; ++i) {
        const int16_t s = i < silentSec * rate ? 0 : (int16_t)std::lround(0.4 * 32767 * std::sin(2 * M_PI * 330.0 * i / rate));
        u16((uint16_t)s); u16((uint16_t)s);
    }
}

std::shared_ptr<SampleData> stub() {
    auto d = std::make_shared<SampleData>();
    d->audio.setSize(1, 8192 + 100);
    d->frames = 100;
    d->sampleRate = 44100;
    return d;
}
} // namespace

int main() {
    const fs::path dir = AUDIO_CLIPS_GENRE_DIR;
    const fs::path tmp = fs::temp_directory_path() / "casperaki-audio-clips-test";
    fs::create_directories(tmp);
    const fs::path take = tmp / "take.wav";
    writeSineWav(take, 2.0);

    std::vector<std::string> instStrings;
    std::vector<fs::path> paths;
    for (const auto& e : fs::directory_iterator(dir)) {
        const auto n = e.path().filename().string();
        if (n.rfind("inst-", 0) == 0 && e.path().extension() == ".json") paths.push_back(e.path());
    }
    std::sort(paths.begin(), paths.end());
    for (const auto& p : paths) instStrings.push_back(readFile(p));
    const std::string songText = readFile(dir / "song.json");
    const nlohmann::json song = nlohmann::json::parse(songText);
    const std::string firstSeg = song.at("structure").at(0).at("segment").get<std::string>();
    const nlohmann::json clipsInst = {
        {"id", 60000}, {"name", "Vocal"}, {"type", "audioClips"}, {"lowLevelType", "vocalsLaSinger"},
        {"clips", nlohmann::json::array({{{"segment", firstSeg}, {"key", "take-x.wav"}, {"sourcePath", take.string()}, {"durationSec", 2.0}}})},
    };
    instStrings.push_back(clipsInst.dump());

    // (1) resolution
    ResolvedEvents ev = Resolver().resolve(songText, instStrings);
    const Track* vocal = nullptr;
    for (const auto& t : ev.tracks) if (t.name == "Vocal") vocal = &t;
    check(vocal != nullptr, "a track named Vocal");
    if (vocal) {
        check(vocal->clips.size() == 1, "one clip");
        const Clip& c = vocal->clips.front();
        check(c.type == "wave" && !c.loop && c.source == "take-x.wav", "a one-shot wave clip keyed by the take");
        check(std::abs(c.startSec - 0.0) < 1e-9 && std::abs(c.endSec - 2.0) < 1e-9, "from the section start, 2 s long");
    }

    // (2) the library registers the clip audio under its key (absolute sourcePath)
    const fs::path genreDir = tmp / "genre";
    fs::create_directories(genreDir);
    { std::ofstream(genreDir / "asset-manifest.json") << "{}"; }
    std::vector<nlohmann::json> instJsons = {clipsInst};
    ResolvedEvents only;
    only.lengthSec = ev.lengthSec;
    only.secPerBeat = ev.secPerBeat;
    if (vocal) only.tracks.push_back(*vocal);

    StubSamples stubs{stub(), stub(), stub(), stub(), stub()};
    const mix::MixConfig cfg = mix::MixConfig::fromFile(AUDIO_CLIPS_MIX_CONFIG);  // the mixer keeps a pointer
    // Peak during the clip and after it (the mix adds the vocal group's reverb/delay tail, so "ends" is checked dry).
    auto render = [&](bool mixOn, int& sources) {
        Mixer m(44100.0, 128, 0.5, stubs);
        if (mixOn) { m.setMixEnabled(true); m.setMixConfig(cfg); }
        SampleLibrary lib("/");
        sources = lib.loadInto(m, genreDir, instJsons).waveSources;
        m.build(only, instJsons);
        AudioBuffer block(2, 128);
        double inClip = 0, after = 0;
        long pos = 0;
        while (pos < (long)(4.0 * 44100)) {
            m.pullBlock(block, 128);
            for (int i = 0; i < 128; ++i, ++pos) {
                const double x = std::abs(block.getReadPointer(0)[i]);
                if (pos > 4410 && pos < 2 * 44100 - 4410) inClip = std::max(inClip, x);
                if (pos > (long)(2.1 * 44100)) after = std::max(after, x);
            }
        }
        return std::pair<double, double>{inClip, after};
    };
    int sources = 0;
    const auto dry = render(false, sources);
    check(sources == 1, "one wave source registered, got " + std::to_string(sources));
    check(dry.first > 0.1, "the Vocal lane sounds during the clip (dry peak " + std::to_string(dry.first) + ")");
    check(dry.second < 1e-6, "the clip ends with its length (dry peak after " + std::to_string(dry.second) + ")");
    // (3) with the mix on: the lane routes through the vocals group (vocalsLaSinger) and sounds.
    const auto wet = render(true, sources);
    check(wet.first > 0.01, "the Vocal lane sounds with the mix on (peak " + std::to_string(wet.first) + ")");

    // (3c) the Dry switch (docs/superpowers/specs/2026-12-05-vocal-render-design.md): the vocal group's lanes send
    // nothing to reverb, delay or chorus and its bus plugins are bypassed, so nothing rings on after the clip; off
    // again plays exactly as before; an unknown bus throws.
    {
        auto take = [&](int dryMode) {  // 0 never dry, 1 dry, 2 dry on then off before playing
            Mixer m(44100.0, 128, 0.5, stubs);
            m.setMixEnabled(true);
            m.setMixConfig(cfg);
            SampleLibrary lib("/");
            lib.loadInto(m, genreDir, instJsons);
            m.build(only, instJsons);
            const nlohmann::json info = nlohmann::json::parse(m.laneInfoJson());
            const std::string group = info.at("lanes").at(0).at("fxGroup").get<std::string>();
            if (dryMode >= 1) m.setGroupDry(group, true);
            if (dryMode == 2) m.setGroupDry(group, false);
            AudioBuffer block(2, 128);
            std::vector<float> outL;
            for (long pos = 0; pos < (long)(4.0 * 44100); pos += 128) {
                m.pullBlock(block, 128);
                outL.insert(outL.end(), block.getReadPointer(0), block.getReadPointer(0) + 128);
            }
            return outL;
        };
        auto peak = [](const std::vector<float>& x, double from, double to) {
            double p = 0;
            for (long i = (long)(from * 44100); i < (long)(to * 44100) && i < (long)x.size(); ++i) p = std::max(p, (double)std::abs(x[(size_t)i]));
            return p;
        };
        const auto plain = take(0), dryOut = take(1), back = take(2);
        check(peak(plain, 2.3, 4.0) > 1e-4, "with the mix, the vocal rings on after the clip (reverb/delay), peak " + std::to_string(peak(plain, 2.3, 4.0)));
        check(peak(dryOut, 0.1, 1.9) > 0.01, "dry: the vocal still sounds during the clip");
        // What is left after the clip is the master bus's own floor (its plugins' dither, ~ -67 dB, not decaying), far
        // under the vocal's reverb and delay tail without the switch.
        check(peak(dryOut, 2.3, 4.0) < peak(plain, 2.3, 4.0) / 20 && peak(dryOut, 2.3, 4.0) < 1e-3,
              "dry: no reverb or delay rings on after the clip, peak " + std::to_string(peak(dryOut, 2.3, 4.0)) + " vs " + std::to_string(peak(plain, 2.3, 4.0)));
        check(back == plain, "dry on then off plays exactly as never dry");
        Mixer m(44100.0, 128, 0.5, stubs);
        m.setMixEnabled(true);
        m.setMixConfig(cfg);
        SampleLibrary lib("/");
        lib.loadInto(m, genreDir, instJsons);
        m.build(only, instJsons);
        bool threw = false;
        try { m.setGroupDry("noSuchBus", true); } catch (const std::exception&) { threw = true; }
        check(threw, "an unknown group bus throws");
    }

    // (3b) a take at another sample rate (SoulX writes 48 kHz) plays at its own pitch and length: 330 Hz for 2 s,
    // not 1.47 semitones flat and 9 % long as when its samples were played one for one at 44.1 kHz.
    {
        const fs::path take48 = tmp / "take48.wav";
        writeSineWav(take48, 2.0, 48000);
        nlohmann::json inst48 = clipsInst;
        inst48["clips"][0]["sourcePath"] = take48.string();
        std::vector<nlohmann::json> insts48 = {inst48};
        Mixer m(44100.0, 128, 0.5, stubs);
        SampleLibrary lib("/");
        lib.loadInto(m, genreDir, insts48);
        m.build(only, insts48);
        AudioBuffer block(2, 128);
        std::vector<float> out;
        while (out.size() < (size_t)(4.0 * 44100)) {
            m.pullBlock(block, 128);
            for (int i = 0; i < 128; ++i) out.push_back(block.getReadPointer(0)[i]);
        }
        // Rising zero crossings over 0.2–1.8 s: 330 Hz → 528.
        int rises = 0;
        for (size_t i = (size_t)(0.2 * 44100) + 1; i < (size_t)(1.8 * 44100); ++i)
            if (out[i - 1] < 0 && out[i] >= 0) ++rises;
        const double hz = rises / 1.6;
        check(std::abs(hz - 330.0) < 2.0, "a 48 kHz take plays at 330 Hz, got " + std::to_string(hz) + " Hz");
        double after = 0;
        for (size_t i = (size_t)(2.05 * 44100); i < out.size(); ++i) after = std::max(after, (double)std::abs(out[i]));
        check(after < 1e-6, "a 48 kHz take lasts 2 s (peak after " + std::to_string(after) + ")");
    }

    // (4) a missing take is an error, never a silent render without the vocal
    {
        nlohmann::json bad = clipsInst;
        bad["clips"][0]["sourcePath"] = (tmp / "no-such-take.wav").string();
        std::vector<nlohmann::json> badInsts = {bad};
        Mixer m(44100.0, 128, 0.5, stubs);
        SampleLibrary lib("/");
        bool threw = false;
        try { lib.loadInto(m, genreDir, badInsts); } catch (const std::exception& e) {
            threw = std::string(e.what()).find("no-such-take.wav") != std::string::npos;
        }
        check(threw, "a missing take file throws, naming it");
    }

    // (5) per-lane sends: an instrument's fxSends object replaces the table sends for its lane only
    if (vocal) {
        nlohmann::json wetInst = clipsInst;
        wetInst["id"] = 60001;
        wetInst["name"] = "Vocal wet";
        wetInst["fxSends"] = {{"reverb", -10}, {"delay", -18}, {"chorus", -100}};
        ResolvedEvents two = only;
        Track wetTrack = *vocal;
        wetTrack.name = "Vocal wet";
        two.tracks.push_back(wetTrack);
        std::vector<nlohmann::json> twoInsts = {clipsInst, wetInst};
        auto sendsOf = [&](const std::vector<nlohmann::json>& insts, const ResolvedEvents& ev2) {
            Mixer m(44100.0, 128, 0.5, stubs);
            m.setMixEnabled(true);
            m.setMixConfig(cfg);
            SampleLibrary lib("/");
            lib.loadInto(m, genreDir, insts);
            m.build(ev2, insts);
            return nlohmann::json::parse(m.laneInfoJson());
        };
        const auto info = sendsOf(twoInsts, two);
        const nlohmann::json* dryLane = nullptr;
        const nlohmann::json* wetLane = nullptr;
        for (const auto& l : info.at("lanes")) {
            if (l.at("track") == "Vocal") dryLane = &l;
            if (l.at("track") == "Vocal wet") wetLane = &l;
        }
        check(dryLane && wetLane, "both Vocal lanes exist");
        if (dryLane && wetLane) {
            const auto& w = wetLane->at("sendsDb");
            check(w.at("reverb") == -10 && w.at("delay") == -18 && w.at("chorus") == -100,
                  "the wet lane uses its fxSends: " + w.dump());
            const mix::FxSends t = cfg.laneSends(dryLane->at("fxGroup").get<std::string>(), "vocalsLaSinger", info.at("genre").get<std::string>());
            const auto& d = dryLane->at("sendsDb");
            check(d.at("reverb") == t.reverb && d.at("delay") == t.delay && d.at("chorus") == t.chorus,
                  "the lane without fxSends keeps the table sends: " + d.dump());
        }
        // Pro mode sets a take lane's sends too (owner 2026-11-29: "Change it"): a Pro send is the track's absolute
        // level, as for every lane, and a lifted lane (fxSendsLift, the wetter chorus) plays it that much higher.
        {
            nlohmann::json liftInst = wetInst;
            liftInst["id"] = 60002;
            liftInst["name"] = "Vocal wet+chorus";
            liftInst["fxSends"] = {{"reverb", -10}, {"delay", -21}, {"chorus", -100}};
            liftInst["fxSendsLift"] = {{"reverb", 4}, {"delay", 3}, {"chorus", 0}};
            ResolvedEvents three = two;
            Track liftTrack = *vocal;
            liftTrack.name = "Vocal wet+chorus";
            three.tracks.push_back(liftTrack);
            nlohmann::json dryInst = clipsInst;
            dryInst["fxSends"] = {{"reverb", -100}, {"delay", -100}, {"chorus", -100}};
            std::vector<nlohmann::json> proInsts = {dryInst, wetInst, liftInst};
            auto proSends = [&](const nlohmann::json& pj, bool live) {
                const mix::MixConfig proCfg = mix::MixConfig::fromJson(pj);
                Mixer m(44100.0, 128, 0.5, stubs);
                m.setMixEnabled(true);
                m.setMixConfig(proCfg);
                SampleLibrary lib("/");
                lib.loadInto(m, genreDir, proInsts);
                m.build(three, proInsts);
                if (live)
                    for (int li = 0; li < m.laneCount(); ++li) {
                        m.setLaneSendDb(li, 0, -8.0f);
                        m.setLaneSendDb(li, 1, -100.0f);
                    }
                std::map<std::string, nlohmann::json> out;
                const nlohmann::json info3 = nlohmann::json::parse(m.laneInfoJson());
                for (const auto& l : info3.at("lanes")) out[l.at("track").get<std::string>()] = l.at("sendsDb");
                return out;
            };
            nlohmann::json pj = nlohmann::json::parse(readFile(AUDIO_CLIPS_MIX_CONFIG));
            // Song overrides: the track's entry, written for every lane of the track (song-schema withVocalTrackLanes).
            for (const char* lane : {"Vocal", "Vocal wet", "Vocal wet+chorus"}) pj["laneOverrides"][lane] = {{"reverb", -8}, {"delay", -100}};
            for (bool live : {false, true}) {
                nlohmann::json cfgJ = live ? nlohmann::json::parse(readFile(AUDIO_CLIPS_MIX_CONFIG)) : pj;
                auto sd = proSends(cfgJ, live);
                const std::string how = live ? "live" : "song overrides";
                check(sd.count("Vocal") && sd.count("Vocal wet") && sd.count("Vocal wet+chorus"), "all three take lanes seen (" + how + ")");
                if (!sd.count("Vocal wet+chorus")) continue;
                check(sd["Vocal"].at("reverb") == -8 && sd["Vocal"].at("delay") == -100 && sd["Vocal"].at("chorus") == -100,
                      "the dry take lane takes the Pro sends (" + how + "): " + sd["Vocal"].dump());
                check(sd["Vocal wet"].at("reverb") == -8 && sd["Vocal wet"].at("delay") == -100 && sd["Vocal wet"].at("chorus") == -100,
                      "the wet take lane takes the Pro sends (" + how + "): " + sd["Vocal wet"].dump());
                check(sd["Vocal wet+chorus"].at("reverb") == -4 && sd["Vocal wet+chorus"].at("delay") == -100 && sd["Vocal wet+chorus"].at("chorus") == -100,
                      "the lifted lane plays the Pro send raised by its lift, off stays off (" + how + "): " + sd["Vocal wet+chorus"].dump());
            }
            // A Pro send near the top of the range: the lifted lane stops at +12 dB.
            {
                nlohmann::json top = nlohmann::json::parse(readFile(AUDIO_CLIPS_MIX_CONFIG));
                for (const char* lane : {"Vocal", "Vocal wet", "Vocal wet+chorus"}) top["laneOverrides"][lane] = {{"reverb", 10}};
                auto sd = proSends(top, false);
                check(sd["Vocal wet"].at("reverb") == 10 && sd["Vocal wet+chorus"].at("reverb") == 12,
                      "the lifted lane's Pro send is clamped to +12 dB: " + sd["Vocal wet+chorus"].dump());
            }
            // Without Pro changes the lifted lane keeps its own sends.
            auto plain = proSends(nlohmann::json::parse(readFile(AUDIO_CLIPS_MIX_CONFIG)), false);
            check(plain["Vocal wet+chorus"].at("reverb") == -10 && plain["Vocal wet+chorus"].at("delay") == -21,
                  "without Pro changes the lifted lane keeps its fxSends: " + plain["Vocal wet+chorus"].dump());
            // A partial fxSendsLift throws, naming the lane and the key.
            bool threw = false;
            liftInst["fxSendsLift"] = {{"reverb", 4}, {"delay", 3}};
            proInsts = {dryInst, wetInst, liftInst};
            try { proSends(pj, false); } catch (const std::exception& e) {
                const std::string msg = e.what();
                threw = msg.find("Vocal wet+chorus") != std::string::npos && msg.find("chorus'") != std::string::npos;
            }
            check(threw, "an fxSendsLift object missing a key throws, naming the lane and the key");
        }
        // a partial fxSends object throws, naming the lane and the key
        nlohmann::json partial = wetInst;
        partial["fxSends"] = {{"reverb", -10}, {"delay", -18}};
        bool threw = false;
        ResolvedEvents wetOnly = only;
        wetOnly.tracks.clear();
        wetOnly.tracks.push_back(wetTrack);
        try { sendsOf({partial}, wetOnly); } catch (const std::exception& e) {
            const std::string msg = e.what();
            threw = msg.find("Vocal wet") != std::string::npos && msg.find("chorus") != std::string::npos;
        }
        check(threw, "an fxSends object missing a key throws, naming the lane and the key");
    }

    // (6) uploaded tracks (docs/superpowers/specs/2026-11-29-upload-and-record-tracks-design.md): a clip at an absolute
    // startSec (seconds from the song's start) instead of a section; before 0 s its start is not heard.
    {
        auto userInst = [&](double startSec) {
            return nlohmann::json{
                {"id", 60100}, {"name", "Guitar take"}, {"type", "audioClips"}, {"lowLevelType", "electricGuitarsStratDriveStereo"},
                {"clips", nlohmann::json::array({{{"startSec", startSec}, {"key", "take-u.wav"}, {"sourcePath", take.string()}, {"durationSec", 2.0}}})},
            };
        };
        // the dry peak over [from, to) seconds of a render of the clip alone
        auto peakOf = [&](const nlohmann::json& inst, double from, double to) {
            std::vector<std::string> strs = instStrings;
            strs.push_back(inst.dump());
            ResolvedEvents all = Resolver().resolve(songText, strs);
            ResolvedEvents one;
            one.lengthSec = all.lengthSec;
            one.secPerBeat = all.secPerBeat;
            for (const auto& t : all.tracks) if (t.name == "Guitar take") one.tracks.push_back(t);
            check(one.tracks.size() == 1 && one.tracks[0].clips.size() == 1, "an uploaded track resolves to one clip");
            std::vector<nlohmann::json> insts = {inst};
            Mixer m(44100.0, 128, 0.5, stubs);
            SampleLibrary lib("/");
            lib.loadInto(m, genreDir, insts);
            m.build(one, insts);
            AudioBuffer block(2, 128);
            double peak = 0;
            long pos = 0;
            while (pos < (long)(4.0 * 44100)) {
                m.pullBlock(block, 128);
                for (int i = 0; i < 128; ++i, ++pos)
                    if (pos >= (long)(from * 44100) && pos < (long)(to * 44100)) peak = std::max(peak, (double)std::abs(block.getReadPointer(0)[i]));
            }
            return peak;
        };
        // clip at absolute startSec
        {
            std::vector<std::string> strs = instStrings;
            strs.push_back(userInst(1.0).dump());
            ResolvedEvents all = Resolver().resolve(songText, strs);
            const Track* t = nullptr;
            for (const auto& x : all.tracks) if (x.name == "Guitar take") t = &x;
            check(t && std::abs(t->clips.front().startSec - 1.0) < 1e-9 && std::abs(t->clips.front().endSec - 3.0) < 1e-9, "a clip at startSec 1.0 runs 1.0-3.0 s");
            check(peakOf(userInst(1.0), 0.05, 0.95) < 1e-6, "silent before its start");
            check(peakOf(userInst(1.0), 1.1, 1.9) > 0.1, "sounding after its start");
        }
        // clip with negative startSec plays from its offset
        {
            check(peakOf(userInst(-1.0), 0.05, 0.95) > 0.1, "a clip at -1.0 s sounds from 0 s");
            check(peakOf(userInst(-1.0), 1.05, 3.0) < 1e-6, "a clip at -1.0 s ends at 1.0 s");
        }
        // clip with segment and startSec throws
        {
            nlohmann::json both = userInst(0.0);
            both["clips"][0]["segment"] = firstSeg;
            std::vector<std::string> strs = instStrings;
            strs.push_back(both.dump());
            bool threw = false;
            try { Resolver().resolve(songText, strs); } catch (const std::exception& e) {
                threw = std::string(e.what()).find("exactly one of segment or startSec") != std::string::npos;
            }
            check(threw, "a clip with both segment and startSec throws");
        }
    }

    // (7) a trimmed uploaded clip: offsetSec skips into its file; fadeInSec / fadeOutSec ramp it in and out.
    {
        const fs::path late = tmp / "late.wav";
        writeSineWav(late, 2.0, 44100, 0.5);  // silent for 0.5 s, then the tone
        auto inst = [&](nlohmann::json clip) {
            clip["key"] = "take-t.wav";
            clip["sourcePath"] = late.string();
            return nlohmann::json{{"id", 60200}, {"name", "Trimmed"}, {"type", "audioClips"}, {"lowLevelType", "synthsArpeggiated"},
                                  {"clips", nlohmann::json::array({clip})}};
        };
        auto peak = [&](const nlohmann::json& in, double from, double to) {
            std::vector<std::string> strs = instStrings;
            strs.push_back(in.dump());
            ResolvedEvents all = Resolver().resolve(songText, strs);
            ResolvedEvents one;
            one.lengthSec = all.lengthSec;
            one.secPerBeat = all.secPerBeat;
            for (const auto& t : all.tracks) if (t.name == "Trimmed") one.tracks.push_back(t);
            std::vector<nlohmann::json> insts = {in};
            Mixer m(44100.0, 128, 0.5, stubs);
            SampleLibrary lib("/");
            lib.loadInto(m, genreDir, insts);
            m.build(one, insts);
            AudioBuffer block(2, 128);
            double pk = 0;
            long pos = 0;
            while (pos < (long)(4.0 * 44100)) {
                m.pullBlock(block, 128);
                for (int i = 0; i < 128; ++i, ++pos)
                    if (pos >= (long)(from * 44100) && pos < (long)(to * 44100)) pk = std::max(pk, (double)std::abs(block.getReadPointer(0)[i]));
            }
            return pk;
        };
        // clip with offsetSec skips into its file: from 1.0 s it plays the file from 0.5 s (the tone), for 1.0 s
        const auto trimmed = inst({{"startSec", 1.0}, {"offsetSec", 0.5}, {"durationSec", 1.0}});
        check(peak(trimmed, 1.02, 1.4) > 0.1, "a clip trimmed by 0.5 s plays its file from 0.5 s (the tone at once)");
        check(peak(trimmed, 2.05, 3.0) < 1e-6, "a trimmed clip stops after its length");
        check(peak(inst({{"startSec", 1.0}, {"durationSec", 1.0}}), 1.02, 1.45) < 1e-6, "untrimmed, the file's silent start plays first");
        // clip fades in and out
        const auto faded = inst({{"startSec", 0.0}, {"offsetSec", 0.5}, {"durationSec", 1.5}, {"fadeInSec", 0.5}, {"fadeOutSec", 0.5}});
        const double full = peak(faded, 0.6, 0.9);
        check(full > 0.1, "a faded clip is at full level between its fades");
        check(peak(faded, 0.0, 0.1) < 0.25 * full, "a fade-in starts quiet");
        check(peak(faded, 1.4, 1.5) < 0.25 * full, "a fade-out ends quiet");
        // a clip that reads past its file's end throws
        bool threw = false;
        try { peak(inst({{"startSec", 0.0}, {"offsetSec", 1.5}, {"durationSec", 1.0}}), 0, 1); } catch (const std::exception& e) {
            threw = std::string(e.what()).find("past the end") != std::string::npos;
        }
        check(threw, "a clip reading past its file's end throws");
        // a clip's own gainDb (vocal chops under the singing play 5 dB down, owner 2026-12-13)
        const double plain = peak(inst({{"startSec", 0.0}, {"offsetSec", 0.5}, {"durationSec", 1.5}}), 0.3, 1.2);
        const double down = peak(inst({{"startSec", 0.0}, {"offsetSec", 0.5}, {"durationSec", 1.5}, {"gainDb", -5.0}}), 0.3, 1.2);
        check(plain > 0.1 && std::abs(down / plain - std::pow(10.0, -5.0 / 20.0)) < 0.01, "a clip with gainDb -5 plays 5 dB down");
    }

    fs::remove_all(tmp);
    if (failures == 0) std::printf("PASS audio_clips_test\n");
    return failures == 0 ? 0 : 1;
}
