---
name: camera-studio-agent
description: Use when an agent needs to inspect or operate a camera-studio scene through its HTTP API, including models, procedural low/mid-poly models, assets, poses, gestures, animation strips, character paths, Fullbody IK, manga viewport, camera view, locking a camera to the view, camera navigation, sequence keyframes, and exports.
---

# Camera Studio Agent

Use `scripts/scene-api.mjs` for every scene operation. Do not click Studio DOM controls or guess object IDs.

All examples run from the repository root. If your current directory differs, resolve the skill's own directory first and invoke the script by absolute path. stdout is machine-readable JSON only; errors go to stderr as a JSON envelope with a non-zero exit code.

## Setup

Require `CAMERA_STUDIO_API_URL` and `CAMERA_STUDIO_TOKEN` from the deployer. The token is read from the environment only — never print it, never write it into files or logs.

1. Run `health` and confirm the scene is connected.
2. Run `schema` and read [references/commands.md](references/commands.md) for detailed DTOs.
3. Run `call scene.getSnapshot '{}'` and use the returned typed IDs (`model:`, `camera:`, `anchor:`, `path:` prefixes) — never invent IDs.

## Decide before writing

- Change a static object: `objects.update`.
- Animate a property over time: `keyframes.set`.
- Schedule an action on the timeline with `animationStrips.*`. Create a `bone` or `object` track, insert a clip at the requested time, and verify it with `animationStrips.list`. Use `animations.apply` for legacy object-level actions.
- Drive a single path over HTTP with `characterPaths.bind` and keyframe `characterPathProgress` from 0 to 100.
- For several timed paths or clip-specific orientation, give the operator the [Studio path track steps](references/workflows.md#8-character-paths). The HTTP path commands cover single-path bindings.
- Match body poses and hand gestures to the humanoid model's rig. Studio exposes default pose and gesture controls on humanoid models.
- Check a seated character with `geometry.measureSeatContact` using `characterId` and `seatId` from the snapshot. The signed world-Y distance is in scene units; negative means sampled penetration, positive means a gap. `no_surface` is inconclusive. The tool estimates the seat from the most widely supported upward-facing height on the chair and samples hips-weighted skinned vertices. Unusual shapes or broad bases may select another surface; inspect the returned points, verify visually, and recheck after each pose or timeline change.
- Edit Fullbody IK: start a pose session, list its control points, set a world-space target, then commit or cancel.
- Preview a shot with `cameras.setActive` and `view.setShotView`. To move the camera, follow [Lock camera to view](references/workflows.md#11-lock-camera-to-view). Check `view.getState`, use `view.setCameraLock` and `cameras.navigate`, then verify the transform. The `view.orbit`, `view.pan`, and `view.dolly` commands control the director view only.
- Set manga mode, shadows, halftone, or name labels: use `view.setRendering`, then read back `view.getRendering`.
- Import an asset: upload, `assets.importModel`, then `wait`.
- Create a new low/mid-poly stylized model: write a recipe for [references/modeling.md](references/modeling.md), run `scripts/build-model.mjs`, then `assets.saveModel`.
- Save the fixed meshes of one independently placeable object with `assets.saveModel`, then `wait`.
- Rebuild a high-fidelity sculpt or textured asset with primitives: stop and use `assets.importModel` with GLB/GLTF/FBX instead.
- Count physical items and choose their positions before creating or importing assets. Two rows of separate banquet tables are a layout of single tables. Call `models.create` once per table, reusing the same single-table `assetId` for identical tables. Read back a distinct `objectId` and transform per planned item before reporting completion.
- Rename one placed object's display name with `objects.rename` and its existing `objectId`.
- Create or reuse a named native collection when requested or when a defined set will repeatedly move, rotate, or scale together while keeping its relative layout. Use `collections.list` to check existing membership. For a one-off adjustment use separate edits, or temporary multiselect when it supports the requested operation. Follow [the set grouping workflow](references/workflows.md#1d-decide-when-to-group-set-pieces) for criteria, examples, and the fallback when a collection command is unavailable.
- Retry a write after transport failure: reuse the original requestId.
- Read after writing. A job acceptance or resource loading state is not final success.

## Recipes and failures

Read [references/modeling.md](references/modeling.md) for shape recipes and modeling limits, [references/workflows.md](references/workflows.md) for end-to-end recipes, and [references/errors.md](references/errors.md) for recovery rules.
