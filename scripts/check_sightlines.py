"""Cross-check every packaged sample against the independent ego-frame slab test."""
import json
import subprocess
from itertools import product
import numpy as np
from prepare_camera_study import OUT
from study_crossing import CAM, CROSSING, ROOT, TRUCK, blocked, pose, read, transform

source = """
import fs from 'node:fs';
import {experiment} from './camera-study/experiment.mjs';
const clip=JSON.parse(fs.readFileSync(process.argv[1],'utf8').split('window.recording=')[1].split(';\\n')[0]);
console.log(JSON.stringify(clip.frames.map(f=>[f.frame,f.sweep,Array.from({length:9},(_,i)=>experiment(f,i/4).samples.map(s=>s.state))])));
"""
frames = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", source, OUT/"RoadLens.html"]))
poses = {r["timestamp_ns"]: pose(r) for r in read("city_SE3_egovehicle.feather")}
trucks = {r["timestamp_ns"]: r for r in read("annotations.feather") if r["track_uuid"] == TRUCK}
camera = pose(next(r for r in read("calibration/egovehicle_SE3_sensor.feather") if r["sensor_name"] == CAM))
archive = json.loads(next(ROOT.glob("map/log_map_archive_*.json")).read_text())
crossing = next(r for r in archive["pedestrian_crossings"].values() if r["id"] == CROSSING)
a,b,c,d = np.array([[p[k] for k in "xyz"] for p in crossing["edge1"] + crossing["edge2"][::-1]])
grid = np.array([(1-u)*((1-v)*a+v*b)+u*((1-v)*d+v*c)
                 for u,v in product(np.linspace(.02,.98,17), np.linspace(.02,.98,33))])
assert len(frames)==25
for frame,sweep,positions in frames:
    inverse = np.linalg.inv(poses[int(sweep)])
    origin = (inverse @ poses[int(frame)] @ camera)[:3,3]
    targets = transform(inverse,grid)
    truck = trucks[int(sweep)]
    size = np.array([truck[k+"_m"] for k in ("length","width","height")])
    # Shift in sweep ego coordinates using the source pose, independent of
    # the browser's corner reconstruction and camera-frame projection.
    baseline = pose(truck)
    side = baseline[:3,1]
    away = side*np.sign(side @ (baseline[:3,3]-origin))
    assert len(positions)==9
    for index, states in enumerate(positions):
        shifted = baseline.copy()
        shifted[:3,3] += away*(index/4)
        inner = blocked(origin, targets, shifted, size-.002)
        outer = blocked(origin, targets, shifted, size+.002)
        np.testing.assert_array_equal(states, np.where(inner,"blocked",np.where(outer,"unknown","miss")),
                                      err_msg=f"{frame} at {index/4} m")
print(len(frames)*len(grid), "baseline and", 8*len(frames)*len(grid), "shifted rays agree with ego-frame test")
