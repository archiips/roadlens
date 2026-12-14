# Move the van in a simulated crossing

## Starting point

Use the sightline established in recorded Blindspot. Match the crossing landmark, sensor pose and initial van placement in a rights-cleared synthetic scene. Save the recording timestamp, camera pose, selection and reveal state before entering.

## Work sequence

1. Save an authored baseline containing actor poses, collision meshes, sensor rig and timeline. Enter the experiment with an explicit synthetic scene label and a way back to the recorded crossing.
2. Freeze the viewpoint and let visitors move the van between valid positions. Recompute rays and render the resulting coverage from the same sensor. Initially hold other actors fixed and explain that this experiment changes visibility only.
3. If moving traffic is introduced, specify its behavior model and rerun the simulation. Recompute sensor observations and downstream predictions for that run. Keep the resulting trajectories tied to the synthetic run ID.

## Deliverables and exit check

Deliver a before-and-after comparison and reset control. Exit when restoring the baseline reproduces its visibility map, moving the van changes the correct sightlines, and visitors identify the outcome as simulated. Returning must restore the saved recording state. Test drag, keyboard positioning and repeated entry. Keep recorded Futures associated with its original cutoff.

[Main delivery plan](../PLAN.md) · [Product direction](../PRODUCT.md)

## Local implementation · 13 December 2026

The selected AV2 actor is a work truck. **Move the truck** opens a synthetic plan at the active photographic instant. The original exterior stays paused underneath. The front sensor remains at the camera-frame origin. Other traffic and forecasts do not run. The plan enlarges lateral distances for dragging. It uses the same 3D sightline test as Blindspot, independent of the visitor's orbit or free camera.

The 9.50 × 3.01 × 3.57 m annotation is the only obstruction. Translate the whole box along its width axis away from the sensor in quarter-metre steps from 0 to 2 m. Reject a sweep intersecting the sensor or crossing. Validity covers this idealized pad only. The two maps unwrap the crossing with its near edge at left. Stripes mean a ray hit the box, blue means it missed the box and dotted cells mark uncertainty within the 1 mm grazing band. No person, lane clearance or other visibility is established.

At frame 16 the blocked counts for the nine positions are 323, 243, 166, 90, 37, 10, 0, 0 and 0 out of 561. The earlier storyboard's 324 used a binary intersection without the grazing band. Reset must restore identical mask pixels. The simulated coordinates never replace the source corners.

Run the following from the project root with the private package present.

```sh
python3 scripts/package_viewer.py
node scripts/check_visibility.mjs
node scripts/check_experiment.mjs
python3 scripts/check_sightlines.py
python3 scripts/check_simulation.py
```

Isolated Chromium with software rendering passed 1440×900 and 390×844 checks on frames 16, 0 and 24. Coverage includes keyboard, mouse and touch drag, missing annotation, selection, camera pose, reset, repeated entry and Escape. The independent ego-frame test compared all 14,025 baseline and 112,200 shifted rays. Human interpretation and rights remain open.
