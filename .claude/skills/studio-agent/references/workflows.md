# DreamBird Workbench Agent Workflows

End-to-end recipes over `scripts/scene-api.mjs`. Every example runs from the repository root; if your current directory differs, resolve the skill directory and use the script's absolute path.

General rules for every recipe:

- stdout is JSON only; a failure prints `{ok:false,error:{code,message,retryable,...}}` to stderr and exits non-zero. Check the exit code before parsing stdout.
- Placeholders like `<fileId>` come from earlier command output — never invent IDs. Typed scene IDs carry prefixes: `model:`, `camera:`, `anchor:`, `path:`.
- `accepted` is not success: job commands return `{jobId}` immediately. Always `wait` to a terminal state and then verify by reading.
- For mutations guarded by `expectedRevision`, start from the latest observed revision and update it after a successful write when one is returned. On `REVISION_CONFLICT`, re-read the target or scene and re-evaluate. Only send `expectedRevision` if the input schema lists it.
- Decide before writing: a static change is `objects.update`; animation over time is `keyframes.set`. Do not write keyframes for a value that never changes over time, and do not use `objects.update` to fake animation.

## 1. Import a GLB and place the model

Goal: upload a model file, import it into the asset library, place it in the scene, verify it is mounted.

Prerequisite reads: `health` (scene connected), then `scene.getSnapshot` for the current revision.

```bash
node .claude/skills/studio-agent/scripts/scene-api.mjs health
node .claude/skills/studio-agent/scripts/scene-api.mjs call scene.getSnapshot '{}'
```

Commands:

```bash
# 1. Upload the file -> {"fileId","fileName","mimeType","size"}
node .claude/skills/studio-agent/scripts/scene-api.mjs upload ./robot.glb --mime model/gltf-binary

# 2. Start the import job -> {"jobId"}
node .claude/skills/studio-agent/scripts/scene-api.mjs call assets.importModel \
  '{"file":{"fileId":"<fileId>","fileName":"robot.glb","mimeType":"model/gltf-binary"}}'

# 3. Wait for the terminal state; on success result.id is the asset entry id
node .claude/skills/studio-agent/scripts/scene-api.mjs wait <jobId> --timeout-ms 120000

# 4. Place the model (use the revision from your snapshot read)
node .claude/skills/studio-agent/scripts/scene-api.mjs call models.create \
  '{"assetId":"<assetId>","position":{"x":0,"y":0,"z":0},"expectedRevision":<revision>}'

# 5. Verify by reading back
node .claude/skills/studio-agent/scripts/scene-api.mjs call objects.get \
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
node .claude/skills/studio-agent/scripts/build-model.mjs \
  ./tree.json --out ./tree.args.json

# 2. Save the fixed meshes of one object as an asset
node .claude/skills/studio-agent/scripts/scene-api.mjs call \
  assets.saveModel --args-file ./tree.args.json

# 3. Wait for the terminal state; the result id is the asset id
node .claude/skills/studio-agent/scripts/scene-api.mjs wait <jobId>

# 4. Place the model (use the revision from your snapshot read)
node .claude/skills/studio-agent/scripts/scene-api.mjs call models.create \
  '{"assetId":"<assetId>","position":{"x":0,"y":0,"z":0},"expectedRevision":<revision>}'

# 5. Verify by reading back
node .claude/skills/studio-agent/scripts/scene-api.mjs call objects.get \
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

Use a humanoid model and choose pose and gesture assets that match its rig. In Workbench, the model's **Default pose** button opens the pose picker modal. Default pose and hand gesture controls are available on humanoid models. Check the viewport after choosing a default pose.

Prerequisite reads:

```bash
# find the model's typed object id
node .claude/skills/studio-agent/scripts/scene-api.mjs call objects.list '{}'
# body poses and hand gestures are both pose-kind entries; pick by name
node .claude/skills/studio-agent/scripts/scene-api.mjs call assets.list '{"kind":"pose"}'
```

Commands (chain `expectedRevision` from each response):

```bash
node .claude/skills/studio-agent/scripts/scene-api.mjs call poses.apply \
  '{"objectId":"<model:...>","assetId":"<poseAssetId>","expectedRevision":<revision>}'

node .claude/skills/studio-agent/scripts/scene-api.mjs call poses.setGesture \
  '{"objectId":"<model:...>","side":"left","assetId":"<gestureAssetId>","expectedRevision":<revision>}'
```

Read the object back to confirm the saved pose and gesture values. Use [Animation strips](#7-animation-strips) to schedule an action over time.

Stop when: any call returns `OBJECT_NOT_FOUND` or `ASSET_NOT_FOUND` (re-list — state changed; do not reuse stale IDs); `INVALID_STATE` on `poses.setGesture` (the gesture property is already sequenced on the timeline — read the object before deciding how to proceed).

## 3. Camera bound to a preset path

Goal: create a camera, lay down a preset camera path, bind them, and sample the path.

Prerequisite reads: `scene.getSnapshot` (revision), `paths.listPresets` (valid preset ids — never guess one).

```bash
node .claude/skills/studio-agent/scripts/scene-api.mjs call scene.getSnapshot '{}'
node .claude/skills/studio-agent/scripts/scene-api.mjs call paths.listPresets '{}'
```

Commands:

```bash
# seed from the current director view, or pass an explicit transform instead
node .claude/skills/studio-agent/scripts/scene-api.mjs call cameras.create \
  '{"fromCurrentView":true,"expectedRevision":<revision>}'

