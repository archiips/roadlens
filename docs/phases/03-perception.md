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

## Replay checkpoint · in progress

The local [export recipe](../../README.md#rebuild-locally) produces a version 1 offline package. Each of 25 JPEGs carries its original nanosecond timestamp as a string, elapsed milliseconds, camera calibration and poses, nearest sweep timestamp, map geometry and annotated truck track. The 13 sweeps are reused at camera cadence. Points are stored in camera coordinates at centimetre resolution. Visible samples borrow image colors within a depth tolerance. Other points use intensity shading. Missing surfaces remain unknown.

NanoDet results are keyed by the source JPEG timestamp. Each row holds COCO class index, score and two corners in original pixels. The model digest is stored with the results. A box overlapping an annotation does not establish track identity. No detector output is extrapolated to the exterior camera. The package preloads all frames for repeatable seeks, so measure memory before extending the interval.

The remaining checks include SDK projection parity, sweep timing and motion compensation, absent annotations, viewport clipping, performance and a recorded observer walkthrough. Nearest-sweep association can leave moving objects displaced. Do not infer visibility from a gap in the points or a missed detection.
