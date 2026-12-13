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
