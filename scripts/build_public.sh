#!/bin/sh
# Builds the public static site for Port Meridian into dist/.
# Only the city's own files are copied: the private recorded DC study
# (camera-study/scene, Argoverse data under CC BY-NC-SA) never ships.
# Usage: sh scripts/build_public.sh [base-path]   (default /roadlens/)
set -eu
base="${1:-/roadlens/}"
root="$(cd "$(dirname "$0")/.." && pwd)"
src="$root/camera-study"; out="$root/dist"
rm -rf "$out"; mkdir -p "$out/fonts"
cp "$src"/city*.js "$src"/city*.css "$src"/city-camera-weather.html "$src"/favicon.svg "$src"/og.jpg "$out"/
cp "$src"/fonts/overpass.woff2 "$src"/fonts/OFL.txt "$out/fonts/"
sed -e "s#<meta charset=\"utf-8\">#<meta charset=\"utf-8\">\n<base href=\"$base\">#" \
    -e 's#<html lang="en">#<html lang="en" class="no-recording">#' "$src/City.html" > "$out/index.html"
touch "$out/.nojekyll"
if grep -rl "scene/points\|Argoverse" "$out" >/dev/null 2>&1; then echo "private data reference found" >&2; exit 1; fi
du -sh "$out"; ls "$out" | wc -l
