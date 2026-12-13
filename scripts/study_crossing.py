"""Render the Phase 1 AV2 study from the local files listed in the scene decision."""
from itertools import product
from pathlib import Path
import json

import numpy as np
import pyarrow.feather as feather
from PIL import Image, ImageDraw, ImageFont
from scipy.spatial.transform import Rotation

ROOT = Path(__file__).resolve().parents[1] / "data/audition"
PAIRS = [
    (315968873649927219, 315968873659736000),
    (315968874449927216, 315968874459970000),
    (315968874849927216, 315968874860091000),
]
CAM = "ring_front_center"
CROSSING = 11156812
TRUCK = "cf1c4301-46ca-4f21-98ca-b9c9c5213dae"
ACTOR = "4b427e12-32d9-402a-bcbb-171dc59d22d4"
GOLD, CYAN, WHITE = "#ffba60", "#72d7dc", "#e9ecea"


def read(path):
    return feather.read_table(ROOT / path).to_pylist()


def pose(row):
    matrix = np.eye(4)
    matrix[:3, :3] = Rotation.from_quat([row[k] for k in ("qx", "qy", "qz", "qw")]).as_matrix()
    matrix[:3, 3] = [row[k] for k in ("tx_m", "ty_m", "tz_m")]
    return matrix


def transform(matrix, points):
    return points @ matrix[:3, :3].T + matrix[:3, 3]


def blocked(origin, targets, box_pose, size):
    """Clip finite target segments against a local axis-aligned cuboid."""
    inverse = np.linalg.inv(box_pose)
    start = transform(inverse, origin)
    direction = transform(inverse, targets) - start
    parallel = np.abs(direction) < 1e-10
    safe = np.where(parallel, 1, direction)
    a, b = (-size / 2 - start) / safe, (size / 2 - start) / safe
    near = np.where(parallel, -np.inf, np.minimum(a, b)).max(axis=1)
    far = np.where(parallel, np.inf, np.maximum(a, b)).min(axis=1)
    outside = (parallel & (np.abs(start) > size / 2)).any(axis=1)
    return ~outside & (np.maximum(near, 0) < np.minimum(far, 1))


