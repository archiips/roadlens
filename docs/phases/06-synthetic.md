# Move the van in a simulated crossing

## Starting point

Use the sightline established in recorded Blindspot. Match the crossing landmark, sensor pose and initial van placement in a rights-cleared synthetic scene. Save the recording timestamp, camera pose, selection and reveal state before entering.

## Work sequence

1. Save an authored baseline containing actor poses, collision meshes, sensor rig and timeline. Enter the experiment with an explicit synthetic scene label and a way back to the recorded crossing.
2. Freeze the viewpoint and let visitors move the van between valid positions. Recompute rays and render the resulting coverage from the same sensor. Initially hold other actors fixed and explain that this experiment changes visibility only.
3. If moving traffic is introduced, specify its behavior model and rerun the simulation. Recompute sensor observations and downstream predictions for that run. Keep the resulting trajectories tied to the synthetic run ID.

## Deliverables and exit check

Deliver a before-and-after comparison and reset control. Exit when restoring the baseline reproduces its visibility map, moving the van changes the correct sightlines, and visitors identify the outcome as simulated. Returning must restore the saved recording state. Test drag, keyboard positioning and repeated entry. Keep recorded Futures associated with its original cutoff.

[Main delivery plan](../PLAN.md) · [Product direction](../PRODUCT.md)
