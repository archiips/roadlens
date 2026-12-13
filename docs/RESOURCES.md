# Resources by decision

| Resource | When it earns a place |
|---|---|
| AV2 Sensor | First recorded scene audition. Use camera, poses, calibration, map, annotations and LiDAR from the same log. |
| nuScenes mini, KITTI / KITTI-360, PandaSet | Alternate recordings or projection checks if the first audition fails. Check terms and sensor coverage for the selected release. |
| Three.js, GSAP, Web Audio | Full-screen spatial rendering, guided camera easing and optional authored positional sound. |
| Blender, GLB, ray casting | Author the movable van and matched road geometry. Compute visibility from the fixed sensor for each placement. |
| **CARLA** | Use its synchronized depth, semantic and actor data as an independent synthetic visibility check. Consider offline scenario replay if other road users should respond to moving the van. The fixed-scene experiment can run in the browser. [CARLA](https://carla.org/) |
| Brush, Spark, PlayCanvas, COLMAP, Street Gaussians, SplatAD | Compare bounded photographic parallax against the measured point view once a sightline is selected. |
| NanoDet, ByteTrack, Depth Anything, SAM 2 | Offline comparisons for detections, estimated tracks, depth and prompted masks. Preserve each layer’s actual source. |
| Constant velocity, QCNet, HiVT, MTR | Start with a past-only baseline. Check model-specific training domain and input history before trying learned alternatives. |
| Atlas AI Studio, World Labs Atlas | Possible synthetic props and world studies. Audit asset rights and dimensions. Marble is a legacy research reference. |
| NVIDIA Omniverse, NuRec, Cosmos, Alpamayo | Visual and research comparisons. Gated scenes, compute requirements and differences between synthesis, ego planning and actor forecasting limit their role. |
| Foxglove, Rerun, Open3D, OpenCV | Optional development inspection for timestamps, camera projection and point clouds. |
