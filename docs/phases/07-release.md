# Validate and release the exhibit

## Starting point

Integrate all four beats and the synthetic experiment in a clean static build. Collect scene and model provenance, rights notices and earlier phase evidence.

## Work sequence

1. Run the entire visit in Safari and Chrome on the M3 at 1440×900. Proposed targets are first meaningful image within 3 s at 10 Mbps cold, p95 interactive frame time under 33 ms and pause/scrub feedback within 100 ms. Record test conditions, decoded memory and repeated-visit growth.
2. Exercise keyboard-only, touch, reduced motion, muted audio, slow loading and unavailable 3D acceleration. Provide a full-window sequence of aligned views or an accessible descriptive replay when interactive 3D is unavailable.
3. Enter the experiment from a paused crossing, move the van, reset, then return. Verify the synthetic mask changes and the original timestamp, selected actor, camera pose and reveal state are restored.
4. Ask three people unfamiliar with the project to explore without coaching. Ask what the vehicle observed, what moving the van changed in the simulation, what the original van hid and where the forecast differed. Log wrong interpretations by shot, revise that shot and repeat the affected test.

## Deliverables and exit check

Deliver the release candidate, results, asset credits and a reproducible static deployment recipe. Verify a clean origin loads all required assets and no GPU service is contacted. Resolve rights and core comprehension failures before public release; obtain publication approval for the intended host.

[Main delivery plan](../PLAN.md) · [Product direction](../PRODUCT.md)

### First visit revision · 13 December 2026

The first walkthrough exposed a confusing switch between the two tracked cars and 1.2 seconds of street footage. RoadLens now opens at the recorded truck. **Follow the sightline** takes 6.4 seconds to change the viewpoint while holding frame 16 fixed. Reduced motion goes straight to the exterior. The orange region is an estimate of where someone could be hidden. **Explore freely** retains the current pose and exposes the inspection tools. Direct inspection tests use `?explore=1`.

The new default path passed `scripts/check_keyboard.py` and touch probes at 390×844 and 1440×900. The paced loopback test at `/roadlens` showed the photo at 1.18 seconds and full controls at 40.23 seconds at 10 Mbps. Next, split the initial scene from optional replay assets and retest comprehension before release. The photographic view still gives way to a point-cloud reconstruction.

## Private candidate · 13 December 2026

**Decision — keep local.** No public upload or user study has taken place. The current static page contains the full source clip and derived data. Treat the page, screenshots, reports and videos as private even where the viewer draws only part of the data.

### Asset ledger

