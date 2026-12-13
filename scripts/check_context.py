"""Check repeat-support filtering, actor exclusion and all context transforms."""
import json
import numpy as np
from exterior_context import persistent, unannotated
from prepare_camera_study import OUT

box = dict(qw=1,qx=0,qy=0,qz=0,tx_m=1,ty_m=0,tz_m=0,length_m=2,width_m=2,height_m=2)
np.testing.assert_array_equal(unannotated(np.array([[1,0,0],[2.2,0,0],[3,0,0]]),[box]),
                              [False,False,True])
points = np.array([[1.,0,0]]*3 + [[2.,0,0]]*3 + [[3.,0,0]]*3)
assert persistent(points,np.array([1,1,1,1,2,2,1,2,3])).tolist()==[6]
html = (OUT/"RoadLens.html").read_text()
clip,_ = json.JSONDecoder().raw_decode(html.split("window.recording=",1)[1])
frames=clip["frames"]
assert sorted({f["sweep"] for f in frames})==clip["context"]["sweeps"]
def camera(f):
    return np.array(f["framePose"]) @ f["cameraToEgo"]
reference=camera(frames[clip["start"]])
for frame in frames:
    matrix=np.array(frame["contextToView"]).reshape(4,4).T
    np.testing.assert_allclose(camera(frame) @ matrix,reference,atol=1e-8,rtol=0)
    assert all(len(frame["lanes"][i])>=2 for pair in frame["roadPairs"] for i in pair)
print("Context checks passed",clip["context"]["count"])
