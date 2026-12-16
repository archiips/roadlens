# RoadLens

RoadLens asks what an autonomous vehicle can see, what it cannot see, and how that uncertainty affects the next few seconds.

## Explore a crossing

Open [Port Meridian](camera-study/City.html) locally in a WebGL 2 browser. The ride to Union Terminal starts in Clear. Switch to Rain or Fog from the weather menu. Watch the blue stopping distance stretch as you approach a truck. Pause, take over or let the ride reach the crossing. Reduced motion starts paused.

**Brake or keep going?** Choose before the camera rises. Watch four seconds unfold, pause or scrub to compare the same moment. Trace the sightline past the truck, compare both approaches and reveal the other car. Select **From the car** and move or reset the truck. At +0.0 s the city runs the guided perception policy with and without the truck in the scan and reports its target speed from the same seat. Choose **Follow the other car** to rewind its approach. The white trail belongs to the car behind the truck. Blue dashes extend the same motion, while gold illustrates an alternative right turn. The separation measures how far two possible paths diverge. The entire city is synthetic.

**Destinations** opens a map with seven landmarks and 49 junctions. Choose a ride or steer with WASD or the arrows. Guided rides merge into the right-hand lane and approach from another block when necessary. If stopped head-on in the wrong lane, the guided car can check behind, reverse to make space and merge while the other car waits. A blocked rear path keeps it stopped. Guided rides stop at the kerb near the destination. Passing a destination in manual mode ends navigation without taking over the brakes. Space brakes, C changes the camera and M opens the map. Drag with the right mouse button to look around, or press Shift for shift lock, which steers the camera with the mouse until Shift or Esc. V toggles depth from the current camera and L toggles the braking projection during a drive. This projection assumes straight travel and immediate constant braking, independent of the game controls. **Blind spot** pauses the trip and stages a northbound approach near your position. Return to the drive to resume the same route.

Try **Skyline Spire → Drive me** for live examples. As you approach a junction, compare the blue braking line with the centre of the crossing. Watch for a tracked car. Amber dots extend its measured motion for two seconds. The caption lists plausible alternatives and reports endpoint error after the outcome. Junction geometry enables turn branches. A vehicle near the curb can merge into its travel lane, and observed traffic affects the braking branch. Watch the parked van at the next crossing. The car cannot see through it. Once a pedestrian comes into view, compare the amber forecast with where they pause. The guided car waits for its lane to clear. Take the wheel to control your own braking.

Signal lamps and vehicle controllers share a clock. A pedestrian phase stops both approaches, and walkers can hesitate or keep their pace. In manual mode, collisions with traffic and parked vehicles absorb speed or deflect a glancing impact. Pedestrian contact stops the car. Guided driving uses the same contact checks as manual driving, plus yielding and following rules. Each move checks intermediate positions and rotations for contact. Walkers vary in pace, stride and group size. Some pause near storefronts while others jog or walk dogs. Streetlamp beams and steam respond to weather and stay out of the depth view. These are simplified models using simulated positions and approximate sightlines.

**Follow a car** opens a separate example. It shows two seconds of movement before asking you to choose straight or left. The dashed forecast extends the initial velocity for four seconds. Reveal the scripted drive to see the difference in metres, scrub back to the decision or open the separate Washington, DC recording to try a real example. The city's forecast uses only the starting observations and the turn is authored independently.

**360°** (B) opens a heading-up overhead view. C cycles through Chase, Driver and Surround. In Driver, choose Front, Left, Rear or Right. These are rendered perspectives from a single viewpoint in the synthetic city. The recorded study retains its original camera.

**Sensors** (P) projects the scan onto the street. The inner ring marks 5 metres, with longer range arcs every 15 metres. Depth view hides the projection. Turning off Sensors leaves planning and the inset active.

