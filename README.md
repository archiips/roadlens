# RoadLens

RoadLens is the repository for **Invisible Roads**, an interactive exhibition about what an autonomous vehicle can see at a crossing. Step outside the recorded viewpoint, then move an obstruction in a labeled simulation to see how the sightline changes.

Start with the [product direction](docs/PRODUCT.md) and [delivery plan](docs/PLAN.md). The private reference gallery and downloaded recordings are kept locally.

Phase 1 selected a [work-zone crossing for the camera study](docs/scene-studies/01-work-zone.md). The [resource register](docs/RESOURCES.md) tracks CARLA and the other candidates by the decisions they support.

## Play the camera study

Open the generated `camera-study/scene/RoadLens.html` in Chrome. Enter the vehicle and turn on **NanoDet predictions**. Select a blue box to pause and inspect the model’s class and score. Try the cones near the white truck. Compare with the amber AV2 truck annotation and the mapped crossing. Reveal LiDAR, then step outside. The image and model boxes belong to the recorded camera only.

The upper timeline scrubs 1.2 seconds of AV2 recording. Play defaults to real time. Half and quarter speed hold each original frame longer for inspection. The lower slider moves the visitor through the street while holding time still. Playback can restart at any viewpoint. Keyboard navigation and reduced motion are supported.

## Rebuild locally

Start with the [work-zone metadata](docs/scene-studies/01-work-zone.md) under `data/audition`. The export requires AWS CLI, NumPy, SciPy, PyArrow, Pillow and a configured checkout of the separate edge perception engine with its CMake cache, FFmpeg, ONNX Runtime and OpenCV Zoo NanoDet 2022nov weights. This repository alone does not contain the engine or recordings.

```sh
engine="../Deadline aware edge perception engine"
python3 scripts/fetch_interval.py
sh scripts/build_detector.sh "$engine"
python3 scripts/prepare_camera_study.py "$engine/.local/assets/nanodet.onnx"
node --check camera-study/viewer.js
python3 scripts/check_replay.py
```

The last check requires Python Playwright and installed Chrome. The package and screenshots stay local. Rebuild the single HTML file after editing viewer sources. See [Perception](docs/phases/03-perception.md) for limits on interpreting the replay.

## Inspect the blind spot

Select **Step outside** and **Trace one ray**. Orbit while the recording is paused to see how the truck cuts the line from the original front camera to the crossing. The amber samples show a geometric estimate based on the annotated truck box. Other samples remain unverified. See [Blindspot](docs/phases/04-blindspot.md) for assumptions and checks.
