# RoadLens · Product direction

**Working draft for discussion.** Invisible Roads is a full-screen interactive exhibition about what an autonomous vehicle can observe, what an obstruction hides and what a predictor can infer about the next few seconds. One street, one clock and one memorable event carry the visitor through all three questions.

## How the city connects

Port Meridian lets visitors explore an authored version of the crossing question. Driving is how they choose a place to investigate. The central interaction is making a decision with incomplete information, then changing one condition and checking whether the decision still makes sense. Keep the truck, sensor origin and time reference fixed across layers unless the visitor explicitly moves the truck. Return to the saved drive when the experiment ends.

The city and the Washington recording have different geography and evidence. The synthetic comparison cannot count toward the recorded forecast or calibration checks. Preserve the original recorded study and its held-out outcome.

## The visitor’s role

Imagine seeing a crossing from above. You can see a long vehicle and the strip of roadway beyond it. When you descend to the vehicle-mounted camera, part of that strip disappears. You remember what was there. Does the vehicle have evidence of it? That moment of recognition is the product’s first payoff.

The first release includes both discoveries. Visitors step outside a recorded vehicle to inspect its sightline, then choose **Move the van** to enter a labeled simulation of the crossing. Moving the van changes what the simulated sensor can see. Returning restores the recorded instant, viewpoint and selection.

## Audience and success

A curious visitor should be able to enter without knowing what LiDAR is, discover a blind spot and explain it to someone else. An engineering-minded visitor should be able to inspect the same instant and identify the sensor, timestamp, coordinate frame and prediction method behind a mark. Put plain language beside the selected object. Put calibration, model details and evaluation in a secondary inspection view that returns to the same moment.

The first minute should deliver a complete discovery. Ten minutes of voluntary exploration is an ambition. Measure what visitors choose to revisit, where they lose their bearings and whether they distinguish a prediction from an observation. Time on page alone cannot answer those questions.

## The first visit

| Moment | Visitor action and response | Experience requirement |
|---|---|---|
| Introduction | Look down on the crossing. Choose Explore to descend toward the vehicle, or skip the move. | Anchor the eye on one road marking through the change in scale. An overhead view derived from map and returns has a visible source label. Match the original camera pose before revealing its photograph. |
| Perception | Pause at the crossing. Hold a key or drag to blend the image into projected measurements. Select the van to inspect one box. | The selected actor, curb and timestamp stay fixed through the blend. Distinguish a human-labeled box from a detector result. A visitor can restore the original frame in one action. |
| Blindspot | Step sideways in the frozen scene. Trace the line from the marked sensor to the near side of the van. Return to the sensor viewpoint. | Keep the sensor origin visible. Outside views can expose mapped geometry or independent observations. Explain which region the van obscures and where coverage is simply insufficient. |
| Blindspot experiment | Choose Move the van. From the same camera angle, reposition the van and watch the occlusion boundary move across the crossing. Reset to compare, or return to the recording. | Keep the Synthetic label visible. Fix the sensor and other actors during comparison. Offer keyboard-accessible positions as well as dragging. |
| Futures | Select a moving actor, make a private guess, then scrub a forecast relative to a fixed cutoff. Choose Reveal to play the observed continuation. | Forecast paths begin at the same actor and instant. Keep the forecast visible during comparison. Identify the method and available horizon. Let the visitor replay the comparison. |

After the guided visit, let people move among the three layers in either direction. Returning to an earlier layer preserves scene time and selection where valid. Seeking to a time before an actor appears clears its highlight and explains why. Changing the forecast cutoff resets the prior reveal. The visitor can always recover the original sensor view.

## Art, motion and sound

The world fills the viewport. Use the photographic plate for surface texture, weather and light. The warm office windows and reflected lights in the moodboard show how much atmosphere the street can carry on its own. The exterior can become sparse: lane markings hold the ground plane while measured points retain silhouettes. Keep one subject in focus per shot. Put the nearest useful action at the screen edge or beside the subject without covering the crossing. The private visual gallery is in the local handoff.

Use solid traces for observed movement, dashed traces for forecasts and hatching for occlusion. Pair each treatment with a text label. Ease camera travel around the selected landmark, allow interruption and support an immediate cut. Photograph only viewpoints the source supports. A tight lateral move with convincing parallax is preferable to a wide orbit through stretched buildings.

Start silent. If enabled, authored ambient traffic can broaden as the visitor steps outside. Label authored sound in scene information. Every sound cue has a visible equivalent. Keyboard actions cover orbit presets, pause, selection, layer changes and scrub. A reduced-motion version preserves every discovery with fixed viewpoints. Supply a text description of the crossing and the outcome on request, respecting reveal order.

## Evidence the visitor can inspect

| Label in the exhibit | What it means |
|---|---|
| Recorded | A camera frame or sensor return acquired at the displayed source time. |
| Annotated | A reference label or track supplied with the recording. Identify human versus automated labeling when known. |
| Reconstructed | Appearance or geometry estimated from multiple observations. Show its supported viewing area. |
| Inferred | A detector, visibility calculation or forecast produced an estimate. Name its inputs and method. An occlusion calculation establishes a blocked sightline, not the presence of a person. |
| Synthetic | The environment or event was authored or simulated. Its resulting frames and tracks belong to that scenario. |
| Illustrative | A transition, sound or explanatory mark communicates an idea. It carries no measurement claim. |

## Release boundary

The first release needs one rights-cleared event, one selected sensor, one useful occluder, an inspectable perception overlay, a computed forecast, an observed outcome a labeled synthetic van experiment with reset and return, and the complete camera journey. A labeled constant-velocity baseline is sufficient to test Futures. Multiple possible paths require a predictor or explicitly named mathematical hypotheses that generate them. Probabilities require validation.

The first public bundle should play from static files. M3 development and optional resumable Colab jobs are production constraints. Uploads, a scene marketplace, live inference, an always-on GPU service and an editable recorded world are outside the first release. Scene rights, actual camera coverage and visitor comprehension decide how ambitious the first exterior can be. [Resources and alternatives](RESOURCES.md) · [Delivery plan](PLAN.md)
