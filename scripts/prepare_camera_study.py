"""Package one AV2 instant for the local, static Phase 2 viewer."""
from itertools import product
from pathlib import Path
import base64
import json
import shutil

import numpy as np
import pyarrow.feather as feather
from PIL import Image

from study_crossing import CAM, CROSSING, PAIRS, ROOT, TRUCK, pose, read, transform

OUT = Path(__file__).resolve().parents[1] / "camera-study/scene"


def prepare():
    OUT.mkdir(exist_ok=True)
    frame, sweep = PAIRS[1]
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
    lanes = []
    for lane in model["lane_segments"].values():
        for side in ("left_lane_boundary", "right_lane_boundary"):
            line = vertices(lane[side])
            if np.min(np.linalg.norm(line, axis=1)) < 100:
                lanes.append(line.round(3).tolist())
    truck = next(r for r in read("annotations.feather") if r["timestamp_ns"] == sweep and r["track_uuid"] == TRUCK)
    half = np.array([truck[c+"_m"] for c in ("length", "width", "height")]) / 2
    corners = transform(ego_to_view @ pose(truck), np.array(list(product((-1,1), repeat=3))) * half)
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
    packed.tofile(OUT/"points.bin")
    shutil.copyfile(photo, OUT/"street.jpg")
    scene = dict(frame=str(frame), sweep=str(sweep), count=len(xyz), intrinsics=k,
                 crossing=outline.round(4).tolist(), lanes=lanes, truck=corners.round(4).tolist(),
                 step=(ego_to_view[:3,:3] @ [0,-3,0]).tolist())
    (OUT/"scene.json").write_text(json.dumps(scene,separators=(",",":")))
    # Embed the private recording in an ignored offline copy for file:// playback.
    web = OUT.parent
    html = (web / "index.html").read_text()
    html = html.replace('<link rel="stylesheet" href="style.css">', '<style>' + (web / "style.css").read_text() + '</style>')
    payload = {}
    for name, mime in [("street.jpg", "image/jpeg"), ("scene.json", "application/json"), ("points.bin", "application/octet-stream")]:
        encoded = base64.b64encode((OUT / name).read_bytes()).decode("ascii")
        payload["scene/" + name] = f"data:{mime};base64,{encoded}"
    script = "window.localAssets=" + json.dumps(payload) + ";\n" + (web / "viewer.js").read_text()
    html = html.replace('<script type="module" src="viewer.js"></script>', '<script type="module">' + script + '</script>')
    (OUT / "RoadLens.html").write_text(html)
    print(f"Packaged {len(xyz):,} measured returns and {len(lanes)} lane boundaries.")


if __name__ == "__main__":
    prepare()
