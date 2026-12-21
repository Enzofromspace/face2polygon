# Face → Polygon

A client-side webcam experiment with chunky, flat-shaded facial planes inspired by early 3D games. React + TypeScript + Vite, Canvas 2D, and HRFFA inference in a dedicated worker.

## Camera and privacy

**Your video and facial landmarks stay in your browser.** Face → Polygon downloads the models it needs and runs face tracking and rendering on your device. The app doesn't record video, upload images or facial landmarks, or use analytics or advertising trackers.

- Select **Enable camera** to request camera access through your browser. The app never requests microphone access.
- Switching tabs pauses processing, but the camera can stay active. Select **Stop camera** to release it and end tracking.
- Select **Save PNG** to download a snapshot to your device. Choose **Transparent** first to leave the webcam background out of the image.
- Your browser stores your most recently imported mask on this device when local storage is available. Import another mask to replace it, or clear the site's data to remove it.

## Local development

Node 22.12+ recommended.

```sh
npm install
npm run fetch:models
npm run dev
```

Open the localhost URL and select **Enable camera**. Model downloads total about 10 MB and are checked against the upstream SHA-256 manifest. `dev` and `build` stage models and the installed ONNX runtime assets locally; no runtime CDN or API keys are needed.

```sh
npm run typecheck
npm test
npm run build
npm run preview
```

## Controls

- Webcam / Transparent switches the canvas background. The checkerboard is CSS behind the transparent canvas; saved PNGs retain alpha.
- Your face keeps the existing camera-colored landmark mesh and its detail slider.
- Solid face uses a fixed 3D shell with a moving mouth/jaw, subtle blinks, and brows. It has no geometry slider. Choose Camera colors (default) or Custom color, using the picker or a 3-/6-digit hex code. Incomplete hex input retains the last valid color.
- The four artwork masks retain their coarse, medium, and fine geometry options.
- Debug displays mesh edges and selected landmark/synthetic vertices.
- Save PNG exports the current canvas. The preview is mirrored; the saved image uses original camera orientation.
- Stop camera releases the stream and terminates inference. Cancel also works during model loading or permission prompts.

## GitHub Pages

Push the app to a GitHub repository with `main` as its default branch. In **Settings → Pages → Source**, choose **GitHub Actions**. The included workflow installs dependencies, fetches verified models, tests, builds, and publishes `dist`. Adjust the workflow branch if needed. The ignored reference checkout is not needed to build or deploy.

Vite uses `base: './'`; worker URLs, model URLs, and WASM URLs resolve relative to the deployed page, so both `https://user.github.io/repo/` and a root/custom-domain deployment work. For a manual deployment, publish the entire `dist` directory, including `models` and `wasm`. Webcam access requires HTTPS or localhost. No server headers for cross-origin isolation are required because WASM uses one thread.

## Implementation

