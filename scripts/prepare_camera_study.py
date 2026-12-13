"""Package a synchronized AV2 interval for the offline viewer."""
from itertools import product
from pathlib import Path
import base64
import json
import hashlib
import subprocess
import sys

import numpy as np
import pyarrow.feather as feather
from PIL import Image

from exterior_context import assemble
from futures import export as export_futures
from study_crossing import CAM, CROSSING, PAIRS, ROOT, TRUCK, pose, read, transform

OUT = Path(__file__).resolve().parents[1] / "camera-study/scene"


def package_frame(frame, sweep):
    poses = {r["timestamp_ns"]: pose(r) for r in read("city_SE3_egovehicle.feather")}
    sensor = next(r for r in read("calibration/egovehicle_SE3_sensor.feather") if r["sensor_name"] == CAM)
    camera = poses[frame] @ pose(sensor)
    city_to_view = np.linalg.inv(camera)
    ego_to_view = city_to_view @ poses[sweep]
    k = next(r for r in read("calibration/intrinsics.feather") if r["sensor_name"] == CAM)
    model = json.loads(next(ROOT.glob("map/log_map_archive_*.json")).read_text())

    def vertices(rows):
        return transform(city_to_view, np.array([[p[c] for c in "xyz"] for p in rows]))

    crossing = next(r for r in model["pedestrian_crossings"].values() if r["id"] == CROSSING)
    outline = vertices(crossing["edge1"] + crossing["edge2"][::-1])
    lanes, pairs = [], []
    for lane in model["lane_segments"].values():
        pair = []
        for side in ("left_lane_boundary", "right_lane_boundary"):
            line = vertices(lane[side])
            if np.min(np.linalg.norm(line, axis=1)) < 100:
                lanes.append(line.round(3).tolist())
                pair.append(len(lanes)-1)
        if len(pair)==2:
            pairs.append(pair)
    truck = next((r for r in read("annotations.feather")
                  if r["timestamp_ns"] == sweep and r["track_uuid"] == TRUCK), None)
    corners = None
    if truck:
        half = np.array([truck[c+"_m"] for c in ("length", "width", "height")]) / 2
        corners = transform(ego_to_view @ pose(truck), np.array(list(product((-1,1), repeat=3))) * half).tolist()
    table = feather.read_table(ROOT/f"{sweep}.feather")
    xyz = transform(ego_to_view, np.column_stack([table[c].to_numpy() for c in "xyz"]))
    keep = (np.linalg.norm(xyz, axis=1) < 135) & (xyz[:, 2] > -65)
    xyz = xyz[keep]
    intensity = table["intensity"].to_numpy()[keep].astype(float)
    value = np.clip(.49 + np.sqrt(intensity / 255) * .55, 0, 1)
    rgb = value[:,None] * [168,196,199]
    # Sample only the closest depth band in each image tile to limit foreground color bleed.
    uv = xyz[:,:2] / xyz[:,2,None] * [k["fx_px"],k["fy_px"]] + [k["cx_px"],k["cy_px"]]
    ij = np.floor(uv).astype(int)
    width,height = k["width_px"],k["height_px"]
    inside = np.flatnonzero((xyz[:,2] > 0) & (ij >= 0).all(axis=1) & (ij < [width,height]).all(axis=1))
    x,y = ij[inside].T
    cell = (y//8)*((width+7)//8) + x//8
    nearest = np.full(((height+7)//8)*((width+7)//8), np.inf)
    np.minimum.at(nearest,cell,xyz[inside,2])
    use = xyz[inside,2] <= nearest[cell]+.75
    photo = ROOT/f"{frame}.jpg"
    with Image.open(photo) as image:
        rgb[inside[use]] = np.asarray(image)[y[use],x[use]]*.87+22
    packed = np.zeros(len(xyz), dtype=[("xyz","<i2",3),("rgb","u1",3),("pad","u1")])
    packed["xyz"] = np.rint(xyz*100)
    packed["rgb"] = rgb
    return dict(frame=str(frame), sweep=str(sweep), count=len(xyz), intrinsics=k,
                cameraToEgo=pose(sensor).tolist(), framePose=poses[frame].tolist(),
                sweepPose=poses[sweep].tolist(), track=TRUCK if truck else None,
                crossing=outline.tolist(), lanes=lanes, roadPairs=pairs, truck=corners,
                step=(ego_to_view[:3,:3] @ [0,-3,0]).tolist(),
                photo=base64.b64encode(photo.read_bytes()).decode(),
                points=base64.b64encode(packed.tobytes()).decode())


def prepare(model):
    OUT.mkdir(exist_ok=True)
    digest = hashlib.sha256(model.read_bytes()).hexdigest()
    if digest != "4b82da9944b88577175ee23a459dce2e26e6e4be573def65b1055dc2d9720186":
        raise ValueError("Expected OpenCV Zoo NanoDet November 2022")
    times = sorted(int(f.stem) for f in ROOT.glob("3*.jpg")
                   if PAIRS[0][0] <= int(f.stem) <= PAIRS[-1][0])
    sweeps = [int(f.stem) for f in ROOT.glob("3*.feather")]
    if len(times) != 25 or max(np.diff(times)) > 51_000_000:
        raise ValueError("Run scripts/fetch_interval.py first")
    result = subprocess.check_output([ROOT.parent/"detect_frames", model,
                                      *(ROOT/f"{t}.jpg" for t in times)], text=True)
    predictions = [json.loads(row) for row in result.splitlines()]
    if len(predictions) != len(times):
        raise ValueError("Incomplete detector output")
    frames = []
    for t in times:
        sweep = min(sweeps, key=lambda ts: abs(ts-t))
        if abs(t-sweep) > 51_000_000:
            raise ValueError(f"Missing sweep near {t}")
        frame = package_frame(t, sweep)
        frame["ms"] = (t-times[0])/1e6
        frames.append(frame)
    package = dict(version=1, camera=CAM, frames=frames, start=times.index(PAIRS[1][0]),
                   detector=dict(name="NanoDet 2022nov", sha256=digest,
                                 byFrame=dict(zip(map(str,times), predictions))))
    package["futures"] = export_futures(frames, package["start"])
    package["context"] = assemble(frames,package["start"])
    print(package["context"]["count"], "context points")
    payload = json.dumps(package, separators=(",",":"), allow_nan=False)
    web = OUT.parent
    html = (web / "index.html").read_text()
    html = html.replace('<link rel="stylesheet" href="style.css">', '<style>' + (web / "style.css").read_text() + '</style>')
    viewer = (web / "viewer.js").read_text()
    geometry = (web / "visibility.mjs").read_text()
    script = "window.recording=" + payload + ";\n" + viewer.replace(
        'import {sightlines} from "./visibility.mjs";', geometry)
    html = html.replace('<script type="module" src="viewer.js"></script>', '<script type="module">' + script + '</script>')
    temporary = OUT/"RoadLens.tmp"
    temporary.write_text(html)
    temporary.replace(OUT/"RoadLens.html")
    print(len(frames), "frames,", sum(map(len,predictions)), "detections")


if __name__ == "__main__":
    prepare(Path(sys.argv[1]))
