"""Fetch just the selected camera interval and nearest sweeps from the AV2 train log."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1] / "data/audition"
BASE = "s3://argoverse/datasets/av2/sensor/train/01bb304d-7bd8-35f8-bbef-7086b688e35e/sensors/"


def inventory(prefix):
    result = subprocess.check_output(["aws", "s3", "ls", BASE + prefix, "--no-sign-request"], text=True)
    return {int(Path(row.split()[-1]).stem): int(row.split()[-2]) for row in result.splitlines()}


def fetch(item):
    key, size = item
    destination = ROOT / Path(key).name
    if destination.exists() and destination.stat().st_size == size:
        return
    temp = destination.with_suffix(".part")
    subprocess.run(["aws", "s3", "cp", BASE + key, str(temp), "--no-sign-request", "--only-show-errors"], check=True)
    if temp.stat().st_size != size:
        raise ValueError(key)
    temp.replace(destination)


if __name__ == "__main__":
    ROOT.mkdir(exist_ok=True, parents=True)
    images = inventory("cameras/ring_front_center/")
    lidar = inventory("lidar/")
    files = {}
    for t, size in images.items():
        if 315968873649927219 <= t <= 315968874849927216:
            files[f"cameras/ring_front_center/{t}.jpg"] = size
            sweep = min(lidar, key=lambda s: abs(t-s))
            files[f"lidar/{sweep}.feather"] = lidar[sweep]
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(fetch, files.items()))
    print(len(files), "files ready")