node .claude/skills/studio-agent/scripts/scene-api.mjs call paths.createPreset \
  '{"preset":"<presetId>","at":{"x":0,"y":1.6,"z":0},"expectedRevision":<revision>}'

node .claude/skills/studio-agent/scripts/scene-api.mjs call cameras.bindPath \
  '{"objectId":"<camera:...>","pathId":"<path:...>","expectedRevision":<revision>}'

# verify: u is overall progress 0..1
node .claude/skills/studio-agent/scripts/scene-api.mjs call paths.sample \
  '{"pathId":"<path:...>","u":0.5}'
```

Verify that `paths.sample` returns a finite world-space `position`. Check the typed `pathId` and current settings with `cameras.getPath`.

Stop when: `paths.createPreset` returns `INVALID_ARGUMENT` (the preset id is unknown — re-run `paths.listPresets`); any `REVISION_CONFLICT` (re-read and retry with the fresh revision); `OBJECT_NOT_FOUND` on bind (re-list objects — the camera or path id is stale).

## 3a. Follow Path and point timing

Read `scene.getSnapshot` and `sequence.getState`. Reuse the requested camera or create one with `cameras.create`. Substitute the returned IDs and use the latest `revision` for each guarded write. The examples below use a scene at least one second long.

```bash
node .claude/skills/studio-agent/scripts/scene-api.mjs call paths.create '{"at":{"x":10,"y":0,"z":0},"points":[{"x":0,"y":0,"z":0},{"x":4,"y":0,"z":0}]}'
node .claude/skills/studio-agent/scripts/scene-api.mjs call paths.insertPoint '{"pathId":"<path:...>","pointKey":"<first pointKey>"}'
node .claude/skills/studio-agent/scripts/scene-api.mjs call paths.updatePoint '{"pathId":"<path:...>","pointKey":"<inserted pointKey>","handleType":"free","handles":{"side":"right","offset":{"x":0.5,"y":0,"z":0}},"tilt":15}'
node .claude/skills/studio-agent/scripts/scene-api.mjs call paths.setClosed '{"pathId":"<path:...>","closed":true}'
node .claude/skills/studio-agent/scripts/scene-api.mjs call paths.setPointTiming '{"pathId":"<path:...>","pointKey":"<inserted pointKey>","u":0.4}'
node .claude/skills/studio-agent/scripts/scene-api.mjs call paths.get '{"pathId":"<path:...>"}'
node .claude/skills/studio-agent/scripts/scene-api.mjs call paths.sample '{"pathId":"<path:...>","u":0.4}'
```

- `at` is the path origin in world space. Point positions are local. Handle offsets are relative to the point. `paths.sample` returns a world position. The example reaches x = 12 at the inserted point.
- After `paths.create` or `paths.createPreset` commits, poll `objects.get` with `{"objectId":"<path:...>"}` until `mounted` is true before reading or editing points. Keep the returned path ID and issue the create command only once.
- For a blank path, call `paths.create` with `{}`. Supply a local `position` on the first `paths.addPoint`. Use `paths.insertPoint` to subdivide the segment after a point. On a closed path the final segment returns to the first point. Deleting the last remaining point deletes the path.
- Use the order and `pointKey` values from `paths.get`. The handle modes are `auto`, `aligned`, `free` and `vector`. Check the resulting offsets and tilt in degrees. To show a point in the inspector, call `paths.session.startEditing` and `paths.session.selectPoint` with the same `pathId`, then `paths.session.exitEditing` when finished. `ui.setGizmoMode` supports `select` for direct dragging and `translate` for axes.
- `timing` is `fixed` at the start and at an open path's end. Editable points use `auto` for arc length or `explicit` for a specified progress. Pass `u: null` to restore automatic timing. Read back the effective `u` after edits because neighboring points constrain it.

For independent camera movement, set `progressMode` to `independent`. Progress and influence range from 0 to 1. Offset ranges from −1 to 1. The example samples 0.3 + 0.1 at full weight.

```bash
node .claude/skills/studio-agent/scripts/scene-api.mjs call cameras.bindPath '{"objectId":"<camera:...>","pathId":"<path:...>","progressMode":"independent","progress":0.3,"offset":0.1,"influence":1,"orient":true,"tilt":false,"roll":10}'
node .claude/skills/studio-agent/scripts/scene-api.mjs call cameras.getPath '{"objectId":"<camera:...>"}'
```

For shared movement, set `progressMode` to `shared` and key the path's `["progress"]`. To pin a control point at the playhead, use `sequence.getState.position` in seconds as `at` and the point's effective `u` as `value`. The example pins the inserted point at one second. For an independent camera, key `["pathProgress"]` on the camera instead. Subtract its offset when targeting a specific point. Inspect existing keys with `keyframes.list` first.

```bash
node .claude/skills/studio-agent/scripts/scene-api.mjs call cameras.bindPath '{"objectId":"<camera:...>","pathId":"<path:...>","progressMode":"shared","offset":0}'
node .claude/skills/studio-agent/scripts/scene-api.mjs call keyframes.set '{"objectId":"<path:...>","propPath":["progress"],"at":1,"value":0.4}'
node .claude/skills/studio-agent/scripts/scene-api.mjs call sequence.seek '{"position":1}'
node .claude/skills/studio-agent/scripts/scene-api.mjs call cameras.getPath '{"objectId":"<camera:...>"}'
```

Omitted binding options keep their values. `cameras.getPath.progress` reports the independent value. Read `paths.get.progress` for the shared value. Open paths clamp progress and closed paths wrap after the offset. `orient` follows the tangent, `tilt` follows path tilt, and `roll` adds degrees. An aim target takes priority over the tangent. Check `status` and `position` after seeking. A bound empty path or zero influence leaves the manual camera in control and omits the driven position. To release the camera, call `cameras.unbindPath` with its `objectId`.

## 4. Sequence length and keyframes

Goal: set the sequence length, write two keyframes on a model's x position, seek, and verify.

Reminder: this recipe is for values that change over time. For a one-off static change use `objects.update` instead — writing keyframes for static values pollutes the timeline.

Prerequisite reads: `sequence.getState` (current length/position), `scene.getSnapshot` (revision), `objects.get` on the target (current prop values).

```bash
node .claude/skills/studio-agent/scripts/scene-api.mjs call sequence.getState '{}'
node .claude/skills/studio-agent/scripts/scene-api.mjs call objects.get '{"objectId":"<model:...>"}'
```

Commands:

```bash
node .claude/skills/studio-agent/scripts/scene-api.mjs call sequence.setLength \
  '{"length":10,"expectedRevision":<revision>}'

