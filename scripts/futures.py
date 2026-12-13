"""Retrospective AV2 annotation baseline. Never use the interval-wide backdrop."""
from itertools import product
import numpy as np
from study_crossing import ACTOR, pose, read, transform

NS = 1_000_000_000


def predict(track, cutoff):
    times = sorted(t for t in track if cutoff-1.05*NS <= t <= cutoff)
    if len(times)<10 or times[-1]!=cutoff or max(np.diff(times))>110_000_000:
        raise ValueError("Incomplete forecast history")
    origin = track[cutoff]
    velocity = (origin-track[times[0]])/((cutoff-times[0])/NS)
    return dict(method="Constant velocity", source="Retrospective AV2 track",
                frame="city metres", track=ACTOR, cutoff=str(cutoff),
                historyStart=str(times[0]), velocity=velocity.tolist(),
                samples=[(origin+velocity*i/10).tolist() for i in range(21)],
                stepSeconds=.1)


def evaluate(track, forecast):
    cutoff = int(forecast["cutoff"])
    velocity = np.array(forecast["velocity"])
    origin = np.array(forecast["samples"][0])
    observed = []
    for t in sorted(track):
        dt = (t-cutoff)/NS
        if 0 <= dt <= 2.01:
            error = np.linalg.norm((origin+dt*velocity-track[t])[:2])
            observed.append(dict(timestamp=str(t), seconds=dt, city=track[t].tolist(), error=float(error)))
    return observed


def export(frames,start):
    poses = {r["timestamp_ns"]:pose(r) for r in read("city_SE3_egovehicle.feather")}
    records = read("annotations.feather")
    track = {r["timestamp_ns"]:transform(poses[r["timestamp_ns"]],pose(r)[:3,3])
             for r in records if r["track_uuid"]==ACTOR}
    cutoff = int(frames[start]["sweep"])
    forecast = predict({t:p for t,p in track.items() if t<=cutoff},cutoff)
    observed = evaluate(track,forecast)
    if abs(observed[-1]["seconds"]-2)>.01:
        raise ValueError("No matched endpoint")
    for frame in frames:
        t = int(frame["sweep"])
        view = np.linalg.inv(np.array(frame["framePose"]) @ frame["cameraToEgo"])
        history = sorted(s for s in track if t-NS<=s<=t)
        frame["approach"] = transform(view,np.array([track[s] for s in history])).tolist()
        if t==cutoff and frame is frames[start]:
            actor = next(r for r in records if r["track_uuid"]==ACTOR and r["timestamp_ns"]==t)
            half = np.array([actor[k+"_m"] for k in ("length","width","height")])/2
            local = np.array(list(product((-1,1),repeat=3)))*half
            forecast["box"] = transform(view @ poses[t] @ pose(actor),local).tolist()
            forecast["view"] = transform(view,np.array(forecast["samples"])).tolist()
            for row in observed:
                row["view"] = transform(view,np.array(row["city"])).tolist()
    return dict(forecast=forecast,observed=observed)
