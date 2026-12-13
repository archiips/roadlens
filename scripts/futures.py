"""Retrospective AV2 annotation baseline. Never use the interval-wide backdrop."""
from itertools import product
import numpy as np
from study_crossing import ACTOR, pose, read, transform

TURN = "a7ef6730-3fe6-4194-a804-7fafdea5a25f"
NS = 1_000_000_000


def predict(track, cutoff, actor=ACTOR, horizon=2):
    times = sorted(t for t in track if cutoff-1.05*NS <= t <= cutoff)
    if len(times)<10 or times[-1]!=cutoff or max(np.diff(times))>110_000_000:
        raise ValueError("Incomplete forecast history")
    origin = track[cutoff]
    velocity = (origin-track[times[0]])/((cutoff-times[0])/NS)
    return dict(method="Constant velocity", source="Retrospective AV2 track",
                frame="city metres", track=actor, horizon=horizon, cutoff=str(cutoff),
                historyStart=str(times[0]), velocity=velocity.tolist(),
                samples=[(origin+velocity*i/10).tolist() for i in range(10*horizon+1)],
                stepSeconds=.1)


def evaluate(track, forecast):
    cutoff = int(forecast["cutoff"])
    velocity = np.array(forecast["velocity"])
    origin = np.array(forecast["samples"][0])
    observed = []
    for t in sorted(track):
        dt = (t-cutoff)/NS
        if 0 <= dt <= forecast["horizon"]+.01:
            error = np.linalg.norm((origin+dt*velocity-track[t])[:2])
            observed.append(dict(timestamp=str(t), seconds=dt, city=track[t].tolist(), error=float(error)))
    return observed


def export(frames,start):
    poses = {r["timestamp_ns"]:pose(r) for r in read("city_SE3_egovehicle.feather")}
    records = read("annotations.feather")
    cutoff = int(frames[start]["sweep"])
    reference = frames[start]
    view = np.linalg.inv(np.array(reference["framePose"]) @ reference["cameraToEgo"])

    def scenario(actor_id, horizon):
        actors = {r["timestamp_ns"]:r for r in records if r["track_uuid"]==actor_id}
        track = {t:transform(poses[t],pose(r)[:3,3]) for t,r in actors.items()}
        forecast = predict({t:p for t,p in track.items() if t<=cutoff},cutoff,actor_id,horizon)
        observed = evaluate(track,forecast)
        if abs(observed[-1]["seconds"]-horizon)>.01:
            raise ValueError("No matched endpoint")
        actor = actors[cutoff]
        half = np.array([actor[k+"_m"] for k in ("length","width","height")])/2
        local = np.array(list(product((-1,1),repeat=3)))*half
        forecast["box"] = transform(view @ poses[cutoff] @ pose(actor),local).tolist()
        forecast["view"] = transform(view,np.array(forecast["samples"])).tolist()
        for row in observed:
            row["view"] = transform(view,np.array(row["city"])).tolist()
            t_obs = int(row["timestamp"])
            annotation = actors[t_obs]
            row["returns"] = annotation["num_interior_pts"]
            size = np.array([annotation[k+"_m"] for k in ("length","width","height")])
            row["box"] = transform(view @ poses[t_obs] @ pose(annotation),
                                   np.array(list(product((-1,1),repeat=3)))*size/2).tolist()
        history = [dict(seconds=(t-cutoff)/NS,point=transform(view,track[t]).tolist())
                   for t in sorted(track) if cutoff-6.01*NS<=t<=cutoff]
        if len(history)!=61 or max(np.diff([r["seconds"] for r in history]))>.11:
            raise ValueError("Incomplete overview track")
        if actor_id==ACTOR:
            for frame in frames:
                t = int(frame["sweep"])
                camera = np.linalg.inv(np.array(frame["framePose"]) @ frame["cameraToEgo"])
                frame["approach"] = transform(camera,np.array([track[s] for s in sorted(track)
                                                              if t-NS<=s<=t])).tolist()
        return dict(forecast=forecast,observed=observed,history=history)

    result = scenario(ACTOR,2)
    result["junction"] = scenario(TURN,4)
    return result
