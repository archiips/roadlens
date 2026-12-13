# Deliver Blindspot

## Starting point

Use the verified Perception package, a selected sensor with known pose and a validated occluder proxy. Begin with one frozen instant.

## Work sequence

1. Cast rays from the sensor against supported geometry. Record nearest hit and the blocked interval behind it. Track outside-frustum, occluded and unsampled regions separately. State assumptions when using a cuboid to approximate a van.
2. Offer a guided side-step, independent orbit within the available geometry and one-action return. Keep the sensor marker and selected van fixed in world coordinates. Expose one explanatory ray on selection.
3. Test known empty synthetic geometry, a wall, a van edge and points outside the view. Check different sensor heights and document edge tolerance. Sweep the visitor camera around the parked van and confirm the sensor visibility result is invariant.

## Deliverables and exit check

Deliver the exterior interaction, source labels and geometry fixtures. Exit when a visitor can point out both the original sensor and the region the van hides. If the evidence cannot distinguish hidden from unmeasured, display unknown.

[Main delivery plan](../PLAN.md) · [Product direction](../PRODUCT.md)
