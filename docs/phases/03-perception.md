# Deliver synchronized Perception

## Starting point

Take the chosen renderer and calibrated clip. Build a reproducible package for the entire selected interval.

## Work sequence

1. Index media presentation times against original sensor times. Store camera intrinsics, distortion, per-sensor extrinsics and ego poses. Transform returns using acquisition times and the dataset’s actual frame convention. Apply one explicit coordinate conversion at the renderer.
2. Export annotation tracks separately from detector predictions. Run the existing NanoDet decoder offline on original frames. Preserve input frame, class, score, pixel coordinates and model version. Associate 2D and 3D IDs only where supported.
3. Implement pause, scrub, reveal and selection. Seek repeatedly forward and backward and hide stale overlays until the new frame arrives. Test a resized viewport, an absent actor and detector misses. Compare projected landmarks with the dataset SDK.

## Deliverables and exit check

Deliver a versioned package, reproducible export recipe, calibration comparison and recorded Perception walkthrough. Exit when the same seek yields the same frame and actor evidence, and an observer can distinguish the annotation from a model result.

[Main delivery plan](../PLAN.md) · [Product direction](../PRODUCT.md)
