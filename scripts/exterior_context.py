"""Offline scenic context only. Never feed this interval-wide layer to a model."""
import base64
import numpy as np
import pyarrow.feather as feather
from scipy.spatial import cKDTree
from study_crossing import ROOT, pose, read, transform


def unannotated(points, boxes):
    tree = cKDTree(points)
    keep = np.ones(len(points), dtype=bool)
    for row in boxes:
        box = pose(row)
        half = np.array([row[k+"_m"] for k in ("length","width","height")])/2 + .25
        ids = np.asarray(tree.query_ball_point(box[:3,3],np.linalg.norm(half)), dtype=int)
        local = transform(np.linalg.inv(box), points[ids])
        keep[ids[(np.abs(local) <= half).all(axis=1)]] = False
    return keep


def persistent(points, sources):
    # Require support from three distinct sweeps in a 40 cm cell. Keep original
    # positions (one per 10 cm cell), never averaged or interpolated samples.
    def keys(size):
        x,y,z = np.floor(points/size).astype(np.int64).T
        return (x*8192+y)*8192+z
    cells = keys(.4)
    distinct = np.unique(cells*256 + sources) // 256
    ids, counts = np.unique(distinct,return_counts=True)
    supported = np.flatnonzero(np.isin(cells,ids[counts>=3]))
    return supported[np.unique(keys(.1)[supported],return_index=True)[1]]


def assemble(frames, start):
    sweeps = sorted({int(f["sweep"]) for f in frames})
    if len(sweeps)!=13:
        raise ValueError("Expected 13 sweeps")
    poses = {r["timestamp_ns"]:pose(r) for r in read("city_SE3_egovehicle.feather")}
    annotations = read("annotations.feather")
    cameras = [np.array(f["framePose"]) @ f["cameraToEgo"] for f in frames]
    reference = cameras[start]
    for f,camera in zip(frames,cameras):
        f["contextToView"] = (np.linalg.inv(camera) @ reference).T.flatten().tolist()
    clouds, intensities, sources = [], [], []
    for i,t in enumerate(sweeps):
        table = feather.read_table(ROOT/f"{t}.feather")
        xyz = np.column_stack([table[c].to_numpy() for c in "xyz"])
        keep = unannotated(xyz,[a for a in annotations if a["timestamp_ns"]==t])
        view = transform(np.linalg.inv(reference) @ poses[t],xyz)
        keep &= np.linalg.norm(view-[0,0,30],axis=1)<100
        clouds.append(view[keep])
        intensities.append(table["intensity"].to_numpy()[keep])
        sources.append(np.full(keep.sum(),i,dtype=np.int64))
    xyz = np.concatenate(clouds)
    selected = persistent(xyz,np.concatenate(sources))
    packed = np.zeros(len(selected),dtype=[("xyz","<i2",3),("rgb","u1",3),("pad","u1")])
    packed["xyz"] = np.rint(xyz[selected]*100)
    packed["rgb"] = np.concatenate(intensities)[selected,None]
    return dict(sweeps=list(map(str,sweeps)),count=len(selected),
                points=base64.b64encode(packed.tobytes()).decode())
