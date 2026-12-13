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

Nearest-sweep association can leave moving objects displaced. Do not infer visibility from a gap in the points or a missed detection.

## Calibration check

Run `uv venv --python 3.11 data/sdk`, then `uv pip install --python data/sdk/bin/python av2==0.3.6` and `data/sdk/bin/python scripts/check_projection.py` after export. The [AV2 sensor guide](https://argoverse.github.io/user-guide/datasets/sensor.html) documents that points already share a compensated ego pose at sweep time. Apply only the sweep-to-image ego transform. Applying return offsets a second time would move stationary surfaces.

Across 25 frames the maximum absolute camera/sweep offset was 40.425223 ms. All stored XYZ components agreed with SDK geometry within 5.01 mm. The maximum crossing corner difference was 0.00195 source pixels. Of 302,320 in-image samples at least five metres deep, the 95th percentile discrepancy after centimetre packing was 0.7723 pixels or less. These are numerical agreement checks. Moving traffic can still shift between exposures.

## Walkthrough and acceptance

Run `python3 scripts/check_replay.py` for repeated seeks, empty detections, an intentionally missing annotation, selection, viewport clipping and reduced motion. The missing-data fixtures exist only inside the test page. The near-to-far reveal is a visual transition across one measured sweep. Its speed does not represent sensor timing.

Run `python3 scripts/record_perception.py` with Chrome, Playwright, its FFmpeg helper and system FFmpeg. The private `data/Perception.mp4` follows the descent, reveal, inspection, replay and exterior move. The edit holds a screenshot of the selected prediction for 2.5 seconds because the browser recorder can skip static changes.

At 1440 × 900, one Chrome playback run measured a 34 ms 95th percentile animation interval over 146 samples, above the 33 ms target. RGBA images plus packed points would occupy about 326 MiB uncompressed, excluding JavaScript, GPU and browser overhead. This is a payload estimate, not measured process memory. Use a bounded cache before extending the clip.

**Open visitor check.** Show a fresh observer the walkthrough without coaching. Ask what the two outline colors mean and whether the cone is a verified person. Record their explanation before closing this gate. A passing explanation identifies the amber truck as a dataset annotation and the blue box as a fallible model prediction.