# propPath addresses a simple leaf prop, segment by segment
node .claude/skills/studio-agent/scripts/scene-api.mjs call keyframes.set \
  '{"objectId":"<model:...>","propPath":["position","x"],"at":2,"value":5,"expectedRevision":<revision>}'

node .claude/skills/studio-agent/scripts/scene-api.mjs call keyframes.set \
  '{"objectId":"<model:...>","propPath":["position","x"],"at":6,"value":-5,"expectedRevision":<revision>}'

node .claude/skills/studio-agent/scripts/scene-api.mjs call sequence.seek '{"position":2}'
```

Verify:

```bash
node .claude/skills/studio-agent/scripts/scene-api.mjs call keyframes.list \
  '{"objectId":"<model:...>","propPath":["position","x"]}'
node .claude/skills/studio-agent/scripts/scene-api.mjs call objects.get '{"objectId":"<model:...>"}'
```

`keyframes.list` shows both frames at positions 2 and 6; after the seek, `objects.get` shows the evaluated `position.x` at the playhead.

Stop when: `keyframes.set` returns `INVALID_ARGUMENT` (the propPath is not a simple leaf — check the object's props and address one scalar leaf per call); `OBJECT_NOT_FOUND` (re-list); `REVISION_CONFLICT` (re-read, retry).

## 4a. Timeline view

Read `sequence.getView` before changing the display. `mode` accepts `timeline`, `keyframes` or `curves`. Curve mode needs an expanded timeline with a numeric track. Use `onlySelected` to filter tracks, `showMarkers` to toggle markers, and `useTimecode: false` for frame numbers. These settings leave the playhead and key times unchanged.

```bash
node .claude/skills/studio-agent/scripts/scene-api.mjs call sequence.getView '{}'
node .claude/skills/studio-agent/scripts/scene-api.mjs call sequence.setView '{"mode":"keyframes","useTimecode":false,"showMarkers":false,"onlySelected":false}'
node .claude/skills/studio-agent/scripts/scene-api.mjs call sequence.frameView '{"target":"all"}'
```

When `expanded` is true, frame visible keys with `all`, the full sequence with `scene`, or center the playhead with `playhead`. Check the returned `start` and `end` in seconds. Restore the original mode and flags after temporary inspection.

## 5. Export video and download the result

Goal: render the sequence from a camera and save the file locally.

Prerequisite reads: confirm the camera exists (`objects.list`) and make it active (or pass `cameraId` explicitly).

```bash
node .claude/skills/studio-agent/scripts/scene-api.mjs call cameras.setActive \
  '{"objectId":"<camera:...>"}'
```

Commands:

```bash
# starts a job -> {"jobId"}
node .claude/skills/studio-agent/scripts/scene-api.mjs call exports.startVideo \
  '{"cameraId":"<camera:...>"}'

# rendering takes time — give wait a generous timeout
node .claude/skills/studio-agent/scripts/scene-api.mjs wait <jobId> --timeout-ms 600000

