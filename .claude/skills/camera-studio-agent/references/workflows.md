# Camera Studio Agent Workflows

End-to-end recipes over `scripts/scene-api.mjs`. Every example runs from the repository root; if your current directory differs, resolve the skill directory and use the script's absolute path.

General rules for every recipe:

- stdout is JSON only; a failure prints `{ok:false,error:{code,message,retryable,...}}` to stderr and exits non-zero. Check the exit code before parsing stdout.
- Placeholders like `<fileId>` come from earlier command output — never invent IDs. Typed scene IDs carry prefixes: `model:`, `camera:`, `anchor:`, `path:`.
- `accepted` is not success: job commands return `{jobId}` immediately. Always `wait` to a terminal state and then verify by reading.
- Mutations that take `expectedRevision` chain revisions: use the `revision` returned by your last read (`scene.getSnapshot`) or write, and re-read on `REVISION_CONFLICT`.
- Decide before writing: a static change is `objects.update`; animation over time is `keyframes.set`. Do not write keyframes for a value that never changes over time, and do not use `objects.update` to fake animation.

## 1. Import a GLB and place the model

Goal: upload a model file, import it into the asset library, place it in the scene, verify it is mounted.

Prerequisite reads: `health` (scene connected), then `scene.getSnapshot` for the current revision.

```bash
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs health
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call scene.getSnapshot '{}'
```

Commands:

```bash
# 1. Upload the file -> {"fileId","fileName","mimeType","size"}
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs upload ./robot.glb --mime model/gltf-binary

# 2. Start the import job -> {"jobId"}
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call assets.importModel \
  '{"file":{"fileId":"<fileId>","fileName":"robot.glb","mimeType":"model/gltf-binary"}}'

# 3. Wait for the terminal state; on success result.id is the asset entry id
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs wait <jobId> --timeout-ms 120000

# 4. Place the model (use the revision from your snapshot read)
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call models.create \
  '{"assetId":"<assetId>","position":{"x":0,"y":0,"z":0},"expectedRevision":<revision>}'

# 5. Verify by reading back
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call objects.get \
  '{"objectId":"<model:...>"}'
```

Verify: step 5 returns `mounted: true` and `props` reflects the requested position.

Stop when: upload fails (fix the path/mime, do not continue); `wait` exits non-zero (read the job `error` from stderr, do not place the model); `models.create` returns `REVISION_CONFLICT` (re-read the snapshot and retry once with the fresh revision); `models.create` returns `RESOURCE_LOAD_FAILED` (the imported data is unusable — stop, do not retry blindly).

## 1b. Create a low/mid-poly model from a recipe