`src/hrffa/` and the foundational runtime modules are adapted from the MIT-licensed [HRFFA browser demo](https://github.com/PINTO0309/High-Angle_Robust_Fast_FaceAlignment/tree/main/demo/web). The YOLOv9-n Wholebody34 detector finds heads (class 7); HRFFA hg0-256 estimates 68 landmarks from a square head crop with 5% padding. Initialization includes a real inference warmup. WebGPU is preferred; initialization/warmup failures restart in a fresh WASM worker. Use `?backend=wasm` to force fallback.

One primary head is selected using size and spatial continuity. Landmark subsets plus roll-aware synthetic skull points form a Delaunay mesh. Connectivity stays fixed while tracking to avoid triangle flips; motion-adaptive smoothing reduces jitter. Facets average four camera samples with reduced color precision and approximate depth-based lighting. The displayed camera frame and its inference result use the same snapshot to keep overlay alignment consistent.

### Solid face

The opt-in Solid face renderer keeps a generic 63-vertex shell and fixed connectivity. Eye corners and nose landmarks fit a weak-perspective head pose with a small, visibility-weighted least-squares solver; no new inference model or 3D engine is loaded. Forehead, nose, and upper cheeks stay rigid. Pose-normalized lip and eyelid measurements drive localized expression targets, with faster mouth/eyelid filtering than head/brow filtering. The lower face rotates around a restrained jaw hinge. Canvas projects, shades, culls, and depth-sorts the facets; eye/brow markings have a shell-depth visibility check.

Pose failures hold the last matched shell and image for up to 500 ms, then clear. Subject changes reset pose, expression, and camera-color history. Color and background controls remain usable during a hold. The shell uses generic proportions rather than personal calibration; support targets roughly ±40° yaw and ±25° pitch. Full profiles, individualized skull shape, teeth/tongue, and detailed facial expressions are outside this version. Camera colors sample the current matched frame, not a reconstructed texture, so large turns can change facet colors. Depth sorting is approximate, not a full depth buffer.

This simplifies articulation rather than guaranteeing higher FPS. Capture still waits for inference. The render regression reports Solid face pose-fitting and drawing times separately, plus a same-sequence comparison with Your face; these exclude inference and are synthetic desktop-browser measurements.

## Limitations and manual checks

- Your face and the artwork masks are 2.5D effects, not reconstructed skulls or hair segmentation. Synthetic forehead points approximate the silhouette; profiles, occlusions, hair, and extreme expressions may stretch facets. Visibility labels are available from HRFFA but do not currently remove occluded facets.
- WASM can be substantially slower than WebGPU. Capture and rendering advance with inference, prioritizing alignment over webcam frame rate.
- Test a real webcam: allow/deny permission, stop/restart, move/rotate your head, leave/re-enter the frame, and introduce a second person. Selection uses spatial continuity, not identity recognition.
- Compare Solid face with Your face while speaking, turning, nodding, tilting, blinking, and raising brows. Confirm stable upper planes, readable speech, and nose/cheek depth. Test both color sources and hex editing. Actual person tracking and proportions require a physical-webcam check.
- Test both backgrounds, PNG alpha, detail changes, debug mode, resizing, and a deployed repository URL. Test Safari/Firefox fallback and Chrome/Edge WebGPU on target devices.
- Runtime GPU loss stops capture with a retry message; automatic fallback is performed during initialization and warmup only.

## Attribution and model terms

The copied/adapted HRFFA source is copyright (c) 2026 Katsuya Hyodo, MIT. The required notice is in `public/HRFFA-LICENSE.txt` and ships with the built app. `reference/hrffa/` remains unmodified and ignored. Visual reference images are development references and are not distributed by the app.

The selected detector is the upstream MIT YOLOv9 implementation; the CNN aligner derives from PP-HGNetV2/DEIMv2 (Apache-2.0). Upstream distinguishes its code license from model/backbone and training-data terms; consult the [upstream model/license notes](https://github.com/PINTO0309/High-Angle_Robust_Fast_FaceAlignment#7-license) before redistributing trained weights. The manifest preserves the exact upstream model names and hashes.

## Validation

`npm test` covers synthetic forehead coverage, increasing detail, stable topology, and smoothing. With Chrome installed and the dev server running, `npm run test:browser` runs a headless fake-webcam smoke check: actual WASM detector/aligner warmup and frame inference, canvas rendering with controlled landmarks, transparent alpha, and stream cleanup. This synthetic camera has no human face, so it does not validate real-person tracking quality. Set `APP_URL` to a deployed/preview URL (including `?backend=wasm` for deterministic fallback testing) to check production loading. Physical webcam and WebGPU performance still need device testing.

`npm run test:render` (Chrome and a running dev server required) checks matched camera/landmark frames through dropouts, sudden jumps, recovery, and prolonged loss across all five masks, three detail levels, and both backgrounds. It also checks control changes during recovery. Set `APP_URL` to another **dev server** URL if needed; this test imports the renderer source directly. During brief tracking loss the preview holds its last matched image and geometry for up to 500 ms; sustained loss clears the mask.

Solid face unit tests cover pose recovery, pose-independent expression, rigid geometry, mouth clearance, visibility, resets, and hex validation. Browser checks cover its controls, both color sources/backgrounds, pose-fit failure, subject changes, and recovery. `test:render` also writes `/tmp/face2polygon-solid-views.png`, a synthetic front/turn/speech/blink contact sheet for visual inspection. These checks do not replace a real-person webcam comparison.

## Custom masks from image2polygon

Use **Import mask** to load a version-1 `.mask.json` exported from the standalone image2polygon workshop. The new mask appears in the picker and preserves its authored shape, colors, and mouth/eye/brow movement. The most recently imported mask is saved locally; importing another replaces that custom entry. Invalid imports leave the current mask unchanged. Maximum mask file size is 2 MB.

Custom masks reuse Solid face pose fitting, expression measurements, smoothing, and tracking-loss behavior. They are open 2.5D facial shells intended for moderate turns, not full profiles. No additional inference model or service is used. Camera colors and the geometry-detail slider do not apply to authored masks.

`src/mask-runtime.ts` is the dependency-free runtime shared with image2polygon. Its canonical source is `image2polygon/src/core/mask-runtime.ts`; from that repository, run `npm run sync:runtime` after changing it and `npm run check:runtime` to verify parity. The checked-in copy makes this app independently buildable and deployable.