**Car’s view** shows how a simulated sensor sees the road. It samples 360 bearings at one-degree intervals up to 60 metres in all directions. The blue area ends at vehicle footprints and simplified city blocks. The tracker estimates speed, heading and acceleration from visible synthetic centroids. When a return disappears, it extrapolates for up to 1.4 seconds with a growing heuristic uncertainty radius. It can reacquire the actor by class and position. Nearby actors can be confused during an overlap. The guided driver uses observed vehicles and pedestrians for following and clearance. Continuation and braking forecasts can also lower its speed when a predicted path intersects its travel corridor. Branches carry no calibrated probabilities. It slows near a visible van even if the hidden pavement is empty. The same observations check reversing space. Full simulated positions remain available for physical contact, scoring and background traffic. The shaded rings mark 15 m intervals, with colour indicating range rather than detection confidence. The recorded study uses a C++ detector on images. The city runs in JavaScript and WebGL 2.

**Time** starts at dawn. One day takes 24 minutes of active simulation. Choose Real pace for one simulated second per driving second or Cycle for a three-minute day. Pick a fixed time on the clock or resume the cycle from that hour.

**Weather** switches between clear streets, rain and fog without resetting the route or timeline. The effects change lighting, wet-road reflections and viewing distance. The geometric scan, motion forecasts and depth layer are independent of the weather setting. Reduced motion holds the raindrops still.

The city uses rendered surface distance, a horizontal segment test against a rectangular truck footprint and two explicit motion hypotheses. The dashed line shows travel at 10 m/s. Braking at 3 m/s² stops the car after 16.67 m. The other car follows an authored path, hidden until reveal. These are illustrations of the questions tested in the separate recorded study. The city’s live planner uses the geometric scan. The offline camera evaluation below runs a pixel-based detector independently. The private recording links require a local camera study build.

Run `node scripts/check_city_tracking.cjs` for temporal tracking and forecasts, `node scripts/check_city_perception.cjs` for sightlines and `python3 scripts/check_city.py` with Playwright and Chrome, or supply `--executable-path /path/to/chromium` for headless software rendering.

Start with the [product direction](docs/PRODUCT.md) and [delivery plan](docs/PLAN.md). The private reference gallery and downloaded recordings are kept locally.

Phase 1 selected a [work-zone crossing for the camera study](docs/scene-studies/01-work-zone.md). The [resource register](docs/RESOURCES.md) tracks CARLA and the other candidates by the decisions they support.

## Live NanoDet driver camera

Run the local camera server from the project directory.

```sh
engine="../Deadline aware edge perception engine"
sh scripts/build_detector.sh "$engine"
python3 scripts/serve_city_camera.py --model "$engine/.local/assets/nanodet.onnx"
```