# on success the job result carries {"fileId","fileName","mimeType","size"}
node .claude/skills/studio-agent/scripts/scene-api.mjs download <fileId> ./scene-export.mp4
```

For still images and videos, check the optional `result.warnings` on successful jobs. Report the affected `objectId`, `stripId` and diagnostic code when the renderer used a fallback.

Verify: `download` prints `{fileId, output, size}` and the local file's `size` equals the job result's `size`.

Stop when: `exports.startVideo` returns `CAPABILITY_UNAVAILABLE` (the host cannot encode — report to the user; do not retry); the job ends `failed` or `cancelled` (read the job `error`, then stop); `download` exits with `FILE_EXISTS` (client-side safeguard — pick another output name, or pass `--force` only when overwriting is intended); `FILE_NOT_FOUND` on download (the bridge-side temp file expired — re-export).

## 6. Revision conflicts and safe retries

Goal: recover from a lost update race and from an uncertain transport failure, without corrupting state.

### 6a. expectedRevision conflict

```bash
# you read revision 12, someone else writes first, your write loses the race
node .claude/skills/studio-agent/scripts/scene-api.mjs call objects.update \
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
node .claude/skills/studio-agent/scripts/scene-api.mjs call objects.update \
  '{"objectId":"<model:...>","props":{"position":{"x":1,"y":0,"z":0}},"expectedRevision":<revision>}' \
  --request-id 7f3c1a2e-4d5b-4c6a-9e8f-1a2b3c4d5e6f

# transport failure -> retry the exact same call with the same requestId
node .claude/skills/studio-agent/scripts/scene-api.mjs call objects.update \
  '{"objectId":"<model:...>","props":{"position":{"x":1,"y":0,"z":0}},"expectedRevision":<revision>}' \
  --request-id 7f3c1a2e-4d5b-4c6a-9e8f-1a2b3c4d5e6f
