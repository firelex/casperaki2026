// casperaki_fx — runs audio through a chain of the engine's own effects (the AirWindows plugins and the bespoke ones
// the mix uses: compressors, clippers, saturation, EQ, plates, delays), offline. Used to finish synthesized samples
// (packages/arrangement/scripts/techno-sounds, owner 2026-12-02: "Can we use some FX we have in our engine?").
//
//   casperaki_fx <in.f32> <out.f32> <sample rate> <chain>
//
// Audio is raw interleaved stereo float32. <chain> is "Plugin:p0,p1,...|Plugin:..." with each plugin's parameters as
// 0..1 values in the plugin's own order (AwPlugins.h); a plugin with fewer values keeps its defaults for the rest.

#include <cstdio>
#include <cstdlib>
#include <functional>
#include <map>
#include <memory>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

#include "../src/audio/airwindows/AwPlugins.h"

using casperaki::aw::Plugin;

static const std::map<std::string, std::function<std::unique_ptr<Plugin>()>>& factories() {
    using namespace casperaki::aw;
    static const std::map<std::string, std::function<std::unique_ptr<Plugin>()>> f = {
        {"Air2", makeAir2}, {"DeEss", makeDeEss}, {"Huge", makeHuge}, {"StereoChorus", makeStereoChorus},
        {"TexturizeMS", makeTexturizeMS}, {"kPlateA", makeKPlateA}, {"kPlateD", makeKPlateD}, {"Pyewacket", makePyewacket},
        {"EQ", makeEQ}, {"Logical4", makeLogical4}, {"NC17", makeNC17}, {"Thunder", makeThunder}, {"ADClip7", makeADClip7},
        {"TapeDelay", makeTapeDelay}, {"Console8BussIn", makeConsole8BussIn}, {"Console8BussOut", makeConsole8BussOut},
    };
    return f;
}

static std::vector<std::string> split(const std::string& s, char sep) {
    std::vector<std::string> out;
    std::stringstream ss(s);
    std::string item;
    while (std::getline(ss, item, sep)) if (!item.empty()) out.push_back(item);
    return out;
}

int main(int argc, char** argv) {
    try {
        if (argc != 5) throw std::runtime_error("usage: casperaki_fx <in.f32> <out.f32> <sample rate> <chain>");
        const double sr = std::atof(argv[3]);
        if (!(sr > 0)) throw std::runtime_error("bad sample rate");
        std::FILE* in = std::fopen(argv[1], "rb");
        if (!in) throw std::runtime_error(std::string("cannot read ") + argv[1]);
        std::vector<float> inter;
        float buf[4096];
        size_t n;
        while ((n = std::fread(buf, sizeof(float), 4096, in)) > 0) inter.insert(inter.end(), buf, buf + n);
        std::fclose(in);
        if (inter.size() % 2) throw std::runtime_error("the input is not interleaved stereo");
        const size_t frames = inter.size() / 2;
        std::vector<float> l(frames), r(frames);
        for (size_t i = 0; i < frames; ++i) { l[i] = inter[2 * i]; r[i] = inter[2 * i + 1]; }

        std::vector<std::unique_ptr<Plugin>> chain;
        for (const auto& spec : split(argv[4], '|')) {
            const auto colon = spec.find(':');
            const std::string name = spec.substr(0, colon);
            const auto it = factories().find(name);
            if (it == factories().end()) throw std::runtime_error("unknown plugin " + name);
            auto p = it->second();
            p->setSampleRate(sr);
            if (colon != std::string::npos) {
                const auto values = split(spec.substr(colon + 1), ',');
                if ((int)values.size() > p->numParams()) throw std::runtime_error(name + " takes " + std::to_string(p->numParams()) + " parameters");
                for (size_t k = 0; k < values.size(); ++k) p->setParam((int)k, (float)std::atof(values[k].c_str()));
            }
            chain.push_back(std::move(p));
        }

        const int block = 512;
        std::vector<float> ol(block), orr(block), il(block), ir(block);
        for (size_t at = 0; at < frames; at += block) {
            const int m = (int)std::min<size_t>(block, frames - at);
            std::copy(l.begin() + at, l.begin() + at + m, il.begin());
            std::copy(r.begin() + at, r.begin() + at + m, ir.begin());
            for (auto& p : chain) {
                float* ins[2] = {il.data(), ir.data()};
                float* outs[2] = {ol.data(), orr.data()};
                p->process(ins, outs, m);
                std::copy(ol.begin(), ol.begin() + m, il.begin());
                std::copy(orr.begin(), orr.begin() + m, ir.begin());
            }
            std::copy(il.begin(), il.begin() + m, l.begin() + at);
            std::copy(ir.begin(), ir.begin() + m, r.begin() + at);
        }
        std::FILE* out = std::fopen(argv[2], "wb");
        if (!out) throw std::runtime_error(std::string("cannot write ") + argv[2]);
        for (size_t i = 0; i < frames; ++i) { inter[2 * i] = l[i]; inter[2 * i + 1] = r[i]; }
        std::fwrite(inter.data(), sizeof(float), inter.size(), out);
        std::fclose(out);
        return 0;
    } catch (const std::exception& e) {
        std::fprintf(stderr, "casperaki_fx: %s\n", e.what());
        return 1;
    }
}
