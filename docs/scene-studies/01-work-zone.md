# First audition · The work-zone crossing

**Decision: retain for geometric review.** The approach, zebra stripes, narrow work zone and white truck make the junction legible from the front camera. The three samples do not establish that anyone passed behind the truck. Selection of the release scene is still open.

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

Next review needs calibrated projections at adjacent instants, the crosswalk map polygon, an unbroken moving track, a verified sightline and a matched pair of synthetic placements. Reject this shot if the occluded region cannot be shown without guessing.