```

The bridge deduplicates writes by requestId and command/argument fingerprint within one bridge process and active scene session. While the entry is cached, a replay returns the original success or failure without executing the command again. The bridge retains up to 1,000 entries by default. Reusing an ID with different arguments returns `INVALID_STATE`. Queries bypass this cache. A new scene session resets it, so inspect current state instead of replaying a write from an earlier session. Never generate a fresh requestId for an unresolved write. For a definitive domain failure, follow [errors.md](errors.md).

## 7. Animation strips

Read `sequence.getState`, `animationStrips.list` for the model, and `assets.list` with `{"kind":"animation"}`. Match the model rig. Asset `duration` is in seconds. A missing or zero duration is resolved from the asset on insertion. Replace placeholders below with IDs from those reads. Use the current `expectedRevision` on project writes when coordinating with another editor.

```bash
node .claude/skills/studio-agent/scripts/scene-api.mjs call animationStrips.insert '{"objectId":"<model:...>","assetId":"<animation asset ID>","startMs":0,"repeat":2}'
node .claude/skills/studio-agent/scripts/scene-api.mjs call animationStrips.insert '{"objectId":"<model:...>","objectChannels":["quaternion"],"startMs":0,"sourceOutMs":1000}'
node .claude/skills/studio-agent/scripts/scene-api.mjs call animationStrips.list '{"objectId":"<model:...>","includeRootMotionInfo":true}'
node .claude/skills/studio-agent/scripts/scene-api.mjs call animationStrips.inspectRootMotion '{"objectId":"<model:...>","stripId":"<bone strip ID>","timeMs":500}'
node .claude/skills/studio-agent/scripts/scene-api.mjs call animationStrips.setRootMotion '{"objectId":"<model:...>","stripId":"<bone strip ID>","rootMotion":{"mode":"auto","synchronization":"distance","footPlacement":{"mode":"lock","surface":"scene","strength":0.8}}}'
```

- Bone tracks can overlap across tracks; later tracks are layered on top. Same-track overlaps are rejected. Track influence, mute, solo and replace/additive blending control the layer; strip influence and blend-in/out control its envelope. Influence ranges from 0 to 1. Additive motion is relative to `sourceInMs`. For a crossfade, overlap a strip on another track and set its blend-in. Object tracks do not support these blend settings. Use `animationStrips.setTrackBlend` and `animationStrips.setStripBlend` with partial patches, then inspect `animationStrips.list`. Bone insertion also accepts `trackBlend` and `stripBlend`; `trackBlend` creates a new layer and cannot be combined with `trackId`.
- Check the optional `motionSummary` on animation entries from `assets.list` or `assets.get`. Both commands use available metadata without downloading clips. Select `status: "ready"` and `horizontal: true` to include travel in compound actions. Missing metadata or unknown units leave motion undecided. Source `distance` measures horizontal travel in meters. A round trip can have zero net `displacement`.
- Inspect a skeletal strip at a nonnegative scene time in milliseconds. This query leaves the playhead and history unchanged. Check `active` before interpreting `controls.x`, `y`, `z` and `yaw`. Each array can contain multiple sources when a path has partial influence. Compare `settings.synchronization` with the effective `synchronization`. Retry `loading` with a fresh request ID. For `unavailable`, check `diagnostics[].code` and `action`.
- For `ROOT_UNRESOLVED`, check the root override against `boneNames`. For `PATH_MISSING`, verify the binding. For `NO_STRIDE`, use manual timing. A `GROUND_MISSED` warning is available only for the matching rendered contact sample. Preserve unrelated fields from `settings` before replacing the full configuration. After a write, inspect the same time again. On `REVISION_CONFLICT`, read the current revision and settings before retrying.
- New skeletal strips default to `{"mode":"auto"}`. An older strip without `rootMotion` plays the original motion. Supply `rootMotion` on skeletal insert or replace the entire setting with `setRootMotion`. Use `inPlace` to remove travel, `apply` to move the character, or `original` to keep the source untouched. Object transform strips reject this setting.
- Read `tracks[].strips[].rootMotionInfo` with `includeRootMotionInfo: true` to check the detected `boneName`, motion `kind`, single-cycle `distance` and average `speed`. Analysis may be absent until the asset loads or when no root can be identified. Set `rootBone` to override detection. For a path, choose `synchronization: "speed"` for average speed or `"distance"` for cumulative travel. The default `"manual"` follows strip timing.
- For a bone strip supply `assetId`. The source range defaults to the full action. For an object strip supply a nonempty subset of `position`, `quaternion` and `scale` in `objectChannels`, plus `sourceOutMs`. Its source starts at zero by default. Selecting channels creates the strip. To animate an object's own properties over time use [keyframes](#4-sequence-length-and-keyframes).
- Foot placement is off by default. Set `rootMotion.footPlacement.mode` to `ground` for contact height and orientation or `lock` to pin the horizontal contact point as well. Use `off` or omit `footPlacement` when root motion is `original`. For a flat floor, use the default `surface: "plane"` and `groundHeight: 0` in meters. For uneven surfaces, use `"scene"`. To follow a moving platform during foot contact, set `footPlacement` to `{"mode":"lock","surface":"scene","lockSpace":"surface"}`. The default `"world"` keeps the horizontal contact fixed in world coordinates. Animate the character separately for long rides so the platform stays within reach. Defaults are `strength: 1`, `maxPelvisOffset: 0.15` meters and `blendMs: 60`. Check `rootMotionInfo.footPlacement` for `leftContacts` and `rightContacts` when available.
- Omit `trackId` to reuse the first available track of the same kind or create one in the same undo step. To choose a track explicitly, use an ID from `list` or `createTrack` with kind `bone` or `object`. Verify the returned `trackId`, `stripId`, `startMs` and `endMs`.
- The end is `startMs + (sourceOutMs - sourceInMs) * repeat`. Repeat is a positive integer and defaults to one on insert. For `updateTiming` pass the model ID, strip ID and all three time fields. Omit `repeat` to preserve it. `moveToTrack` retains timing and requires the same track kind. `removeTrack` deletes every strip on that track.
- Adjacent ranges may touch. Overlaps within a track or on the same channel across tracks are rejected. All bone strips share one channel. On conflict read the tracks again and adjust the timing or channels. Keep the end inside the sequence.
- Workbench's **Add** menu offers **Add action strip**, **Add transform strip** and **Add path clip**. Selecting an action from the library places it at the snapped playhead. The bone track's **Add action strip** button opens a searchable picker with animation pack filters and a timing form. Selecting a strip displays its properties in the sidebar. **Clear property animation** on a property group removes its child tracks and retains the evaluated values at the playhead. Use the API commands above for automation.

Bone strip `stripBlend` on `animationStrips.insert` and patches to `animationStrips.setStripBlend` accept `mask` and `autoCrossfade`. Preset masks are `full`, `upper_body`, `lower_body`, `head`, `left_arm`, `right_arm`, `arms`, `left_hand`, `right_hand`, `left_leg`, and `right_leg`. A custom mask is `{weights: {boneName: 0.7}}` using exact bone names; unspecified bones have zero weight. Absent masks default to full and weights range from 0 to 1. Set `autoCrossfade: true` on the higher, later track to fade across staggered overlaps; nested or coincident strips retain manual fades. It defaults to false.

`animationStrips.moveToTrack` accepts optional `startMs` to move and retime the strip in one transaction.

## 7a. Action keyframes

Batch action edits use `actions.moveKeyframes`, `duplicateKeyframes`, `scaleKeyframes`, `copyKeyframes`, and `deleteKeyframes` with `keys: [{channel: {kind: "position"}, timeMs: 50}]`. Move and duplicate take `deltaMs`; scale takes `factor` and `pivotMs`; copy takes `toTimeMs` anchored at the earliest selected key. Optional `snapToFrame` defaults to false. Use `actions.setKeyComponent` to edit a component value and `actions.setComponentCurve` for `linear`, `hold`, or `bezier` interpolation, or `null` to reset. Bezier handles `[x1,y1,x2,y2]` use normalized x and y offsets from the endpoint values. `actions.get` returns `componentCurves`.

Use the model ID and strip ID from `animationStrips.list`. Call `actions.get` without a channel to discover `availableChannels`, saved channels, the source duration and shared references. Request one channel to read its keys, including the original keys for an unedited bone. Add `timeMs` to sample the transform without moving the scene playhead.

Times are local source milliseconds from 0 through `durationMs`. A strip starting at 2000 ms with `sourceInMs: 100` displays source time 350 ms at scene time 2250 ms on its first pass. Each repeat uses the same keys. Only the range between the strip's in and out points plays.

For a strip with a scale channel and at least 1000 ms of source duration, run the following commands with the actual IDs.

```bash
node .claude/skills/studio-agent/scripts/scene-api.mjs call actions.get '{"objectId":"<model:...>","stripId":"<strip ID>"}'
node .claude/skills/studio-agent/scripts/scene-api.mjs call actions.setKeyframe '{"objectId":"<model:...>","stripId":"<strip ID>","channel":{"kind":"scale"},"timeMs":0,"value":{"x":1,"y":1,"z":1}}'
node .claude/skills/studio-agent/scripts/scene-api.mjs call actions.setKeyframe '{"objectId":"<model:...>","stripId":"<strip ID>","channel":{"kind":"scale"},"timeMs":1000,"value":{"x":2,"y":2,"z":2}}'
node .claude/skills/studio-agent/scripts/scene-api.mjs call actions.get '{"objectId":"<model:...>","stripId":"<strip ID>","channel":{"kind":"scale"},"timeMs":500}'
```

The midpoint sample should be 1.5 on each axis. Position and scale take `{x,y,z}`. Supply a nonzero `{x,y,z,w}` quaternion for rotation. For `{"kind":"bone","boneName":"<name from availableChannels>"}`, read the sample, adjust it and send the full `{position,quaternion,scale}` transform. Quaternions are normalized on write.

Use `actions.duplicateKeyframe` to copy a key to an unoccupied `toTimeMs`. Use `actions.setInterpolation` with `linear`, `hold`, or `bezier` for the outgoing segment; Bézier handles are `[x1,y1,x2,y2]` with x coordinates in 0–1 and finite y coordinates; handles are only allowed for Bézier. `actions.get` returns interpolation and handles when present.

Setting an existing time replaces that key. To move a key, pass its `timeMs` and an unoccupied `toTimeMs` to `actions.moveKeyframe`. To delete it, pass its `timeMs` to `actions.deleteKeyframe`. Both require the same model, strip and channel. Keep at least one key in the channel. Check the result with `actions.get` after each edit. Each change supports `expectedRevision` and a single `history.undo`.

Edits preserve the library asset. By default a changed strip gets its own action when multiple strips reference the same `actionId` on this model. Check `referenceCount` and `canApplyToAll` before using `"scope":"all"` to change all those references. Strips using the same asset may have independent actions.

## 8. Character paths

For one full-length clip, call `characterPaths.bind` with `{objectId, pathId, orient}`. Read the clip ID with `characterPathClips.list`. Edit the complete `progressCurve` with `characterPathClips.update`. Use increasing local times from 0 to 1 and progress values from 0 to 100. Each key controls the following interval with `linear`, `hold`, or `bezier` interpolation. Optional handles are [incoming X, incoming Y, outgoing X, outgoing Y]. Verify the playhead result with `characterPaths.get`. Unbinding deletes the single clip and its keys. Use `history.undo` to restore it.

```bash
node .claude/skills/studio-agent/scripts/scene-api.mjs call characterPathClips.update '{"objectId":"<model:...>","clipId":"<clip ID>","progressCurve":[{"time":0,"value":0,"interpolation":"linear"},{"time":0.5,"value":75,"interpolation":"bezier"},{"time":1,"value":100,"interpolation":"linear"}]}'
```

`characterPaths.bind` also accepts `influence` from 0 to 1 and boolean `tilt`. Omitted options preserve existing settings. Check them with `characterPaths.get`.

For timed segments use typed model and path IDs from `scene.getSnapshot`, `paths.create` or `paths.createPreset`. The following four-second example holds the first endpoint for two seconds. Choose paths that join spatially if the movement must be continuous.

```bash
node .claude/skills/studio-agent/scripts/scene-api.mjs call characterPathClips.insert '{"objectId":"<model:...>","pathId":"<path:A>","startMs":0,"durationMs":1000,"orient":true}'
node .claude/skills/studio-agent/scripts/scene-api.mjs call characterPathClips.insert '{"objectId":"<model:...>","pathId":"<path:B>","startMs":3000,"durationMs":1000,"orient":false}'
node .claude/skills/studio-agent/scripts/scene-api.mjs call characterPathClips.list '{"objectId":"<model:...>"}'
node .claude/skills/studio-agent/scripts/scene-api.mjs call characterPathClips.update '{"objectId":"<model:...>","clipId":"<second clip ID>","orient":null}'
```

Use `true` for tangent orientation on a supported humanoid, `false` to use the model rotation, and `null` to inherit its setting. On update omitted fields keep their values. A change to `startMs` alone keeps the duration. A deleted path returns `pathId: null` even if its name is reused. Select a replacement with `update` and an explicit `pathId`, or call `characterPathClips.remove` with the model and clip IDs.

On a track with multiple clips use the clip commands for all edits. Keep durations positive and intervals disjoint and within the sequence. Read back `characterPathClips.list` and check the start, gap and final movement. Use the dedicated commands for both kinds of clips. The underlying serialized fields are protected.

## 8a. Storyboard timing and lenses

1. Read `sequence.getState` for `fps`, `currentFrame`, `totalFrames`, `position` and `length`. Frame numbers start at zero. For a source frame index N use `N / sourceFps` seconds or `N * 1000 / sourceFps` milliseconds. Convert one-based storyboard frames to zero-based indices first. Compute adjacent boundaries from absolute frame indices to avoid accumulated rounding. Extend the sequence with `sequence.setLength` if the requested shot needs it.
2. Resolve the camera ID and inspect `objects.get`. Convert a storyboard lens such as `50 mm` to the number `50`. Set the static camera parameters together.

```bash
node .claude/skills/studio-agent/scripts/scene-api.mjs call objects.update '{"objectId":"<camera:...>","props":{"sensorFit":"HORIZONTAL","focalLength":50,"sensorWidth":36,"sensorHeight":24,"near":0.1,"far":100,"zoom":1}}'
node .claude/skills/studio-agent/scripts/scene-api.mjs call objects.get '{"objectId":"<camera:...>"}'
```

   Focal length and sensor dimensions use millimetres with a minimum of 1. `HORIZONTAL` uses sensor width and `VERTICAL` uses height. `AUTO` fits the width value to the longer image dimension. `FOV` uses the vertical `fov` in degrees and ignores physical lens settings. Keep `0 < near < far` in scene units. Zoom above 1 narrows the view. For an animated focal length insert `keyframes.set` values at `["focalLength"]` in a physical fit mode.
3. Place compatible actions and timed paths as in sections 7 and 8. Use `keyframes.set` for individual animated properties. Read the tracks and clips back before previewing.
4. Use `sequence.seekFrame` with a nonnegative integer `frame` on the project grid, or `sequence.seek` with `position` in seconds for source times between project frames. Both pause playback. The sequence endpoint is reachable and later times clamp to it. For a 30 fps, four-second shot, inspect frames 0, 30, 90 and 119. Verify the returned position, camera properties and a still from the chosen camera at the same time using `exports.captureStill` with `cameraId` and `timeMs`. Wait for the job before inspecting the result.

## 9. Fullbody IK

Call `poses.session.start` with the model ID, then `poses.session.listIkPoints` with `{}`. Use a returned `pointId` and supply a world-space `position`, a `quaternion` for points with `canRotate: true`, or both. Read the solved point returned by `poses.session.setIkTarget`. Use `poses.session.getSettings` and `poses.session.setSettings` to inspect or change `mode` (`local`, `fullbody`, `fk`) and `limits`. For FK, discover joint IDs with `poses.session.listFkJoints`, then call `poses.session.setFkRotation` with a local absolute quaternion. The rotation is normalized and switches to FK; an IK target uses `mode: "fullbody"` by default, or accepts `mode: "local"`. `maxAngle` is degrees from rest. Use `poses.session.mirror` with `swap`, `leftToRight`, or `rightToLeft`. Call `poses.session.commit` to save the pose or `poses.session.cancel` to discard the preview.

## 10. Manga viewport

Call `view.setRendering` with any settings to change, for example `{"mode":"line","castShadow":true,"shadingPreset":"medium","characterNamesVisible":true}`. Verify the complete state with `view.getRendering`. Use `mode: "original"` to restore standard rendering. These are viewport session settings. Use `exports.captureStill` or `exports.startVideo` for a separate export with its own parameters.

## 11. Lock camera to view

Run `scene.getSnapshot` and set `CAMERA_ID` to the requested camera's typed object ID. Read `view.getState` first so you can restore the previous view. For preview only, stop after `view.setShotView`. The legacy `view.setPipVisible` controls the same view.

```sh
scene() { node .claude/skills/studio-agent/scripts/scene-api.mjs call "$@"; }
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

