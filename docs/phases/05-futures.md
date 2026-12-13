# Deliver Futures

## Starting point

Choose a cutoff, track and horizon with valid past inputs and a held-out continuation. Use the same scene package and selected actor.

## Work sequence

1. Estimate constant velocity from past samples in metric coordinates. Record cutoff, history window, coordinate frame, horizon and method. If using retrospective annotation tracks, disclose the input source. A causal sensor-only claim requires a causal track.
2. Store forecast samples and recorded future observations separately. Animate a ghost by interpolating forecast samples. On explicit reveal, overlay the actual trace at matching offsets. Break the trace at missing observations and reset reveal when the cutoff changes.
3. Perturb or remove all post-cutoff inputs, rerun and compare forecasts. Check stationary and constant-speed fixtures, replay seeks and compute displacement errors at valid timestamps. Test a second model on its native dataset before adapting it to the exhibit.

## Deliverables and exit check

Deliver prediction artifacts, reproducible baseline, leakage test and one understandable comparison. Exit when the visitor can identify their guess, the model’s path and the observed result. If only one supported forecast exists, show one path.

[Main delivery plan](../PLAN.md) · [Product direction](../PRODUCT.md)

## First comparison · work-zone crossing

Open Overview → Explore Futures → Approaching car. Choose slower, same speed or faster. This guess stays in memory and never affects the calculation. The view freezes the selected car at the central sweep, even if you opened the comparison from a different time. The amber outline uses that annotation's dimensions and orientation translated along the dashed forecast. Only Reveal recording draws the solid white annotated continuation. Scrub relative time or replay both. Back to crossing restores the previous frame and clears the comparison.

The input is the retrospective AV2 vehicle track selected in `study_crossing.ACTOR`. The cutoff is sweep 315968874459970000 ns, about 10 ms after the 0.80 s camera frame. Estimate velocity from the first and last centers of about one second of contiguous past positions in city metres. Store a constant-velocity forecast every 100 ms for two seconds. The model never sees the multi-sweep scenery, camera images, detector boxes or later annotations. The annotation process itself can use hindsight. This does not establish live sensor-only performance.

The local package stores `futures.forecast` and `futures.observed` separately. The observed file content is available offline from load, while the interface waits for explicit reveal. Render observations only through the latest available timestamp and break paths across gaps over 110 ms. Evaluate horizontal displacement at each observation's actual timestamp. The speed comparison uses endpoint displacement divided by elapsed time. For this one nearly straight drive, the forecast was 43.0 km/h versus 43.5 km/h recorded. Mean displacement error over 20 future samples was 0.109 m. At 1.999926 s the error was 0.286 m. Near-overlap is expected. This single example cannot establish accuracy on turning or braking vehicles.

Run `python3 scripts/check_futures.py` for stationary, constant-speed, gap and future-removal/perturbation tests. Run `python3 scripts/check_futures_view.py` for desktop and phone guessing, reveal, scrubbing and return. The first comparison uses a single fixed cutoff. Independent visitor understanding remains unverified.

## Junction comparison and opening

Overview follows two annotated vehicles for 6.8 seconds up to the central sweep. The camera moves over a fixed background with mapped lane surfaces and repeated LiDAR returns. Each moving outline interpolates 69 AV2 cuboids. This is a time-composite illustration. The surrounding cars and street are not 6.8 seconds of synchronized video. Some historical boxes have no LiDAR returns inside them. Color identifies the selected track, not the real paint color. Overview scrubs in seconds independently of the camera frame count. The calibrated camera replay is still 1.2 seconds long.

The default comparison uses vehicle `a7ef6730-3fe6-4194-a804-7fafdea5a25f`. Five LiDAR returns fall inside its annotated box at the cutoff. Choose left, straight or right. The amber cuboid carries the last known orientation along the predicted path. Reveal draws the actual recorded annotation and orientation in cool white. The signed turn is right relative to the moving vehicle. This example was deliberately selected after inspecting outcomes to show the limitation of extrapolation. No future position, heading or orientation enters the estimate. All displayed forecast views omit the multi-sweep context.

At 3.999853 s the constant-velocity estimate misses by 9.793 m. The mean displacement error across the 40 subsequent observations is 3.170 m. Compare with the incoming vehicle at two seconds only as storytelling examples. The horizons differ.

### Alternative model screen

Run `python3 scripts/compare_motion.py` against the same AV2 log. The quadratic alternative fits the last second of horizontal positions with its origin constrained to the cutoff location. Ten regular vehicles have complete tracks at this cutoff and at least 1 m/s initial estimated speed. For each vehicle use 40 held-out timestamps over four seconds.

| Method | Junction endpoint | Mean displacement across tracks | Mean endpoint across tracks |
|---|---:|---:|---:|
| Constant velocity | 9.79 m | 1.15 m | 2.71 m |
| Constant acceleration | 5.76 m | 1.16 m | 3.31 m |

Acceleration improves the featured turn while increasing mean endpoint error in this small group. Keep one transparent baseline on screen. This screen covers one log and provides no general ranking.

Run `python3 scripts/record_futures.py` for the private Chrome walkthrough using Playwright and FFmpeg. Chrome checks cover guessing, hiding outcomes until reveal, switching actors, scrubbing and restoring the opening on desktop and portrait viewports. A fresh visitor still needs to explain their own guess, the forecast and the observed result.
