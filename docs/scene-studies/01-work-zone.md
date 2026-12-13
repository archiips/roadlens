# First audition · The work-zone crossing

**First audition.** The approach, zebra stripes, narrow work zone and white truck make the junction legible from the front camera. The three samples do not establish that anyone passed behind the truck. The calibrated review below selects a specific instant for the camera prototype.

## Evidence inspected

Source is the AV2 Sensor train log `01bb304d-7bd8-35f8-bbef-7086b688e35e`. Public bucket prefix: `s3://argoverse/datasets/av2/sensor/train/01bb304d-7bd8-35f8-bbef-7086b688e35e/`. The ring_front_center inventory contains 319 JPEGs across 15.9 seconds. The LiDAR inventory contains 156 sweeps. The three inspected camera frames are 1550 × 2048. The camera and sweep timestamps below differ by about 60 ms; these pairs have not undergone motion compensation or pixel projection.

| Camera time (ns) | Nearby LiDAR time (ns) | Returns | Visible cue |
|---|---|---:|---|
| 315968869599927212 | 315968869659882000 | 102,635 | Crosswalk stripes and white posts establish the approach. |
| 315968874599927223 | 315968874659699000 | 100,816 | White truck on the left, cones beside it, second crossing and pedestrian sign ahead. |
| 315968879599927223 | 315968879659516000 | 96,851 | The view has turned past the corner. The building now fills the left side. |

At the middle sweep the annotation table places a truck at ego coordinates (31.4, 6.3) m and a stroller at (68.9, 7.5) m, rounded. These are annotated centers. Establishing occlusion requires the actual sensor origin, actor extents, camera projection and return geometry. A stroller reveal is unsupported at this stage.

## Proposed four shots

1. **Introduction.** Find the pedestrian-sign corner on the map and front frame. Frame that corner from above, then match to the recorded lens. Reduced motion cuts between labeled views.
2. **Perception.** Freeze the middle sample. Blend the truck and road surface into their registered returns. Check for cone/curb drift before choosing this as the match frame.
3. **Blindspot.** Trace one sensor ray clipped by the truck. For the matched synthetic pair, hold sensor and camera fixed, first with the truck at its baseline position, then with it displaced to a validated clear placement. Measure the newly visible patch of road. Reduced motion switches directly between positions.
4. **Futures.** Choose a moving actor with continuous past and subsequent samples. Keep the corner in frame during the forecast comparison. The turn in the final sample makes this a real selection risk. Test a shorter horizon or another camera if the actor exits early.

## Rights and outstanding checks

| Material | Handling |
|---|---|
| AV2 camera, LiDAR, poses, maps and annotations | Source data are under CC BY-NC-SA 4.0. Local inspection copies and the timestamped contact sheet are excluded from Git. Review the intended public use, attribution, change notices and share-alike terms before distributing any adapted footage. [Official release](https://www.argoverse.org/av2.html) |
| User-supplied reference images | Private visual study. No publication permission established. |
| Synthetic van and road | Use original or explicitly licensed geometry and textures. Record actual sources when selected. |

## Calibrated review · selected for the first camera study

Use the middle pair below, crossing **11156812**, and the white work truck. This is the **far mapped crossing**, distinct from the large stripes passing directly under the camera in the approach. The exhibit question is whether the truck blocks a line to the roadway. A hidden pedestrian is unnecessary.

| Front-camera frame (ns) | LiDAR / annotation time (ns) | Difference | Returns projected inside image | Crossing samples blocked by truck proxy |
|---|---|---:|---:|---:|
| 315968873649927219 | 315968873659736000 | 9.81 ms | 12,334 | 387 / 561 |
| **315968874449927216** | **315968874459970000** | **10.04 ms** | **12,599** | **324 / 561** |
| 315968874849927216 | 315968874860091000 | 10.16 ms | 12,754 | 267 / 561 |

The study uses the supplied ego pose at each camera and sweep timestamp, the calibrated front-camera pose and the pinhole intrinsics. It transforms sweep-frame returns to the camera at image time. Object boxes come from the nearest selected sweep. Residual motion within the sweep, independent actor movement and box fit limit precision. The three projections were visually inspected against the vehicle and roadway. No pixel-error benchmark has been established. The full camera inventory has 50 ms intervals and the sweep inventory has intervals of roughly 96–104 ms, with no multi-frame gap in either timestamp list. [AV2 camera implementation](https://github.com/argoverse/av2-api/blob/main/src/av2/geometry/camera/pinhole_camera.py)

### What the two interactions demonstrate

Cast a finite 3D segment to each of 17 × 33 bilinearly spaced interior points across the crossing, using the map edges and their elevations. Intersect each segment with the oriented 9.50 × 3.01 × 3.57 m annotation for truck `cf1c4301-46ca-4f21-98ca-b9c9c5213dae`. All sampled targets fall within the original camera frame. The sample fraction describes this grid and proxy. Other vehicles, transparency, fine truck geometry and background occluders are outside this single-obstacle calculation.

- **Step outside.** Keep the recorded sensor marker fixed. From an inspection eye 3 m right in sweep-ego coordinates, only 3 of 561 segments intersect the truck. This is a geometric inspection viewpoint.
- **Move the vehicle.** In a separately labeled, closed synthetic study, retain the original camera pose and move the vehicle proxy 3 m left. The count falls from 324 to 0. Both placements lie on the authored open pad; this experiment makes no claim about real-street parking permissions. Match the actual work truck for the initial dissolve. If the art direction calls for a smaller van, rerun the experiment with its actual dimensions.
- **Reveal the future.** Track `4b427e12-32d9-402a-bcbb-171dc59d22d4` supplies a moving annotated vehicle. Use 11 past/current samples over about one second to estimate world-frame endpoint velocity, then hold out the following second. Speed is about 11.94 m/s and the horizontal endpoint discrepancy is 0.09 m. This is one annotation-conditioned example. Use the overhead view for comparison as the oncoming actor approaches the edge of the sensor view. The one-second horizon is an editorial choice for this shot.

### Review artifacts and reproduction

From the repository root run `python3 scripts/study_crossing.py` with NumPy, SciPy, PyArrow and Pillow installed. Under `data/audition/` place the three camera JPEGs and sweep Feather files named above, annotations.feather, city_SE3_egovehicle.feather, the calibration folder and the log_map_archive JSON inside map/. Use the public source prefix above; camera JPEGs reside under sensors/cameras/ring_front_center and sweeps under sensors/lidar. The script writes two local review images:

- `data/audition/calibrated-contact.jpg` — three annotated front-camera frames. The pink outline identifies the surveyed crossing, including parts behind the truck.
- `data/audition/crossing-storyboard.jpg` — four storyboard shots plus two matched synthetic placements. For reduced motion, present each at a fixed viewpoint with a direct cut and the same source labels.

Phase 1 selects the event and supplies the editorial boards. Phase 2 should test whether the far crossing is legible during a full-screen camera move on the M3. Source imagery and these derivative boards stay local pending release-use and rights review.