## Scene Pipe

On hosts advertising `context.inspect`, check the editor before a context-dependent edit.

```bash
node .claude/skills/studio-agent/scripts/scene-api.mjs call context.inspect '{}'
```

Read `mode`, `region`, `selectionCount`, `operators`, `tool` and `busy`. If the task requires one selected object with movement available, put `require_context(mode="object", selectionCount=1, operator="transform.move", region="viewport")` first in the file. Include only the conditions the task needs. The operator check never runs a tool. Resolve object IDs with `selection.get` and `scene.getSnapshot` before using `object(...)`. A selection count cannot establish identity.

Use the CLI with a UTF-8 script file or `-` for stdin. Confirm the scene, asset IDs, rig compatibility and timeline length first. For the example below, supply the actual revision returned by validation in `$revision`.

```bash
node .claude/skills/studio-agent/scripts/scene-api.mjs pipe validate walk.pipe
node .claude/skills/studio-agent/scripts/scene-api.mjs pipe execute walk.pipe --revision "$revision" --request-id "$requestId"
```

```pipe
actor = model("Male")
route = path([(-1,0,0), (0,0,0.4), (1,0,0)])
actor | animate("Mixamo Locomotion - Walking", repeat=2)
  | follow(route, orient=true) | root_motion("auto")
shot = camera() | position(-0.9,0.14,1.58) | rotate(24.64,0,-6.88) | fov(82)
  | keyframe("position.x",0,-0.9) | keyframe("position.x",2.067,0.9)
  | linear("position.x") | active()
still(at=1)
```

