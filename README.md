# RoadLens

RoadLens is the repository for **Invisible Roads**, an interactive exhibition about what an autonomous vehicle can see at a crossing. Step outside the recorded viewpoint, then move an obstruction in a labeled simulation to see how the sightline changes.

Start with the [product direction](docs/PRODUCT.md) and [delivery plan](docs/PLAN.md). The private reference gallery and downloaded recordings are kept locally.

Phase 1 selected a [work-zone crossing for the camera study](docs/scene-studies/01-work-zone.md). The [resource register](docs/RESOURCES.md) tracks CARLA and the other candidates by the decisions they support.

## Play the camera study

Use the middle calibrated pair and metadata from the [work-zone study](docs/scene-studies/01-work-zone.md). With NumPy, SciPy, PyArrow and Pillow installed, run `python3 scripts/prepare_camera_study.py`. Open `camera-study/scene/RoadLens.html` in Chrome. This offline file contains the recording and is excluded from Git. Use the three camera stops or drag the camera slider. The controls also support keyboard navigation and reduced motion.

The WebGL 2 study holds one instant fixed. It displays the photograph only from its recorded pose, samples colors from that image for nearby projected returns and uses intensity shading elsewhere. The crossing comes from map geometry and the truck outline from a dataset cuboid. The floating crossing label marks a map location even when the truck blocks the view. A single sweep supports sparse inspection outside the camera. A photographic splat would need additional overlapping capture and dynamic masking.
