#!/bin/sh
set -eu
engine=${1:?Supply the path to the configured edge perception engine}
cache="$engine/build/CMakeCache.txt"
setting() {
    sed -n "s/^$1:[^=]*=//p" "$cache"
}
ort=$(setting ORT_LIBRARY)
mkdir -p data
c++ -std=c++20 -O2 -I"$engine/src" -I"$(setting ORT_INCLUDE)" -I"$(setting FFMPEG_INCLUDE)" \
    scripts/detect_frames.cpp "$engine/src/video.cpp" "$engine/src/nanodet.cpp" \
    "$ort" -Wl,-rpath,"$(dirname "$ort")" "$(setting FFMPEG_avformat)" "$(setting FFMPEG_avcodec)" \
    "$(setting FFMPEG_avutil)" "$(setting FFMPEG_swscale)" -o data/detect_frames
