"""Run local NanoDet on paired, HUD-free RoadLens driver-camera renders."""
import argparse
import json
from pathlib import Path
import re
import subprocess
import tempfile

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
CITY = ROOT / "camera-study"
WEATHER = ("clear", "rain", "fog")
SIZE = {"width": 960, "height": 540}
# Explicit actors, spread across the image to avoid inter-object occlusion.
# Reference volumes approximate the classic actor meshes in world metres.
CASES = (
    {"cars": [{"x": 2.5, "z": 82, "yaw": 0}, {"x": -4, "z": 67, "yaw": 3.14159}],
     "walkers": [{"x": 10.5, "z": 77, "yaw": 0, "id": 1}]},
    {"cars": [{"x": -2.5, "z": 89, "yaw": 3.14159}],
     "walkers": [{"x": 7.5, "z": 84, "yaw": 0, "id": 2},
                 {"x": -10.5, "z": 84, "yaw": 0, "id": 3}]},
    {"cars": [], "walkers": []},
)
PAGE = """<!doctype html><meta charset="utf-8">
<style>body {margin:0; background:#000} #camera {position:absolute;inset:0}
canvas {width:100%;height:100%;display:block}</style>
<canvas id="camera"></canvas>
<script src="{script}"></script>"""
MATRIX = """() => {
  const gl = WebGL2RenderingContext.prototype;
  const vp = new WeakSet();
  const get = gl.getUniformLocation, upload = gl.uniformMatrix4fv;
  gl.getUniformLocation = function(program, name) {
    const location = get.call(this, program, name);
    if (name === "uVP" && location) vp.add(location);
    return location;
  };
  gl.uniformMatrix4fv = function(location, transpose, data, ...rest) {
    if (vp.has(location) && this.canvas.id === "camera") window.captureVP = Array.from(data);
    return upload.call(this, location, transpose, data, ...rest);
  };
}"""


def project(matrix, actor, pedestrian):
    """Project a world-space cuboid independently of NanoDet and the scanner."""
    import math
    width, height = (.32, 1.8) if pedestrian else (1.05, 1.55)
    length = .32 if pedestrian else 2.45
    c, s = math.cos(actor["yaw"]), math.sin(actor["yaw"])
    pixels = []
    for u in (-width, width):
        for v in (-length, length):
            for y in (0, height):
                x = actor["x"] + c*u + s*v
                z = actor["z"] + s*u - c*v
                px, py, _, w = [sum(matrix[row+4*i]*value for i, value in enumerate((x,y,z,1)))
                                for row in range(4)]
                if w <= 0:
                    raise ValueError("Fixture intersects the camera near plane")
                pixels.append(((1+px/w)*SIZE["width"]/2,(1-py/w)*SIZE["height"]/2))
    xs, ys = zip(*pixels)
    box = [min(xs), min(ys), max(xs), max(ys)]
    if not (0 < box[0] < box[2] < SIZE["width"] and 0 < box[1] < box[3] < SIZE["height"]):
        raise ValueError(f"Fixture leaves the driver image: {box}")
    return {"kind": "person" if pedestrian else "vehicle", "box": box}


def capture(output, chrome):
    records = []
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
        fixture = Path(tmp) / "city-camera.html"
        fixture.write_text(PAGE.replace("{script}", (CITY / "city-world.js").as_uri()))
        browser = pw.chromium.launch(executable_path=chrome, args=["--enable-unsafe-swiftshader",
                                                                  "--use-angle=swiftshader"])
        page = browser.new_page(viewport=SIZE, device_scale_factor=1)
        page.route(re.compile(r"^https?://"), lambda route: route.abort())
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(fixture.as_uri())
        page.evaluate(MATRIX)
        page.evaluate("window.captureWorld=createCityWorld(document.querySelector('#camera'))")
        for case_id, actors in enumerate(CASES):
            for weather in WEATHER:
                matrix = page.evaluate("""state => {
                  captureWorld.render(state);
                  return captureVP;
                }""", dict(actors, x=2.5, z=100, yaw=0, speed=0, time=1,
                           hour=12, camera="driver", weather=weather))
                path = output / f"{case_id}-{weather}.png"
                page.locator("#camera").screenshot(path=path, timeout=60_000)
                truth = [project(matrix, actor, key=="walkers")
                         for key, values in actors.items() for actor in values]
                records.append({"file":path.name,"case":case_id,"weather":weather,"truth":truth})
        browser.close()
        if errors:
            raise RuntimeError(errors)
    return records


def iou(a, b):
    area = lambda box: (box[2]-box[0])*(box[3]-box[1])
    intersection = max(0,min(a[2],b[2])-max(a[0],b[0]))*max(0,min(a[3],b[3])-max(a[1],b[1]))
    return intersection/(area(a)+area(b)-intersection)


def match(detections, truth):
    # COCO person, car, bus and truck. Aggregate road vehicles for this fixture.
    classes = {0:"person", 2:"vehicle", 5:"vehicle", 7:"vehicle"}
    relevant = sorted((d for d in detections if d[0] in classes), key=lambda d: -d[1])
    pending = set(range(len(truth)))
    hits, false_positives = [], []
    for class_id, confidence, *box in relevant:
        eligible = [(iou(box,truth[i]["box"]),i) for i in pending if truth[i]["kind"]==classes[class_id]]
        overlap, index = max(eligible, default=(0,None))
        evidence = {"class_id":class_id,"confidence":confidence,"box":box,"iou":round(overlap,3)}
        if overlap>=.5:
            pending.remove(index)
            hits.append(dict(evidence,truth_index=index))
        else:
            false_positives.append(evidence)
    return {"hits":hits,"false_positives":false_positives,"misses":sorted(pending)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chrome", default="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
    parser.add_argument("--detector", type=Path, default=ROOT / "data/detect_frames")
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--output", type=Path, default=ROOT / "data/validation/city-camera")
    args = parser.parse_args()
    if not args.detector.is_file() or not args.model.is_file():
        parser.error("Build the local detector and supply its NanoDet ONNX model")
    args.output.mkdir(parents=True, exist_ok=True)
    records = capture(args.output, args.chrome)
    run = subprocess.run([args.detector,args.model,*(args.output / r["file"] for r in records)],
                         check=True, text=True, stdout=subprocess.PIPE)
    predictions = [json.loads(line) for line in run.stdout.splitlines()]
    if len(predictions)!=len(records):
        raise ValueError("NanoDet returned a different number of frames")
    for record, detections in zip(records,predictions):
        record.update(detections=detections,**match(detections,record["truth"]))
    summary = {weather:{key:sum(len(r[key]) for r in records if r["weather"]==weather)
                        for key in ("hits","misses","false_positives")} for weather in WEATHER}
    report = {"source":"synthetic classic driver camera pixels, offline NanoDet",
              "truth":"projected authored cuboids, checked for frame bounds",
              "iou_threshold":.5,"summary":summary,"frames":records}
    (args.output / "report.json").write_text(json.dumps(report,indent=2)+"\n")
    print(json.dumps(summary,indent=2))


if __name__ == "__main__":
    main()