def font(size):
    for face in ("Arial.ttf", "DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(face, size)
        except OSError:
            pass
    return ImageFont.load_default()


def panel(title, caption):
    im = Image.new("RGB", (650, 495), "#172227")
    d = ImageDraw.Draw(im)
    d.text((20, 12), title, font=font(23), fill=WHITE)
    d.multiline_text((20, 435), caption, font=font(16), fill=WHITE, spacing=5)
    return im


def map_view(title, caption, outline, samples, origin, box, size, mask, paths=(), sensor=None):
    im = panel(title, caption)
    d = ImageDraw.Draw(im)

    def pixel(point):
        return (int(42 + point[0] * 7.8), int(300 - point[1] * 7.8))

    half = size[:2] / 2
    ground = np.array([[x * half[0], y * half[1], 0] for x, y in
                       ((-1, -1), (1, -1), (1, 1), (-1, 1))])
    corners = transform(box, ground)
    for corner in corners:
        d.line([pixel(origin), pixel(corner)], fill="#506168", width=1)
    d.polygon([pixel(p) for p in corners], fill="#94774e", outline=GOLD)
    d.polygon([pixel(p) for p in outline], outline=WHITE)
    for pt, hit in zip(samples, mask):
        x, y = pixel(pt)
        d.ellipse((x-1, y-1, x+1, y+1), fill=GOLD if hit else CYAN)
    x, y = pixel(origin)
    d.ellipse((x-5, y-5, x+5, y+5), fill=WHITE)
    d.text((x, y+10), "View origin", font=font(15), fill=WHITE)
    d.text((pixel(corners[0])[0]-40, pixel(corners[0])[1]-37), "Truck proxy", font=font(15), fill=GOLD)
    if sensor is not None:
        sx, sy = pixel(sensor)
        d.rectangle((sx-4,sy-4,sx+4,sy+4), outline=WHITE, width=2)
        d.text((sx+10,sy-22), "Recorded sensor", font=font(14), fill=WHITE)
    d.text((505, 178), "Crossing", font=font(15), fill=WHITE)
    for path, color in paths:
        d.line([pixel(pt) for pt in path], fill=color, width=4)
        x, y = pixel(path[-1])
        d.ellipse((x-4, y-4, x+4, y+4), fill=color)
    return im


def study():
    poses = {r["timestamp_ns"]: pose(r) for r in read("city_SE3_egovehicle.feather")}
    records = read("annotations.feather")
    camera = pose(next(r for r in read("calibration/egovehicle_SE3_sensor.feather") if r["sensor_name"] == CAM))
    k = next(r for r in read("calibration/intrinsics.feather") if r["sensor_name"] == CAM)
    archive = json.loads(next(ROOT.glob("map/log_map_archive_*.json")).read_text())
    crossing = next(r for r in archive["pedestrian_crossings"].values() if r["id"] == CROSSING)
    polygon = np.array([[p[c] for c in "xyz"] for p in crossing["edge1"] + crossing["edge2"][::-1]])
    a, b, c, e = polygon
    grid = np.array([(1-u)*((1-v)*a+v*b)+u*((1-v)*e+v*c)
                     for u, v in product(np.linspace(.02,.98,17), np.linspace(.02,.98,33))])
    contact = Image.new("RGB", (3*420, 610), "#172227")
    shots = []
    for index, (image_time, sweep) in enumerate(PAIRS):
        camera_in_ego = np.linalg.inv(poses[sweep]) @ poses[image_time] @ camera
        origin = camera_in_ego[:3, 3]
        points = transform(np.linalg.inv(poses[sweep]), grid)
        row = next(r for r in records if r["timestamp_ns"] == sweep and r["track_uuid"] == TRUCK)
        box = pose(row)
        size = np.array([row[k+"_m"] for k in ("length", "width", "height")])
        hit = blocked(origin, points, box, size)

        def project(points_ego):
            cam = transform(np.linalg.inv(camera_in_ego), points_ego)
            xy = cam[:, :2] / cam[:, 2, None]
            uv = xy * [k["fx_px"], k["fy_px"]] + [k["cx_px"], k["cy_px"]]
            valid = (cam[:,2] > 0) & (uv >= 0).all(axis=1) & (uv < [1550,2048]).all(axis=1)
            return uv, valid

        photo = Image.open(ROOT / f"{image_time}.jpg").convert("RGB")
        assert photo.size == (k["width_px"], k["height_px"])
        d = ImageDraw.Draw(photo)
        table = feather.read_table(ROOT / f"{sweep}.feather", columns=["x","y","z"])
        lidar = np.column_stack([table[c].to_numpy() for c in table.column_names])
        uv, valid = project(lidar)
        for x, y in uv[valid][::3]:
            d.ellipse((x-1,y-1,x+1,y+1), fill=CYAN)
        box_corners = transform(box, np.array(list(product((-1,1), repeat=3))) * size / 2)
        pixels, visible = project(box_corners)
        for i in range(8):
            for j in (i^1, i^2, i^4):
                if i<j and visible[i] and visible[j]:
                    d.line([tuple(pixels[i]),tuple(pixels[j])],fill=GOLD,width=4)
        # Draw the surveyed landmark even where the annotated proxy obscures it.
        border, in_frame = project(transform(np.linalg.inv(poses[sweep]), polygon))
        if in_frame.all():
            d.line([tuple(p) for p in border[[0,1,2,3,0]]], fill="#e2a2d4", width=4)
        photo.thumbnail((420,555))
        contact.paste(photo,(420*index,0))
        ImageDraw.Draw(contact).text((420*index+8,560),f"{image_time} ns\n{int(hit.sum())}/561 rays intersect truck",
                                     fill=WHITE,font=font(16))
        print(sweep, "delta ms", (sweep-image_time)/1e6, "projected returns",valid.sum(),"blocked",hit.sum())
        assert project(points)[1].all()
        if index != 1:
            continue
        outline = transform(np.linalg.inv(poses[sweep]),polygon)
        def chart(title, caption, eye=origin, proxy=box, paths=()):
            mask = blocked(eye, points, proxy, size)
            return map_view(title,caption,outline,points,eye,proxy,size,mask,paths,origin if eye is not origin else None)

        shots.append(chart("1   Approach the crossing","Overhead study from map and annotations. Forward is right.\nAmber samples intersect the truck. Cyan samples clear this truck."))
        im = panel("2   Reveal the recorded street","Cyan: LiDAR. Amber: truck annotation. Pink: mapped crossing.\nDetail crop from the portrait source. The crossing lies beyond the truck.")
        source = photo
        im.paste(source.crop((0,195,410,405)).resize((610,312)), (20,75))
        shots.append(im)
        side = origin + [0,-3,0]
        side_count = blocked(side, points, box,size).sum()
        shots.append(chart("3   Step outside",f"Inspection view 3 m right. {side_count}/561 rays still intersect the truck.\nThe vehicle sensor stays at its original pose.",eye=side))
        # Keep the outcome separate until after extrapolation from past samples.
        track = sorted((r for r in records if r["track_uuid"] == ACTOR), key=lambda r:r["timestamp_ns"])
        def position(r):
            return transform(np.linalg.inv(poses[sweep]) @ poses[r["timestamp_ns"]],pose(r)[:3,3])
        history = [r for r in track if sweep-1_050_000_000 <= r["timestamp_ns"] <= sweep]
        future = [r for r in track if sweep <= r["timestamp_ns"] <= sweep+1_050_000_000]
        assert history[-1]["timestamp_ns"] == sweep and len(history)>=10 and len(future)>=10
        for segment in (history,future):
            assert np.max(np.diff([r["timestamp_ns"] for r in segment])) < 110_000_000
        dt = (sweep-history[0]["timestamp_ns"])/1e9
        start = position(history[-1])
        velocity = (start-position(history[0]))/dt
        time = np.array([(r["timestamp_ns"]-sweep)/1e9 for r in future])
        forecast = start + time[:,None]*velocity
        actual = np.array([position(r) for r in future])
        error = np.linalg.norm((forecast[-1]-actual[-1])[:2])
        print("history/future samples",len(history),len(future),"horizon",time[-1],"speed",np.linalg.norm(velocity[:2]),"endpoint error",error)
        shots.append(chart("4   Reveal the outcome",f"White: annotated continuation. Pink: constant-velocity forecast.\nAt +{time[-1]:.2f} s the endpoints differ by {error:.2f} m in the ground plane.",paths=((forecast,"#ee95bc"),(actual,WHITE))))
        # Synthetic placements are bays on an authored closed pad, with other actors omitted.
        shifted = box.copy()
        shifted[1,3] += 3
        after = blocked(origin, points, shifted,size).sum()
        shots.append(chart("A   Synthetic / baseline","Closed-set vehicle placement A. Camera and crossing are fixed.\nSame dimensions and pose as the truck proxy."))
        shots.append(chart("B   Synthetic / move the vehicle",f"Placement B is 3 m to the left of A. {after}/561 rays intersect it.\nSingle-obstacle geometry experiment. No traffic response simulated.",proxy=shifted))
    contact.save(ROOT/"calibrated-contact.jpg",quality=94)
    board = Image.new("RGB",(1300,1485))
    for i,shot in enumerate(shots):
        board.paste(shot,(650*(i%2),495*(i//2)))
    board.save(ROOT/"crossing-storyboard.jpg",quality=94)


if __name__ == "__main__":
    study()
