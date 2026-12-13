"""Check the actual offline export against AV2, including centimetre packing."""
import base64
import json
from importlib.metadata import version

import numpy as np
import pyarrow.feather as feather
from av2.geometry.camera.pinhole_camera import PinholeCamera
from av2.utils.io import read_city_SE3_ego
from study_crossing import CAM, ROOT, CROSSING
from prepare_camera_study import OUT

html = (OUT / "RoadLens.html").read_text()
package, _ = json.JSONDecoder().raw_decode(html.split("window.recording=", 1)[1])
camera = PinholeCamera.from_feather(ROOT, CAM)
poses = read_city_SE3_ego(ROOT)
street = json.loads(next(ROOT.glob("map/log_map_archive_*.json")).read_text())
cross = next(c for c in street["pedestrian_crossings"].values() if c["id"] == CROSSING)
city = np.array([[v[a] for a in "xyz"] for v in cross["edge1"] + cross["edge2"][::-1]])
errors, landmarks, offsets = [], [], []
for f in package["frames"]:
    t, s = int(f["frame"]), int(f["sweep"])
    offsets.append(abs(t-s)/1e6)
    k = f["intrinsics"]

    def project(xyz):
        return xyz[:, :2] / xyz[:, 2:] * [k["fx_px"], k["fy_px"]] + [k["cx_px"], k["cy_px"]]

    uv, _, _ = camera.project_ego_to_img(poses[t].inverse().transform_point_cloud(city))
    landmarks.extend(np.linalg.norm(project(np.array(f["crossing"])) - uv, axis=1))
    table = feather.read_table(ROOT / f"{s}.feather")
    points = np.column_stack([table[c].to_numpy() for c in "xyz"]).astype(float)
    uv, xyz, mask = camera.project_ego_to_img_motion_compensated(points, poses[t], poses[s])
    xyz = xyz[:, :3]  # SDK 0.3.6 returns homogeneous coordinates.
    keep = (np.linalg.norm(xyz, axis=1) < 135) & (xyz[:, 2] > -65)
    decoded = np.frombuffer(base64.b64decode(f["points"]), "<i2").reshape(-1, 5)[:, :3] / 100
    np.testing.assert_allclose(decoded, xyz[keep], atol=.00501, rtol=0)
    visible = mask[keep] & (xyz[keep, 2] >= 5)
    errors.extend(np.linalg.norm(project(decoded[visible])-uv[keep][visible], axis=1))
assert len(offsets) == 25 and max(offsets) <= 51
assert max(landmarks) < .02 and np.percentile(errors, 95) < 1
print("AV2", version("av2"), "max offset ms", max(offsets), "crossing max px", max(landmarks),
      "visible samples", len(errors), "packed p95 px", np.percentile(errors, 95))
