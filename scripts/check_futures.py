"""Regression checks for past-only forecasting and matched-time errors."""
import numpy as np
from futures import predict, evaluate, NS
from study_crossing import ACTOR, PAIRS, pose, read, transform

for v in (0,12):
    track={i*100_000_000:np.array([i*v/10,4.,0.]) for i in range(-10,21)}
    f=predict(track,0)
    assert max(r["error"] for r in evaluate(track,f))<1e-9
    del track[NS]
    assert not any(r["seconds"]==1 for r in evaluate(track,f))
cut=PAIRS[1][1]
poses={r["timestamp_ns"]:pose(r) for r in read("city_SE3_egovehicle.feather")}
track={r["timestamp_ns"]:transform(poses[r["timestamp_ns"]],pose(r)[:3,3])
       for r in read("annotations.feather") if r["track_uuid"]==ACTOR}
f=predict(track,cut)
assert f==predict({t:p for t,p in track.items() if t<=cut},cut)
assert f==predict({t:p+999 if t>cut else p for t,p in track.items()},cut)
rows=evaluate(track,f)
assert len(rows)==21 and max(np.diff([r["seconds"] for r in rows]))<.11
print("speed",np.linalg.norm(f["velocity"][:2]),"duration",rows[-1]["seconds"],
      "ADE",np.mean([r["error"] for r in rows[1:]]),"FDE",rows[-1]["error"])

from futures import TURN
turn={r["timestamp_ns"]:transform(poses[r["timestamp_ns"]],pose(r)[:3,3])
      for r in read("annotations.feather") if r["track_uuid"]==TURN}
junction=predict(turn,cut,TURN,4)
assert junction==predict({t:p for t,p in turn.items() if t<=cut},cut,TURN,4)
assert junction==predict({t:p-500 if t>cut else p for t,p in turn.items()},cut,TURN,4)
rows=evaluate(turn,junction)
assert len(rows)==41 and max(np.diff([r["seconds"] for r in rows]))<.11
assert junction["track"]==TURN and rows[-1]["error"]>8
print("Junction",rows[-1]["seconds"],"ADE",np.mean([r["error"] for r in rows[1:]]),"FDE",rows[-1]["error"])
