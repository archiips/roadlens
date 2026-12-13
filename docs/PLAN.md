# Invisible Roads · Main delivery plan

**Product scope decided.** The first release includes a recorded crossing and a synthetic experiment where the visitor moves the van. The delivery sequence below is proposed. The product document defines the visitor experience. This plan defines how to decide whether it can ship. Each linked phase contains its own deliverables and exit checks. The documents authorize planning only. [Product direction](PRODUCT.md)

| Order | Phase | Decision at the exit |
|---|---|---|
| 1 | [Select the event and storyboard it](phases/01-scene.md) | Do the data, rights and shots support one worthwhile discovery? |
| 2 | [Prove the camera journey](phases/02-camera.md) | Which rendering approach can preserve the crossing on the M3? |
| 3 | [Deliver synchronized Perception](phases/03-perception.md) | Do the plate, points, actor and time agree throughout playback? |
| 4 | [Deliver Blindspot](phases/04-blindspot.md) | Can visitors distinguish their new viewpoint from the original observation? |
| 5 | [Deliver Futures](phases/05-futures.md) | Can visitors compare a reproducible, past-only forecast with the recorded continuation? |
| 6 | [Move the van](phases/06-synthetic.md) | Does repositioning the van change simulated visibility and allow a faithful return to the recording? |
| 7 | [Validate and release the exhibit](phases/07-release.md) | Can visitors complete both interactions and identify which evidence came from the drive? |

## Dependencies and working decisions

Finish scene selection before spending time on reconstruction. Build just enough alignment in phase 2 to test the actual cut. Phase 3 makes that alignment repeatable across the clip. Blindspot and Futures both depend on the same stable scene package. They may be developed separately after phase 3, but their acceptance tests run inside the same viewer. Run short visitor walkthroughs from phase 2 onward. Phase 6 reuses the phase 4 sightline geometry in an isolated synthetic state. Both interactions must pass before phase 7 release. Reserve the full cold-load and comprehension checks for the integrated build.

Prepare static assets offline. Keep scene ID, playback time, selected actor and reveal state shared across the exhibit. Keep the visitor camera independent of the selected sensor pose. Preserve original timestamps, calibration, source and availability time in derived artifacts. Keep the held-out outcome separate from forecasting inputs. These constraints apply to any renderer.

Start with a recorded plate plus points. Admit a splat only if it materially improves the chosen exterior shot and meets the budget. Begin inference with labeled annotations and a simple baseline, then add an actual detector. Full-CUDA reconstruction, learned multimodal prediction and paid generation tools each require evidence that their addition improves a visitor interaction. The first slice has no dependency on purchasing a service.

## Risks that can change the plan

| Evidence | Response |
|---|---|
| The shortlisted clip has a truck but lacks a useful sightline, history or publishable license | Audition another clip. If an authored scene becomes necessary, agree on that product change before building. |
| A free orbit reveals holes, ghost cars or unstable depth | Tighten the camera envelope or transition to measured points. Recheck that the visitor can still discover the occlusion. |
| A model or GPU job is too large for the available runtime | Retain the valid baseline, cache smaller per-clip jobs and expose their method. |
| Visitors interpret the exterior as fresh sensor evidence | Keep the original sensor in view, revise the guided shot and retest before expanding the content. |
| A quality target conflicts with accessibility or performance | Reduce point density or motion first. Preserve the full-screen story, keyboard path and source labels. |

## Evidence required for release

Keep one record per phase with clip/version, inputs, test setup, evidence, failures and decision. For the final review, replay a fresh static export on the 16 GB M3 in Safari and Chrome, test reduced motion and keyboard-only access, show the rights ledger and demonstrate the forecast leakage test. No application build or test commands exist in the handoff. Record the real commands with the first implementation. Performance targets and phase exits are prospective; none represent completed product milestones.