Times use seconds, angles use degrees and positions use Y-up meters. Prefer exact asset IDs to ambiguous names. Use `object("model:…")` with a real ID for an existing object. Use `solid("result = box(1,2,3)") | material("#2288cc")` on the right of an assignment for a new native model. For glass use `material("#e1f6ff", roughness=0.06, metalness=0, opacity=1, transmission=0.96, ior=1.52)`. Only geometry recipes belong in modeling modifiers.

Validation checks the entire script and resolves assets without writes. Execution rechecks the script, then commits individual commands. On failure read `details.completed`, `line`, `command`, `objects`, `stripIds`, `clipIds` and the current snapshot before resuming. Avoid replaying completed mutations. Verify each exported `jobIds` entry with `wait`. A final `play()` waits for playback to stop. For long sequences, finish the script with scene edits and control playback separately.

## Workbench edits and gesture ownership

Read the current context before a write. The editor can stay in a mode across multiple history entries. For example, the user can rotate a joint, undo one rotation, and remain in pose mode.

```sh
node .claude/skills/studio-agent/scripts/scene-api.mjs call pipe.validate '{"script":"inspect_context()"}'
```

- Check `context.busy` and `context.tool`. During viewport bone picking, the tool is `animation.mask.pick`. Wait for the user to finish, then read the selection and revision again. A user can switch tools without changing the document revision.
- For action edits use the narrowest scope, normally the current strip. A completed key move or tangent drag is already in project history. Do not replay an edit to save it. A keyless pose adjustment on an animated character must be keyed for playback.
- Agent pose sessions still support explicit commit and cancel. Do not take ownership of another session or discard a user's adjustment.
- F9 adjusts the last supported modeling operation in the UI. For automation read the current modeling state and target the existing step by ID. Adding a second step can compound the effect.

