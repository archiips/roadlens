# Prove the camera journey

## Starting point

Use the approved event and its storyboard. The test asset is one timestamp with real intrinsics, one aligned image, one point sweep and a coarse van proxy.

## Work sequence

1. Build the shortest full-screen route from overhead geometry to the captured viewpoint and a lateral step outside. Keep a curb point or crossing stripe near a fixed screen position. Allow skip, reverse, interrupt and return.
2. Compare plate-plus-points with a bounded static splat only where source coverage exists. Mask dynamic actors during reconstruction. Inspect the edge of the van and building facades mid-move. Test mesh depth ordering with a selected outline.
3. Compare the same shot at the same resolution in Safari and Chrome on the M3. Record frame times, cold bytes and screenshots at endpoints and halfway through. Test a reduced-motion cut and a narrow viewport.

## Deliverables and exit check

Deliver a playable camera study, paired shots and a renderer decision. Exit when viewers retain their bearings, the selected edge stays registered and the M3 can sustain the proposed 33 ms p95 frame budget. Shorten the photographic move if coverage fails.

[Main delivery plan](../PLAN.md) · [Product direction](../PRODUCT.md)

## M3 checkpoint · 12 December 2026

The [offline camera study](../../README.md#play-the-camera-study) uses 99,707 returns and 268 lane boundaries. Its standalone file is about 1.80 MB. This measures file size, with network load testing still pending. Chrome and Safari reached all three stops. Chrome also passed skip, direct scrub, reduced-motion return and the 390 × 844 viewport check. The matched frame keeps the calibrated image crop and geometry projection together. The far crossing is small, and its marker remains essential for orientation.

Visible Chrome at 1440 × 900 measured 34.2 ms p95 between animation callbacks over the two moves. Headless Chrome measured 33.4 ms. Safari measured 17 ms at its available 1710 × 1021 viewport. These short samples include control and screenshot overhead. Treat them as diagnostics. Chrome exceeded the proposed 33 ms gate. Repeat at matching viewport sizes and check orientation with a fresh viewer before closing the phase.

## Cinematic pass and renderer decision

Keep the WebGL 2 calibrated plate and survey points for the synchronized viewer. One captured viewpoint and one sweep support the lateral study. They provide insufficient overlapping static imagery to justify a trained splat comparison. The overview uses cool shaded returns, warm reflective highlights and a mapped crossing marker. The color treatment is illustrative. The camera settles before blending into the original image. The three-metre step changes only the inspection eye.

The local review sheet at `data/audition/phase2-comparison.jpg` pairs Chrome and Safari at four positions, with both scenes drawn at 1440 × 900 CSS pixels. The truck and crossing stay aligned through the match. Sparse returns and the small far crossing still make the marker important. The 390 × 844 Chrome route, skip, scrub and reduced-motion return were exercised again.

The final end-to-end samples measured 34.3 ms p95 in Chrome and 34 ms in Safari. A separate visible Chrome run without screenshots measured 34.1 ms idle and 33.9–34.1 ms across four moves. Browser callback timing includes display scheduling. The 33 ms target remains open. Repeat on a verified 60 Hz presentation path and check orientation with a new viewer. The synchronized data preparation can proceed independently.