| Material in the candidate | Source and processing | Review before any distribution |
|---|---|---|
| Recorded street and measured points | [Argoverse 2 Sensor](https://www.argoverse.org/av2.html), train log and timings in the [scene record](../scene-studies/01-work-zone.md). Selected 25 front photographs and projected 13 LiDAR sweeps. Cropped the display and packed point coordinates. | Check attribution, intended use, changes and redistribution under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), applicable terms and privacy. |
| Street context, sightlines, simulation and vehicle tracks | The same log provides maps, calibration, poses and annotations. Combined repeated background returns, sampled crossing rays, translated the annotated box and extrapolated past tracks. | Include these adaptations in the AV2 review. A synthetic label does not clear source rights. |
| Detector overlays | [OpenCV Zoo NanoDet](https://github.com/opencv/opencv_zoo/tree/main/models/object_detection_nanodet), November 2022. The packager checks the model digest. The page stores predictions and provenance, without the weights or runtime. | Check applicable notices for the intended bundle. The model directory lists Apache 2.0. |
| Interface and motion | Local HTML, CSS, JavaScript, shader, SVG and system fonts. No soundtrack, external basemap, hosted viewer or reconstruction service. | Confirm permission for the final bundle and host. Keep reference material and handoffs out. |

### Reproduce the local candidate

1. Start with the [private build inputs](../../README.md#rebuild-locally). After viewer-only edits run `python3 scripts/package_viewer.py`. The package is written atomically. Copy only `camera-study/scene/RoadLens.html` into an empty, private static test directory as `index.html` when testing a static server. Never serve the repository root.
2. Run `python3 scripts/check_cold_load.py` with Playwright 1.48 or newer and Chrome. It serves only the HTML on a temporary loopback origin with caching disabled, paces bytes to 10 Mbps and records the [first photo render](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceElementTiming) separately from interaction readiness. It blocks unexpected requests. This excludes Internet latency, TLS and compression. The inline preview duplicates one frame so the browser can show the street before it has received all the point clouds.
3. Run `python3 scripts/check_performance.py --out data/performance.json` separately under stable conditions. Keep browser version, renderer, viewport, power state, visits and interaction cycles with the results. Process RSS can double-count shared pages. JS heap alone excludes most decoded imagery and GPU allocations.
4. Run the [simulation checks](06-synthetic.md), `python3 scripts/check_replay.py`, `python3 scripts/check_exterior.py`, `python3 scripts/check_context.py`, `python3 scripts/check_futures.py` and `python3 scripts/check_futures_view.py`. Repeat the visit on the 16 GB M3 in Chrome and Safari with the keyboard, reduced motion and a small touch viewport. Record actual browser results separately from software-rendered Linux tests.

### Evidence still needed

Record the three uncoached walkthroughs privately by participant code, build, shot, action, interpretation and retest. Ask what the camera actually recorded, what the truck might hide, what changed in the synthetic view and where the predicted path diverged. Keep the result open for any misunderstanding until a revised shot is retested. No participant contact or publication is part of unattended development.

### Integrated replay checkpoint · 13 December 2026

The static file now includes a descriptive replay for browsers without WebGL 2. It uses the recorded frame sequence and the same visibility experiment. Only the junction forecast is included in this view. Its scale and framing use the history and forecast alone. Before reveal, perturbing the held-out path by 1,000 m produced a pixel-identical graph. The full viewer remains the default with WebGL 2.

The following checks used isolated Linux Chromium with software rendering against the rebuilt 49,397,525-byte page. They do not establish native GPU performance.

| Check | Result |
|---|---|
| `python3 scripts/check_fallback.py` | Both startup paths passed. Checked 1440×900 and 390×844, keyboard navigation, normal and reduced motion, simulation return, forecast reveal and zero remote attempts. |
| `python3 scripts/check_simulation.py` | All six desktop and phone cases passed with mouse, keyboard or touch. |
| `python3 scripts/check_cold_load.py` | One paced 10 Mbps run painted the photo at 1.108 s and enabled controls at 40.048 s. Zero unexpected requests or page errors. The preview meets the first-image target in this run. The long wait for controls is unresolved. |

The earlier software benchmark measured p95 orbit intervals of 516.6 ms with context and 50 ms without it. The dense background contains 342,880 repeated returns. Reducing the number of drawn points while moving could improve responsiveness but may remove useful visual landmarks. Keep the full geometry for stopped views and for all visibility calculations. Retest the same orbit, recorded frames and camera controls after any change.

### Loading interaction · 13 December 2026

While the rest of the single HTML file streams in, visitors can reveal the truck annotation and mapped crossing on the opening photograph. The packager projects the eight box corners and four crossing vertices with the opening camera intrinsics. The [SVG crop](https://developer.mozilla.org/en-US/docs/Web/SVG/Reference/Attribute/preserveAspectRatio) matches the photograph at both viewport sizes. The preview disappears when the full viewer or descriptive replay takes over. Its checkbox never changes the recorded viewer's controls.

In a fresh Chromium context paced at 10 Mbps, the 49,399,842-byte page painted the first photograph at 1.264 s. The keyboard test showed the overlay at 1.369 s on desktop. After resizing the same page to 390×844, the label click showed it again at 2.042 s. These are elapsed times from navigation, including automated input. All four projected crossing corners matched the calibrated crop within 0.1 CSS pixels. No remote requests or page errors were observed. The full controls took 40.397 s. This preview makes the wait usable while the remaining payload still transfers.

### Keyboard visit · 13 December 2026

Run `python3 scripts/check_keyboard.py` against the rebuilt file. The test uses real keyboard events to reach the controls, checks a visible focus outline within the viewport and follows the visit across changes of viewpoint. When a button disappears, focus moves to the next control for the task. For example, choosing a forecast moves focus to the time slider. See the [W3C button pattern](https://www.w3.org/WAI/ARIA/apg/patterns/button/) and [visible focus guidance](https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html).

In isolated Linux Chromium with SwiftShader, the reduced-motion visits at 1440×900 and 390×844 passed. Both covered the junction guess and reveal, selecting a detector result, blending LiDAR, orbiting, tracing the sightline, moving and turning the free camera, resetting the simulation and returning to the same frame and selection. The normal-motion desktop visit also passed the skip control check. Screenshots showed the entire focus ring around the Right button at both widths. These checks leave screen reader and native browser testing open.

The latest paced run showed the photograph at 1.200 s, the first keyboard overlay at 1.269 s and the full controls at 40.412 s. Focus moved from the preview checkbox to **Enter the vehicle** when the full exhibit was ready. There were no unexpected requests or page errors.

### Touch visit · 13 December 2026

Run `python3 scripts/check_touch.py` after packaging. Mobile Chromium emulation at 390×844 passed with reduced motion and SwiftShader. The test taps through Futures, selects a prediction, enables LiDAR, drags the orbit and free camera, cancels a held movement button and verifies that movement stops. It then drags the simulated truck, resets and checks the restored camera and detector selection. Drags now pause for 50 ms before lifting. An instantaneous synthetic flick sometimes suppressed the next tap. Check this on a physical phone.

### Motion rendering · 13 December 2026

Slow frames trigger a stable subset of points during movement. Each point costs four additional bytes of index storage. Drawing the original buffers directly at rest preserves the order of translucent points. Reordering the buffers themselves changed the appearance of overlapping points. The indexed version matched the previous stationary exterior screenshot pixel for pixel. The sightline calculation still used every sample, with 323 of 561 blocked at frame 16.

Run `python3 scripts/check_motion_detail.py` to force low and full detail, then run the performance check above without overrides. In isolated Linux Chromium with SwiftShader, all 30 occupied test regions retained visible points during reduced motion. The settled image matched full detail. The free camera moved 31.28 pixels in the held-key check.

| Measurement | Result |
|---|---|
| Fresh orbit, 36 consecutive angle changes, first four omitted | Median 83.3 → 16.7 ms and p95 133.4 → 66.7 ms in one before/after pair |
| Four-second orbit after adaptive detail engaged | p95 16.8 ms with context and 16.7 ms without |
| Overview playback | p95 50 ms, above target |
| Two loads and two interaction cycles including the simulation | No page errors or outgoing requests. Heap 17.69 → 17.90 MB. DOM nodes 475 → 1,063 → 1,063. Event listeners stayed at 85. |

These short software-rendered runs do not establish long-term memory stability or native Mac performance. Retest startup and overview playback on the M3. The adaptive fraction can remain low after a slow scene until reload, although idle frames return to full detail.