## Motion editing

Use `scene.getSnapshot` to resolve a mounted model and `animationStrips.list` to resolve source strips. Every `motion.*` command takes the typed `objectId` and returns `{revision, data}`. For project changes pass the latest `expectedRevision`. Session commands and queries omit it. Scene Pipe takes the bound model on the left and named options on the right. The results appear in `motion[]` in execution order. Validate the entire script before execution. Execution checks loaded clips, bone chains and existing keys. Inspect the result for reachability.

| Agent command | Scene Pipe | Purpose |
| --- | --- | --- |
| `motion.status` | `pose_status()` | Inspect the session Auto Key flag and pending pose positions in seconds. |
| `motion.autoKey` | `auto_key(action="enable")` | Enable or disable Auto Key for live pose gestures across the session. Use `action="jump", position=1` for a reported pending position. |
| `motion.pending` | `pending_poses(action="keyAll")` | Commit all pending poses of this character in one undo step. Use `discard` only on explicit request. |
| `motion.contacts` | `list_contacts()` | Read world and target-relative contact intervals. |
| `motion.contact` | `ik_contact(action="add", limb="leftHand", startMs=250, endMs=900, fadeMs=100)` | Pin a hand or foot. Omit the point to capture the current effector. Remove with `action="remove", contactId="..."`. |
| `motion.align` | `match_motion(fromStripId="...", toStripId="...", blendMs=150, phaseWindowMs=350)` | Match two loaded full-body replace strips with a common root. Check the returned timing, root offset, phase and matched feet. |
| `motion.trajectory` | `motion_path()` | Sample the object's local position tracks and discover keyed axes. |
| `motion.pathDisplay` | `display_path(action="select", position=1)` | Show, hide or select an existing position key in the viewport. |
| `motion.movePoint` | `move_path_key(position=1, x=1.5)` | Edit only axes already keyed at that second. JS and HTTP use `value: {x: 1.5}`. Pipe also accepts a full `value=[1,2,3]` for XYZ keys. |
| `motion.bake` | `bake_motion(fps=24)` | Bake the full sequence into editable object and optional skeleton strips. Use the sheet rate by default. |
| `motion.refine` | `refine_action(stripId="...", operation="simplify", tolerance=0.01)` | Refine the active source range. An optional `boneName` targets one bone. Otherwise the operation uses edited channels. |

A contact uses the half-open interval `[startMs,endMs)`. Supported limbs are `leftHand`, `rightHand`, `leftFoot` and `rightFoot`. Keep weight in [0,1], fades within half the interval and intervals on each limb disjoint. Supply a model ID in `targetId` or a previously bound model variable in Pipe to use a target-local point. Without a target the point is in world space. Missing targets suspend the constraint. Unreachable contacts can leave a residual gap.

Run [the curved walk example](../../../../examples/pipe/contact-walk.pipe) in a fresh Playground with the included animation assets. Check the hand contact before baking. The clip matcher can move and trim the incoming strip, including its repeated cycles. Support matching depends on detectable foot contacts. Check both sides of the transition.

Before baking, pause, close the action editor, wait for assets, and check pending poses. Unkeyed adjustments are paused previews. They do not contribute to the bake or video. Bake at 1–240 fps up to 250,000 keys. The original inputs remain in the project and baked strips take precedence. Undo or remove the existing baked strips before rebaking. Inspect the returned `data.stripIds` via `actions.get`. Use `simplify` with a tolerance in channel units or radians, `smooth` with strength 0–1, `remap` with a positive exponent, or `loop` to match the final value to the start. Check foot contacts again after smoothing or reduction.