Goal: build a new stylized model from shapes, save it as an asset, place it, and verify it is mounted. Use this path only for low/mid-poly assets that can be described with a recipe; high-fidelity sculpts and textured assets belong in [1. Import a GLB and place the model](#1-import-a-glb-and-place-the-model).

Prerequisite reads: [modeling.md](modeling.md) for the shape catalog, units, and budget rules; then `scene.getSnapshot` for the current revision.

Recipe (`tree.json`):

```json
{
  "name": "Stylized Tree",
  "parts": [
    {
      "name": "trunk",
      "shape": "cylinder",
      "radiusTop": 0.12,
      "radiusBottom": 0.2,
      "height": 1.2,
      "radialSegments": 10,
      "color": "#6b4a2f",
      "position": {"x": 0, "y": 0.6, "z": 0}
    },
    {
      "name": "crown",
      "shape": "icosahedron",
      "radius": 0.85,
      "detail": 1,
      "shading": "flat",
      "color": "#4f8a4b",
      "position": {"x": 0, "y": 1.85, "z": 0}
    }
  ]
}
```

Commands:

```bash
# 1. Build the assets.saveModel args. Fails on bad fields or oversized output.
node .claude/skills/camera-studio-agent/scripts/build-model.mjs \
  ./tree.json --out ./tree.args.json

# 2. Save the fixed meshes of one object as an asset
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call \
  assets.saveModel --args-file ./tree.args.json

# 3. Wait for the terminal state; the result id is the asset id
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs wait <jobId>

# 4. Place the model (use the revision from your snapshot read)
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call models.create \
  '{"assetId":"<assetId>","position":{"x":0,"y":0,"z":0},"expectedRevision":<revision>}'

# 5. Verify by reading back
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call objects.get \
  '{"objectId":"<model:...>"}'
```

Verify: step 5 returns `mounted: true`, and the model is readable from the expected camera angle.

Stop when: `build-model.mjs` exits non-zero (`INVALID_ARGUMENT` means fix the recipe; `MODEL_TOO_LARGE` means reduce segments or split the model — do not retry unchanged); the `assets.saveModel` job fails (read the job `error`, do not place a missing asset); `models.create` returns `REVISION_CONFLICT` (re-read and retry once with the fresh revision).

## 1c. Place a row of identical chairs or tables

1. Find one chair asset in the library or follow the asset creation steps from the previous workflow through `wait`. Use the existing `assetId` or the successful job’s `result.id` for placement in the next step.
2. Call `models.create` eight times with that same `assetId`, once per world position. Start with `scene.getSnapshot` and chain `expectedRevision` from each write. Keep all eight returned `objectId` values.
3. Group the chair instances when the user requests a group or the row will repeatedly move or turn together. Chairs placed along floor marks for a single layout stay independent. Use [the set grouping workflow](#1d-decide-when-to-group-set-pieces).
4. Read back all eight IDs with `objects.get` and confirm that each is mounted at the requested position. In a test scene, call `objects.update` with Chair 3’s `objectId`, its complete new `props.position`, and the current `expectedRevision`. Read back all eight positions and compare them with the previous values. Only Chair 3 should have moved.

For a banquet hall with two rows of four identical tables, plan eight world positions before writing a recipe. Save one table asset, then place eight instances with `models.create`. If both rows will move independently, create a native collection for each row using its four instance IDs. Verify eight distinct mounted objects at the planned positions with `scene.getSnapshot`. If the count is short, complete or rebuild the individual placements before reporting success.

## 1d. Decide when to group set pieces

| Situation | Scene structure |
| --- | --- |
| The user explicitly asks to group named objects | Create or reuse a named native collection for those members, including requests to organize the outline. |
| A defined set will repeatedly change position, orientation, or scale as a unit | Create or reuse a named collection if its members should keep their relative layout. A modular stage can group its decks, steps, and railings. A market stall can group its frame, canopy, and counters when they move together. |
| Items share a model, a finish, a location, or a line on the floor | Keep placements independent by default. Three matching potted plants across a hallway each have their own blocking and sightlines. |
| A few items need one coordinated adjustment | Use temporary multiselect if the current tools support the requested transform, or update their individual poses with the same delta. Preserve existing collection membership. |
| Objects are handled, animated, or blocked independently | Keep separately controlled objects independent by default. A door leaf can swing while its frame stays put, and an actor can pick up a basket while the market stall stays in place. |

Read `collections.list` and `scene.getSnapshot` before writing. Reuse a matching collection, and include only the members that need to stay together. Preserve membership of other collections unless the requested edit specifies a change. Chain `expectedRevision` from the last write.

Use `collections.create` to name a group and assign member IDs. Use `collections.update` for changes to the name or membership, and `collections.delete` to dissolve the group while retaining its objects. The collection keeps each member's original `objectId` and independent transform. For a whole-group adjustment of supported static, unbound model or primitive members, use `collections.transform`. Use `objects.rename` with a member's original ID to change the displayed name of a single instance.

Read the group and object summaries again to verify the membership, names, and positions. In a test scene, verify that a group move affects all intended members and a later single-member edit affects only its target. For an older active schema without a required collection command, preserve the independently placed objects and report which grouping step was unavailable.

## 2. Pose and gesture

Goal: put a placed model into a library pose with a hand gesture.

Use a humanoid model and choose pose and gesture assets that match its rig. In Studio, the model's **Default pose** button opens the pose picker modal. Default pose and hand gesture controls are available on humanoid models. Check the viewport after choosing a default pose.

Prerequisite reads:

```bash
# find the model's typed object id
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call objects.list '{}'
# body poses and hand gestures are both pose-kind entries; pick by name
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call assets.list '{"kind":"pose"}'
```

Commands (chain `expectedRevision` from each response):

```bash
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call poses.apply \
  '{"objectId":"<model:...>","assetId":"<poseAssetId>","expectedRevision":<revision>}'

node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call poses.setGesture \
  '{"objectId":"<model:...>","side":"left","assetId":"<gestureAssetId>","expectedRevision":<revision>}'
```

Read the object back to confirm the saved pose and gesture values. Use [Animation strips](#7-animation-strips) to schedule an action over time.

Stop when: any call returns `OBJECT_NOT_FOUND` or `ASSET_NOT_FOUND` (re-list — state changed; do not reuse stale IDs); `INVALID_STATE` on `poses.setGesture` (the gesture property is already sequenced on the timeline — read the object before deciding how to proceed).

## 3. Camera bound to a preset path

Goal: create a camera, lay down a preset camera path, bind them, and sample the path.

Prerequisite reads: `scene.getSnapshot` (revision), `paths.listPresets` (valid preset ids — never guess one).

```bash
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call scene.getSnapshot '{}'
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call paths.listPresets '{}'
```

Commands:

```bash
# seed from the current director view, or pass an explicit transform instead
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call cameras.create \
  '{"fromCurrentView":true,"expectedRevision":<revision>}'

node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call paths.createPreset \
  '{"preset":"<presetId>","at":{"x":0,"y":1.6,"z":0},"expectedRevision":<revision>}'

node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call cameras.bindPath \
  '{"objectId":"<camera:...>","pathId":"<path:...>","expectedRevision":<revision>}'

# verify: u is overall progress 0..1
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call paths.sample \
  '{"pathId":"<path:...>","u":0.5}'
```

Verify: `paths.sample` returns a finite `position`; `objects.get` on the camera shows the binding in its props.

Stop when: `paths.createPreset` returns `INVALID_ARGUMENT` (the preset id is unknown — re-run `paths.listPresets`); any `REVISION_CONFLICT` (re-read and retry with the fresh revision); `OBJECT_NOT_FOUND` on bind (re-list objects — the camera or path id is stale).

## 4. Sequence length and keyframes

Goal: set the sequence length, write two keyframes on a model's x position, seek, and verify.

Reminder: this recipe is for values that change over time. For a one-off static change use `objects.update` instead — writing keyframes for static values pollutes the timeline.

Prerequisite reads: `sequence.getState` (current length/position), `scene.getSnapshot` (revision), `objects.get` on the target (current prop values).

```bash
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call sequence.getState '{}'
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call objects.get '{"objectId":"<model:...>"}'
```

Commands:

```bash
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call sequence.setLength \
  '{"length":10,"expectedRevision":<revision>}'

# propPath addresses a simple leaf prop, segment by segment
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call keyframes.set \
  '{"objectId":"<model:...>","propPath":["position","x"],"at":2,"value":5,"expectedRevision":<revision>}'

node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call keyframes.set \
  '{"objectId":"<model:...>","propPath":["position","x"],"at":6,"value":-5,"expectedRevision":<revision>}'

node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call sequence.seek '{"position":2}'
```

Verify:

```bash
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call keyframes.list \
  '{"objectId":"<model:...>","propPath":["position","x"]}'
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call objects.get '{"objectId":"<model:...>"}'
```

`keyframes.list` shows both frames at positions 2 and 6; after the seek, `objects.get` shows the evaluated `position.x` at the playhead.

Stop when: `keyframes.set` returns `INVALID_ARGUMENT` (the propPath is not a simple leaf — check the object's props and address one scalar leaf per call); `OBJECT_NOT_FOUND` (re-list); `REVISION_CONFLICT` (re-read, retry).

## 5. Export video and download the result

Goal: render the sequence from a camera and save the file locally.

Prerequisite reads: confirm the camera exists (`objects.list`) and make it active (or pass `cameraId` explicitly).

```bash
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call cameras.setActive \
  '{"objectId":"<camera:...>"}'
```

Commands:

```bash
# starts a job -> {"jobId"}
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call exports.startVideo \
  '{"cameraId":"<camera:...>"}'

# rendering takes time — give wait a generous timeout
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs wait <jobId> --timeout-ms 600000

# on success the job result carries {"fileId","fileName","mimeType","size"}
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs download <fileId> ./scene-export.mp4
```

Verify: `download` prints `{fileId, output, size}` and the local file's `size` equals the job result's `size`.

Stop when: `exports.startVideo` returns `CAPABILITY_UNAVAILABLE` (the host cannot encode — report to the user; do not retry); the job ends `failed` or `cancelled` (read the job `error`, then stop); `download` exits with `FILE_EXISTS` (client-side safeguard — pick another output name, or pass `--force` only when overwriting is intended); `FILE_NOT_FOUND` on download (the bridge-side temp file expired — re-export).

## 6. Revision conflicts and safe retries

Goal: recover from a lost update race and from an uncertain transport failure, without corrupting state.

### 6a. expectedRevision conflict

```bash
# you read revision 12, someone else writes first, your write loses the race
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call objects.update \
  '{"objectId":"<model:...>","props":{"position":{"x":1,"y":0,"z":0}},"expectedRevision":12}'
# -> stderr {"ok":false,"error":{"code":"REVISION_CONFLICT",...}}, non-zero exit
```

Recovery:

1. Re-read the object (`objects.get`) or the whole scene (`scene.getSnapshot`) and note the new revision.
2. Re-decide from the fresh props — the other writer's change may alter your intent.
3. Retry with the fresh `expectedRevision`.

Never drop `expectedRevision` to force the write through — that silently overwrites the other change. Compound props must be sent as complete values; merge against the freshly read props, not against your stale copy.

### 6b. Safe retry with the same requestId

A write that fails in transport (`NETWORK_ERROR`, timeout) may or may not have been applied. Pass an explicit requestId on the first attempt so a retry can reuse it:

```bash
# first attempt — generate the id yourself and keep it
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call objects.update \
  '{"objectId":"<model:...>","props":{"position":{"x":1,"y":0,"z":0}},"expectedRevision":<revision>}' \
  --request-id 7f3c1a2e-4d5b-4c6a-9e8f-1a2b3c4d5e6f

# transport failure -> retry the exact same call with the same requestId
node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call objects.update \
  '{"objectId":"<model:...>","props":{"position":{"x":1,"y":0,"z":0}},"expectedRevision":<revision>}' \
  --request-id 7f3c1a2e-4d5b-4c6a-9e8f-1a2b3c4d5e6f
```

The bridge deduplicates by requestId: the retry returns the original result instead of applying the write twice. Never generate a fresh requestId for a retry — that is a new write. If the first attempt got a definitive domain answer (a non-`retryable` error), do not retry at all; handle the error per [errors.md](errors.md).

## 7. Animation strips

Use `animationStrips.createTrack` with the model ID and `kind: "bone"` or `"object"`. For `animationStrips.insert`, use the returned track ID and a same-rig animation `assetId` on a bone track. On an object track, supply an `objectChannels` array of transform channels instead. Send `startMs`, `sourceInMs`, `sourceOutMs`, and optional `repeat`. Resolve strip IDs and verify effects with `animationStrips.list`. Use `updateTiming` for trim or scene-time moves and `moveToTrack` for moves between tracks of the same kind. Removing a track removes its strips.

In Studio, select a model and choose **Add clip** from its context menu. Choosing an action in the library inserts a clip at the playhead, snapped to the timeline grid. To choose a track and customize timing, use **Add track → Add bone action track**, then click the track's **Add clip** button. The dialog defaults to the playhead. Select the resulting clip to inspect its timing, and scrub inside the clip to verify playback.

The model row's **Add track** menu also includes the available animation track types and **Add path clip**. In the property timeline, right-click a folder row and choose **Remove from timeline** to remove its child property tracks while keeping their values at the current playhead.

## 8. Character paths

**Single path over HTTP.** Find the typed model and path IDs in the scene snapshot. Call `characterPaths.bind` with `{objectId, pathId}` and verify `characterPaths.get` reports `active`. The optional `orient` flag controls path-facing on humanoid models. Use `keyframes.set` on `["characterPathProgress"]` with time in seconds and a value from 0 to 100. Use `characterPaths.unbind` to detach while retaining the progress keyframes.

**Timed path clips in Studio.** Give the operator these steps when a model needs to travel along several paths.

1. Select the model, then choose **Add track → Add path clip** from its timeline row. For later clips, use **Add path clip** on the path track.
2. In the modal, choose **Scene path** and enter **Start (s)** and **Duration (s)**. Keep each clip within the sequence and schedule clips without overlaps. During a gap, the model holds the previous clip's endpoint until the next clip begins.
3. For humanoid models, set **Path orientation** on the model and choose the clip's **Orientation** in the modal. **Inherit model setting** displays the current default and uses it at playback. **Orient along path** makes that clip face along its path. **Use model rotation** uses the model's own rotation for that clip. For example, set clip A to follow its path and clip B to use model rotation.
4. Scrub inside both clips and across the gap to verify the motion. Double-click a clip to reopen its settings.

Path clips take precedence over the single-path binding during playback. The HTTP schema exposes `characterPaths.get`, `characterPaths.bind`, and `characterPaths.unbind` for the single-path binding. `characterPathClips` is owned by the Studio path track editor. Use the path clip modal for edits, including orientation overrides.

## 9. Fullbody IK

Call `poses.session.start` with the model ID, then `poses.session.listIkPoints` with `{}`. Use a returned `pointId` and supply a world-space `position`, a `quaternion` for points with `canRotate: true`, or both. Read the solved point returned by `poses.session.setIkTarget`. Call `poses.session.commit` to save the pose or `poses.session.cancel` to discard the preview.

## 10. Manga viewport

Call `view.setRendering` with any settings to change, for example `{"mode":"line","castShadow":true,"shadingPreset":"medium","characterNamesVisible":true}`. Verify the complete state with `view.getRendering`. Use `mode: "original"` to restore standard rendering. These are viewport session settings. Use `exports.captureStill` or `exports.startVideo` for a separate export with its own parameters.

## 11. Lock camera to view

Run `scene.getSnapshot` and set `CAMERA_ID` to the requested camera's typed object ID. Read `view.getState` first so you can restore the previous view. For preview only, stop after `view.setShotView`. The legacy `view.setPipVisible` controls the same view.

```sh
scene() { node .claude/skills/camera-studio-agent/scripts/scene-api.mjs call "$@"; }
scene view.getState '{}'
camera=$(node -p 'JSON.stringify({objectId:process.argv[1]})' "$CAMERA_ID")
scene cameras.setActive "$camera"
scene view.setShotView '{"on":true}'
scene view.setCameraLock '{"on":true}'
scene view.getState '{}'
```

Continue only when `shotView` and `cameraLocked` are true and `activeCameraKey` matches the key after `camera:`. Use an interactive viewport with a camera free of path control. Switching cameras, leaving camera view, or starting or ending Agent takeover releases the lock. During takeover, lock again through the API. User gestures remain disabled.

```sh
scene objects.get "$camera"
move=$(node -p 'JSON.stringify({objectId:process.argv[1],motion:"dolly",delta:0.5})' "$CAMERA_ID")
scene cameras.navigate "$move"
scene objects.get "$camera"
scene view.setCameraLock '{"on":false}'
scene view.setShotView '{"on":false}'
```

Each `cameras.navigate` call pauses playback and commits one undoable edit at the playhead. Animated channels receive keys there. Supply `expectedRevision` for guarded writes. Use `dolly` with signed `delta` in scene units (positive moves forward), `pan` with `deltaX` and `deltaY` in scene units (right and up), or `orbit` with `deltaTheta` and `deltaPhi` in radians (world Y and local X). An aim target keeps control of the camera's orientation. Unlocking preserves the edit. Restore the prior view when requested.
