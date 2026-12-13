# Deliver Blindspot

## Starting point

Use the verified Perception package, a selected sensor with known pose and a validated occluder proxy. Begin with one frozen instant.

## Work sequence

1. Cast rays from the sensor against supported geometry. Record nearest hit and the blocked interval behind it. Track outside-frustum, occluded and unsampled regions separately. State assumptions when using a cuboid to approximate a van.
2. Offer a guided side-step, independent orbit within the available geometry and one-action return. Keep the sensor marker and selected van fixed in world coordinates. Expose one explanatory ray on selection.
3. Test known empty synthetic geometry, a wall, a van edge and points outside the view. Check different sensor heights and document edge tolerance. Sweep the visitor camera around the parked van and confirm the sensor visibility result is invariant.

## Deliverables and exit check

Deliver the exterior interaction, source labels and geometry fixtures. Exit when a visitor can point out both the original sensor and the region the van hides. If the evidence cannot distinguish hidden from unmeasured, display unknown.

[Main delivery plan](../PLAN.md) · [Product direction](../PRODUCT.md)

## Exterior interaction

Open the local package, choose Vehicle and then Step outside. The visitor moves right and rises to an oblique view. Orbit adjusts the angle by up to 22° either way. The cyan rings locate the recorded front camera. Select Trace one ray to pause playback. The solid segment ends at the annotated truck box. Dashes start at the far face and continue to an orange sample on the crossing. The translucent triangle is a guide between two rays, not a sensor footprint. Return to vehicle restores the recorded perspective at the same timestamp.

The visibility function receives only the original camera-space geometry and intrinsics. It tests finite segments to the same 17 × 33 crossing grid as the [scene study](../scene-studies/01-work-zone.md). A sample must intersect the box inset by 1 mm to count as blocked. Rays that only intersect the expanded box are uncertain. This numerical tolerance does not estimate the annotation error. A miss does not establish a clear view. Outside-image targets and missing annotations cannot establish visibility. Areas between samples are untested.

| Recording frame (zero based) | Inset box | Original box | Expanded box |
|---|---:|---:|---:|
| 0 | 387 | 387 | 387 |
| 16 | 323 | 324 | 325 |
| 24 | 266 | 267 | 269 |

These counts use the original Python segment test with 2 mm subtracted from or added to each full box dimension. Run `node scripts/check_visibility.mjs` for synthetic fixtures and `python3 scripts/check_exterior.py` for the offline Chrome journey and orbit invariance. The foreground uses the selected sweep. Sparse surfaces and missing back faces remain unresolved.

Run `python3 scripts/check_sightlines.py` after export to compare all 14,025 browser classifications to the independent ego-frame test. Keep box corners and crossing vertices at full precision. Rounding to four decimal places moved a borderline sample on the last frame across the tolerance threshold.

## Street context and scientific limits

Drag across the exterior or use Orbit. Select the crossing label to trace a ray and select Original camera to return. The blue ring stays at the camera origin. Orange marks the crossing samples that the box may hide. A missing annotation disables tracing and clears the overlay. The dashed segment illustrates the line behind the truck. It is a geometric construction, not a measured laser return.

Street context adds 342,880 points and schematic lane surfaces. The [AV2 sensor guide](https://argoverse.github.io/user-guide/datasets/sensor.html) describes the ego-frame sweep convention. Transform all 13 sweeps into the middle camera frame after excluding returns inside annotated cuboids expanded by 25 cm. Require support from three different sweeps per 40 cm cell, then retain one original point per 10 cm cell. Reuse this buffer across poses. The surfaces connect paired map boundaries. Color reflects art direction and intensity. Repeated support cannot rule out every unannotated moving object.

**This layer includes later observations.** Keep it out of visibility calculations and all forecasting inputs. Disable Street context to compare against the original sweep with the line map. No background point, map triangle or visitor pose enters the segment test.

## Verification and visitor review

Run `python3 scripts/check_context.py` for exclusion, repeated support and coordinate transforms. Run `python3 scripts/check_replay.py` for the missing-annotation fixture and `python3 scripts/check_exterior.py` for drag, labels, camera return, desktop and phone framing. Capture a private walkthrough with `python3 scripts/record_blindspot.py` using Playwright, Chrome and FFmpeg.

The first request for visitor feedback was confusing. The revised shot now explicitly identifies the original camera and describes the orange region before introducing counts. No independent visitor has confirmed understanding of the revised shot yet. Keep that exit check open.

## Independent camera

The guided orbit now supports a full circle. **Free camera** releases the visitor from the pivot and pauses recorded time. Drag to look and hold WASD to move, E to rise or Q to descend. The on-screen buttons support touch. Escape or Reset view restores the guided orbit. The position is bounded to the local study volume. This is an inspection camera without surface collision or unseen building interiors. At sparse viewpoints the capture may have holes. Camera motion never moves the sensor used for visibility classification.

The visibility question is whether a person could be obscured from the recorded camera. The line to the mapped crossing does not imply that the vehicle will travel there. The orange region does not mark a detected pedestrian.
