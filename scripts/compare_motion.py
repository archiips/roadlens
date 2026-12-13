"""Screen a constant-acceleration alternative on complete AV2 vehicle tracks.

One log and one cutoff. This is a local comparison, not a benchmark.
"""
from collections import defaultdict
import numpy as np
from futures import NS, TURN, evaluate, predict
from study_crossing import PAIRS, pose, read, transform


def accelerated(history, cutoff, offsets):
    # Fit a quadratic through the measured cutoff center using past positions.
    times = sorted(t for t in history if cutoff-1.05*NS <= t < cutoff)
    dt = (np.array(times)-cutoff)/NS
    start = history[cutoff][:2]
    target = np.array([history[t][:2]-start for t in times])
    coefficients = np.linalg.lstsq(np.column_stack((dt,dt**2)),target,rcond=None)[0]
    return start+np.column_stack((offsets,offsets**2)) @ coefficients


if __name__ == "__main__":
    cutoff = PAIRS[1][1]
    fixture = {i*100_000_000:np.array([i*.1,(i*.1)**2,0]) for i in range(-10,1)}
    np.testing.assert_allclose(accelerated(fixture,0,np.array([2.])),[[2,4]])
    poses = {r["timestamp_ns"]:pose(r) for r in read("city_SE3_egovehicle.feather")}
    tracks = defaultdict(dict)
    for r in read("annotations.feather"):
        t = r["timestamp_ns"]
        if r["category"]=="REGULAR_VEHICLE" and -1.05 <= (t-cutoff)/NS <= 4.01:
            tracks[r["track_uuid"]][t] = transform(poses[t],pose(r)[:3,3])
    errors = []
    for actor,track in tracks.items():
        if len(track)!=51 or cutoff not in track or max(np.diff(sorted(track)))>110_000_000:
            continue
        past = {t:p for t,p in track.items() if t<=cutoff}
        baseline = predict(past,cutoff,actor,4)
        if np.linalg.norm(baseline["velocity"][:2])<1:
            continue
        observations = evaluate(track,baseline)[1:]
        assert len(observations)==40
        offsets = np.array([r["seconds"] for r in observations])
        alternative = accelerated(past,cutoff,offsets)
        np.testing.assert_array_equal(alternative,accelerated(track,cutoff,offsets))
        actual = np.array([r["city"][:2] for r in observations])
        a = np.linalg.norm(alternative-actual,axis=1)
        v = np.array([r["error"] for r in observations])
        errors.append([v.mean(),a.mean(),v[-1],a[-1]])
        if actor==TURN:
            print("Junction CV / CA endpoint",v[-1],a[-1])
    print(len(errors),"tracks. Mean ADE (CV, CA), mean FDE (CV, CA)",np.mean(errors,axis=0))
