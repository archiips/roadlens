"""Repackage viewer sources without rerunning inference or changing the clip."""
import json
import math
from pathlib import Path

WEB = Path(__file__).resolve().parents[1] / "camera-study"
PAGE = WEB / "scene/RoadLens.html"
MARKER = "window.recording="


def preview_overlay(frame):
    """Project the central frame's labels before the rest of the clip arrives."""
    k = frame["intrinsics"]
    width, height = int(k["width_px"]), int(k["height_px"])

    def project(point):
        x, y, z = point
        if z <= 0 or not all(map(math.isfinite, point)):
            raise ValueError("Preview points must be in front of the camera")
        return f'{k["fx_px"]*x/z+k["cx_px"]:.3f},{k["fy_px"]*y/z+k["cy_px"]:.3f}'

    corners = [project(p) for p in frame["truck"]]
    edges = "".join(f"M{start}L{corners[i ^ bit]}"
                    for i, start in enumerate(corners) for bit in (1, 2, 4) if not i & bit)
    strip = " ".join(project(p) for p in frame["crossing"])
    return f"""<svg aria-hidden="true" viewBox="0 0 {width} {height}" preserveAspectRatio="xMinYMid slice">
      <path d="{edges}" fill="none" stroke="#ffbd6d" stroke-width="2" vector-effect="non-scaling-stroke"/>
      <polygon points="{strip}" fill="#85ecff55" stroke="#96f1ff" stroke-width="2"
               stroke-dasharray="5 3" vector-effect="non-scaling-stroke"/>
    </svg>
    <p id="previewKey" role="status"><span>Amber marks the truck box.</span>
      <span>Blue follows the mapped crossing, even where the truck hides it.</span></p>"""


def write_viewer(payload):
    clip = json.loads(payload)
    if clip["version"] != 1:
        raise ValueError("Expected the version 1 recording")
    html = (WEB / "index.html").read_text()
    # Put the real frame before the large inline script so a streaming browser
    # can paint it while the rest of the recording is still arriving.
    frame = clip["frames"][clip["start"]]
    photo = frame["photo"]
    if not photo.isascii() or not all(c.isalnum() or c in "+/=" for c in photo):
        raise ValueError("Invalid preview image")
    html = html.replace('<img id="plate"', '<img id="plate" src="data:image/jpeg;base64,' + photo + '"')
    if frame.get("truck"):
        html = html.replace("<!-- calibrated preview -->", preview_overlay(frame))
    else:
        start = html.index('<input id="previewToggle"')
        html = html[:start] + html[html.index('<p id="previewHint"', start):]
    html = html.replace('<link rel="stylesheet" href="style.css">',
                        '<style>' + (WEB / "style.css").read_text() + '</style>')
    # Inline the small, fixed module graph in dependency order. Keep helpers
    # private (both the viewer and the experiment define vector operations).
    modules = []
    for name, dependencies, exports in [
        ("fallback.js", "", "startFallback"),
        ("visibility.mjs", "", "classify,sightlines"),
        ("experiment.mjs", 'import {sightlines} from "./visibility.mjs";', "experiment,offsets"),
        ("simulation.mjs", 'import {experiment} from "./experiment.mjs";', "setupSimulation"),
    ]:
        source = (WEB / name).read_text().removeprefix(dependencies).strip()
        end = "export {" + exports + "};"
        if not source.endswith(end):
            raise ValueError(f"Update viewer packaging for {name}")
        modules.append("const {" + exports + "}=(()=>{\n" + source.removesuffix(end)
                       + "return {" + exports + "};})();\n")
    viewer = (WEB / "viewer.js").read_text()
    viewer = viewer.removeprefix('import {sightlines} from "./visibility.mjs";\n'
                                 'import {setupSimulation} from "./simulation.mjs";\n')
    viewer = viewer.removeprefix('import {startFallback} from "./fallback.js";\n')
    code = "".join(modules) + viewer
    tag = '<script type="module" src="viewer.js"></script>'
    if "import " in code or html.count(tag) != 1 or "</script" in payload.lower():
        raise ValueError("Unexpected offline viewer input")
    script = MARKER + payload + ";\n" + code
    html = html.replace(tag, '<script type="module">' + script + '</script>')
    temporary = PAGE.with_suffix(".tmp")
    temporary.write_text(html)
    temporary.replace(PAGE)


if __name__ == "__main__":
    payload = PAGE.read_text().split(MARKER, 1)[1].split(";\n", 1)[0]
    write_viewer(payload)
