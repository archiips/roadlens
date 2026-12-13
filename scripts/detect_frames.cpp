// Feed unmodified recorded JPEGs to the neighboring engine's NanoDet decoder.
#include "nanodet.hpp"
#include "video.hpp"
#include <iostream>
#include <stdexcept>

int main(int argc, char** argv) try {
    if (argc < 3) throw std::runtime_error("Expected a model and one or more image paths");
    NanoDet detector(argv[1]);
    for (int i = 2; i < argc; ++i) {
        VideoReader reader(argv[i]);
        const auto* frame = reader.next();
        if (!frame) throw std::runtime_error("Missing image frame");
        std::cout << "[";
        bool first = true;
        for (const auto& d : detector.detect(*frame)) {
            if (!first) std::cout << ",";
            first = false;
            std::cout << "[" << d.class_id << "," << d.confidence << ","
                      << d.x1 << "," << d.y1 << "," << d.x2 << "," << d.y2 << "]";
        }
        std::cout << "]\n";
    }
} catch (const std::exception& e) {
    std::cerr << e.what() << "\n";
    return 1;
}
