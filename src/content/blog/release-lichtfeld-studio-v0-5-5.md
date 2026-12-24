---
title: "Release: LichtFeld Studio v0.5.5 is out!"
description: LichtFeld Studio v0.5.5 ships with more than 1,200 commits from 25 contributors, bringing camera tracking from video, LiDAR, 4D Gaussian splats, a Blender plugin, VR and faster training.
summary: v0.5.5 takes you from a video to a trained scene without leaving the app, and adds LiDAR, 4D Gaussian splats, a Blender plugin, VR and training that needs far less VRAM.
date: 2026-12-24
author: LichtFeld Studio
category: Release Notes
tags:
  - release
  - SLAM
  - LiDAR
  - 4DGS
  - blender
  - VR
image: /static/blog/lichtfeld-studio-v0-5-5-release.jpg
imageAlt: "LichtFeld Studio version 0.5.5 release video thumbnail: SLAM, 4D and VR"
showHeroImage: false
---

With more than 1,200 commits from 25 contributors merged into master, 16 of them contributing for the first time, v0.5.5 brings camera tracking from video, LiDAR, 4D Gaussian splats, a Blender plugin, VR and a lot more. It includes everything from the 0.5.4.1 to 0.5.4.3 updates.

<iframe
  src="https://www.youtube-nocookie.com/embed/v_sRyB7LboA"
  title="LichtFeld Studio 0.5.5 release overview"
  style="width: 100%; aspect-ratio: 16 / 9; border: 0; border-radius: 12px;"
  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
  referrerpolicy="strict-origin-when-cross-origin"
  allowfullscreen
></iframe>

## What's new in v0.5.5

### Camera tracking from video (SLAM)

For v0.5.5 we promised a way from footage to a trained scene without leaving LichtFeld Studio. Here it is: drop in a video, watch cameras and geometry build up live in the viewport, then train.

Capture works with regular video, Insta360 and DJI dual-fisheye recordings, side-by-side fisheye files and stitched 360° video, also with several clips at once. The person carrying the camera can be masked out. Log footage from Sony, Panasonic, DJI, GoPro and Apple is converted with built-in profiles or your own `.cube` LUT, and HDR video is supported. Results can also be exported as a COLMAP dataset.

### LiDAR

Import Tersus MVP-S1 captures directly. LiDAR, IMU and cameras are fused into one trajectory, with RTK where available. A dedicated LiDAR training profile uses the measured geometry for cleaner walls and surfaces.

### 4D Gaussian splats

Train animated scenes from synchronized multi-camera captures, play them back in the viewport, and select, clean, mirror and simplify them like any other splat. Animated SOG and Open4DGS files can be imported and exported.

### Blender plugin

Start a training from Blender and watch the live splat preview there. Install the plugin from the LichtFeld Studio preferences, or drag splats straight from the scene graph into Blender.

### Better training

- **Native lenses:** Fisheye and distorted lenses now train natively on the fast rasterizer instead of being split into pinhole views. 360° panoramas train on it too.
- **Sky and region of interest:** Skysphere training fills the holes in the sky. An independent region of interest, as a box or a polygon, trains only the part you care about.
- **Camera correction:** Calibration correction is on by default, and pose refinement is available as an option.
- **MRNF:** Thin structures are reconstructed better and closed objects stay solid.
- **Also new:** Separate colors per capture day, POPSpa sparsification, noise infill, image sharpening, per-camera masks and batch training.

### Masking

SAM 2.1 masks and tracks people and objects through a video or image sequence. You can also find objects by typing what you are looking for, then review the masks before they apply.

### Explore your scenes

OpenXR VR with hands: grab, rotate and scale the scene. Walk mode with collision volumes, gamepad navigation and the optional SteadySplats viewport.

New camera effects: depth of field, chromatic aberration, haze and drifting fog. You can also write your own splat shaders inside the app.

### Editing and presentation

Polygon cropping, alignment of two models, real-world scale from a measured distance or AprilTags, new camera selection tools, and split-view comparison of any two splats or point clouds. The Sequencer gains reveal effects and smoother camera paths. The [editor guide](/gaussian-splat-editor/) shows the tools with screenshots.

### Files and export

Import of XGRIDS LCC2 scenes and OPF datasets, voxel export as `.schem`, and a redesigned export panel. Projects now resume across Windows and Linux.

### Speed, memory and security

Training steps are 17% faster (median over seven benchmark scenes), and peak VRAM dropped by 46% in our 5 million splat benchmark. Large point clouds load and render much faster. Dependencies received security updates, so please update.

And there are many more features, improvements and fixes. The [full release notes on GitHub](https://github.com/MrNeRF/LichtFeld-Studio/releases/tag/v0.5.5) list every change and what to know before you update.

## Availability

This release is available to all supporters as a Windows binary via [portal.lichtfeld.io](https://portal.lichtfeld.io/).

At the same time, LichtFeld Studio remains free and open source under GPLv3 and can also be built directly [from source](https://github.com/MrNeRF/LichtFeld-Studio).

Please consider supporting the ongoing development of LichtFeld Studio through a donation via the portal or the [supporters page](/contribute/#support-the-project).

## Thank you

Thank you to everyone who supports this project financially, contributes code, reports bugs, provides datasets, helps with the website, and contributes in countless other ways.

A special thank you to our foundational sponsor [Core11](https://www.core11.eu/) for the ongoing support of LichtFeld Studio, and thank you to our Gold Sponsor [Volinga](https://www.volinga.ai/). Your support helps make releases like this one possible.

Thank you also to our hardware sponsor [Tersus GNSS](https://www.tersus-gnss.com/), to every donor and to all of our Bronze Sponsors.

## Looking ahead

The next big steps are already in the works:

- **Real multi-viewports:** Split the workspace into independent viewports, each with its own camera.
- **macOS support:** A native Metal backend, so you can train and view on Apple Silicon.
- **Vulkan backend:** Training and viewing on Vulkan, which also opens LichtFeld Studio to AMD GPUs.
- **Node system:** Non-destructive editing of splats, point clouds and meshes.

And many other things, plus whatever comes up and gets contributed.

> Hint: We do not yet have a Silver Sponsor, a Platinum Sponsor or an Infrastructure Sponsor. [Become a sponsor](/contribute/#sponsoring).

Merry Christmas from the LichtFeld Studio team! 🎄