Open [Port Meridian on localhost](http://127.0.0.1:8766/City.html), take over or choose a guided drive, switch to **Driver**, then turn on **NanoDet**. The preview shows boxes and model scores on the exact frame used for inference. It takes up to about two samples per second. The realistic driver scene supplies the pixels when available, and `?classic` uses the classic scene. Analytic overlays are drawn on a separate canvas in the realistic view.

The comparison uses the same camera matrix and instant to project approximate simulation bounds. The legend and counts apply to the current sample. Green marks a one-to-one match with at least 0.50 box IoU in the person or road-vehicle group. Dashed amber marks a missed reference. Red marks an extra detection within those groups, including duplicate boxes. Gray marks out-of-scope classes and detections that overlap excluded references. Geometric sightlines, size and clipping checks, and overlap with nearer actors exclude uncertain references. Partial occlusion, scenery and differences between box bounds and model silhouettes can affect the counts. This is an educational comparison, separate from the offline camera evaluation.

Select **Review recent detections** while NanoDet is active. The review pauses the drive and opens at the latest miss or extra, or the latest sample if there was no error. The most recent mistake clip stays available after the rolling buffer moves on. Drag **Sample** or use its arrow keys to inspect up to eight seconds of simulation time and up to 20 completed samples. **Play samples** advances through the captured times. The **Original** view uses the exact pixels and scores captured on the drive. **Clear**, **Rain** and **Fog** rerender each selected moment in a separate classic renderer using the same sampled pose, actors, clock and camera across conditions. Alternate-weather playback runs a fresh local detection per uncached sample and can take longer than the original drive.

### Compare brake requests

In the forward Driver view, the same NanoDet panel compares a camera-only tracker with the simulated 360° tracker. Each camera box is projected onto the approximate level road using the bottom of the box and the captured calibration. Camera track IDs are marked `C1`, `C2`, and so on, with estimated speed after three hits. The camera and sim tracks have separate identities. Both use the same perception rules for following, occlusion caution, forecasts and forward clearance at the sampled ego speed. The readout shows the requested speed and reason when a path calls for braking. Traffic lights, route following and physical contact still belong to the existing driving controller.

**Review brake difference** pins the latest sampled disagreement in its own replay. Original replay samples preserve both requests. Weather variants show fresh detection scores for the alternate images, since estimating motion requires a sequence. Distances from single-camera boxes are approximate, and the camera samples cover the front view only. A camera **No brake request** can reflect missing detections or unavailable range.

The inference server binds to loopback and passes the sampled pixels to the existing C++ model in memory. The preview pauses outside Driver view and while depth, lessons or dialogs are open. Guided driving continues to use the geometric sensor and tracking policy. This is a local development feature.

## Offline city camera evaluation

Point the detector build at the existing local edge-perception engine and use its NanoDet model.

```sh
engine="../Deadline aware edge perception engine"
sh scripts/build_detector.sh "$engine"
python3 scripts/evaluate_city_camera.py --model "$engine/.local/assets/nanodet.onnx"
```

Requires Playwright, Chrome and the configured engine dependencies. The script renders HUD-free classic driver-camera frames. It holds pose, actors and clock fixed for the clear, rain and fog variants. It projects independently specified actor cuboids through the camera matrix, then matches NanoDet detections by class and at least 0.50 IoU. It writes the images, reference boxes, raw detections and matches to the ignored `data/validation/city-camera/` directory.

The nine-frame fixture produced 4 matches, 2 misses and 0 false positives in clear weather, 3 matches, 3 misses and 1 false positive in rain, and 5 matches, 1 miss and 0 false positives in fog. The fixture has six actor instances per weather condition, approximate reference boxes and a fixed camera. These counts describe only those frames. The realistic renderer, nighttime performance and generalization to street photographs remain unevaluated by this benchmark.

## Realistic renderer

`camera-study/city-beauty.js` draws Port Meridian with three.js underneath the classic WebGL2 engine, which keeps the layout, motion, cameras and every analytic overlay. Add `?classic` to the address for the original look. Depth view always uses the classic renderer. Source is in `city3/src`. Rebuild with `cd city3 && npm install && npm run build`. `npm run textures` and `npm run cars` regenerate the embedded assets from `city3/assets`, which stays local.

Credits: Poly Haven textures asphalt_02, square_concrete_pavers, red_brick_03, white_plaster_rough_02 and concrete_wall_008 (CC0). Car models from Sketchfab under CC BY 4.0: by slowpoly, Tesla Model S Plaid 2023, BMW E46 1998, Kia Soul 2023 and Mercedes-Benz G-Class; by aeroux, Porsche Cayenne E-Hybrid Coupe 2024 and Toyota Hiace L2H3 GLX 2020; by tonielpro520, 2021 Tesla Model Y (the observation car, decimated, with a rebuilt sensor rig). Pedestrians from Sketchfab under CC BY 4.0 by Renderpeople: Nathan Animated 003, Eric Rigged 001, Carla Rigged 001 and Claudia Rigged 002, with Nathan's walk retargeted to the others in Blender. Models were scaled, reoriented and texture-reduced.

## Play the camera study

Open the generated `camera-study/scene/RoadLens.html` in Chrome. Choose **Follow the sightline** to leave the photograph and see the crossing from outside the car. The camera stays fixed at one recorded instant. **Move the truck** opens a synthetic experiment.

Choose **Explore freely** on the photograph to inspect the short recording. Turn on **NanoDet predictions**. Select a blue box to pause and inspect the model’s class and score. Compare with the amber AV2 annotation under **Truck box on photo**. The image and model boxes belong to the recorded camera only.

The direct `?explore=1` entry opens on 6.8 seconds of annotated tracks in a fixed reconstruction. Play follows both cars to the forecast cutoff. Entering the vehicle switches to the calibrated 1.2-second camera clip centered near that cutoff. Play defaults to real time. Half and quarter speed hold each original frame longer for inspection. The lower slider moves the visitor through the street while holding time still. Playback can restart at any viewpoint. Keyboard navigation and reduced motion are supported.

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

Select **Step outside** and **Show sightline**. Orbit while the recording is paused to see how the truck cuts the line from the original front camera to the crossing. The photo checkbox only changes the vehicle overlay. Blindspot always uses the annotated truck when available. The amber samples show a geometric estimate based on the annotated truck box. Other samples remain unverified. See [Blindspot](docs/phases/04-blindspot.md) for assumptions and checks.

Drag the exterior to orbit or choose **Free camera**. Drag to look, use WASD to fly, E to rise and Q to descend, or hold the on-screen movement buttons. With the keyboard, focus **Reset view** or a movement button and use the arrows to look around. Press Enter or Space on a movement button to take one step. Escape resets the orbit.

Select the crossing to inspect what the truck blocks and select **Original camera** to return. The line shows a camera sightline. It says nothing about the car’s driving route or whether anyone was actually there. **Street context** adds repeated LiDAR returns from the entire recording and fills mapped lanes. Switch it off to isolate the current sweep. This background includes later observations and is excluded from the truck visibility calculation. The private walkthrough is generated by `python3 scripts/record_blindspot.py`.

## Explore Futures

From Overview, choose **Explore Futures**. Guess which way the blue-marked car will go at the junction, then reveal its recorded turn. Switch to the approaching car to compare a nearly straight drive. The dashed amber path is a constant-velocity estimate from historical AV2 annotations. The white path is the recorded continuation. [Forecast assumptions and checks](docs/phases/05-futures.md) explain the two-second comparison.

At vehicle level, turn on **Reveal LiDAR** and drag from Photo toward Points. Amber returns are within 12 m of the front camera and blue returns are 42 m or farther away. Colors blend between those distances. Unmeasured gaps do not establish empty space.

## Move the truck

From **Step outside**, choose **Move the truck**. Drag the box left or use the arrow keys on **Sideways shift**. Compare the striped area before and after. Only the truck moves. Blue means a sightline misses this one box. Choose **Reset** to restore its position, or **Back to recording** to resume at the same frozen view. [Simulation checks](docs/phases/06-synthetic.md) cover the assumptions and limits.

For viewer-only changes, run `python3 scripts/package_viewer.py` against the existing private HTML. This keeps the recording, forecasts and detector output intact. Rebuild from the source inputs above if those change.

## Replay without WebGL 2

If the browser cannot create a 3D context, the same HTML opens a descriptive replay. Step through the 25 recorded photographs with the arrow keys. **Move the truck** uses the active frame. **Reveal recording** compares the junction forecast with the held-out path at the original cutoff. The fallback omits free flight and LiDAR rendering. Run `python3 scripts/check_fallback.py` to exercise both startup paths. See the [private validation procedure](docs/phases/07-release.md) for the performance checks and release gates.

## Take the recorded drive

Open `camera-study/scene/Drive.html` beside `Washington.mp4` and `RoadLens.html`. The four stops are moments on one Washington, DC drive. Choose Work zone to pause at 6.85 seconds. The optional truck view uses that exact frame and opens separately so the drive stays paused. Playback runs at three-quarter speed.

To rebuild privately, use the 319 front-center JPEGs in the [work-zone log](docs/scene-studies/01-work-zone.md). Keep only those files in `data/drive`, sorted by timestamp. From the repository root, with FFmpeg and the existing scene directory, run the following.

```sh
ffmpeg -hide_banner -loglevel error -framerate 20 -pattern_type glob -i 'data/drive/*.jpg' -vf "crop=1550:1220:0:414,scale=1280:-2" -an -c:v libx264 -preset fast -crf 18 -pix_fmt yuv420p -movflags +faststart camera-study/scene/Washington.mp4
cp camera-study/drive.html camera-study/scene/Drive.html
```

Keep both the video and viewer local pending distribution review.
