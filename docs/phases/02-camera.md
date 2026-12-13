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
