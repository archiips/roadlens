// Feed recorded JPEGs or live rendered RGBA frames to the same NanoDet decoder.
#include "nanodet.hpp"
#include "video.hpp"
#include <algorithm>
#include <array>
#include <iostream>
#include <stdexcept>
#include <string_view>
#include <vector>

namespace {
void report(NanoDet& detector, const AVFrame& frame) {
    std::cout << "[";
    bool first = true;
    for (const auto& d : detector.detect(frame)) {
        if (!first) std::cout << ",";
        first = false;
        std::cout << "[" << d.class_id << "," << d.confidence << ","
                  << d.x1 << "," << d.y1 << "," << d.x2 << "," << d.y2 << "]";
    }
    std::cout << "]\n" << std::flush;
}

// Two big-endian 16-bit dimensions, then tightly packed RGBA bytes.
void stream(NanoDet& detector) {
    std::array<unsigned char, 4> size{};
    std::vector<unsigned char> pixels;
    while (std::cin.read(reinterpret_cast<char*>(size.data()), size.size())) {
        const int width = size[0] * 256 + size[1];
        const int height = size[2] * 256 + size[3];
        if (width < 16 || height < 16 || width > 640 || height > 640)
            throw std::runtime_error("Invalid live frame dimensions");
        const auto bytes = width * height * 4;
        pixels.resize(bytes + AV_INPUT_BUFFER_PADDING_SIZE);
        if (!std::cin.read(reinterpret_cast<char*>(pixels.data()), bytes))
            throw std::runtime_error("Incomplete live frame");
        std::fill(pixels.begin() + bytes, pixels.end(), 0);
        AVFrame frame{};
        frame.format = AV_PIX_FMT_RGBA;
        frame.width = width;
        frame.height = height;
        frame.data[0] = pixels.data();
        frame.linesize[0] = width * 4;
        report(detector, frame);
    }
    if (std::cin.gcount()) throw std::runtime_error("Incomplete live frame header");
}
}

int main(int argc, char** argv) try {
    if (argc < 3) throw std::runtime_error("Expected a model and image paths or --rgba-stdin");
    NanoDet detector(argv[1]);
    if (argc == 3 && std::string_view(argv[2]) == "--rgba-stdin") {
        stream(detector);
        return 0;
    }
    for (int i = 2; i < argc; ++i) {
        VideoReader reader(argv[i]);
        const auto* frame = reader.next();
        if (!frame) throw std::runtime_error("Missing image frame");
        report(detector, *frame);
    }
} catch (const std::exception& e) {
    std::cerr << e.what() << "\n";
    return 1;
}
