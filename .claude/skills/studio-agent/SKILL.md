---
name: studio-agent
description: Use when an agent needs to inspect or operate a DreamBird Workbench scene through the shared collaboration SDK or its HTTP API, including editable mesh topology, Geometry Pipe and scene Pipe scripts, viewport picking and multi-selection, snapping, editable primitives on workplanes, keyframe curves, transform strips, models, procedural low/mid-poly models, assets, poses, gestures, animation strips, timed character path clips, custom Bézier paths, camera Follow Path constraints, timeline views, camera lenses, frame-accurate storyboard timing, pose auto-keying, IK contacts, motion paths, animation baking, strip matching, key refinement, Fullbody IK, manga viewport, camera view, locking a camera to the view, camera navigation, sequence keyframes, and exports.
---

# DreamBird Workbench Agent

## Shared scenes with protocol 4

Use the collaboration endpoint and delegated credential supplied by the host.
Keep the credential out of outputs and logs. Each Agent uses its own credential
and session. Use only the host-approved scene and operation scope. Send shared
writes through the collaboration SDK.

```js
import {
  createHeadlessSession,
  sharedHttp,
} from '@dreamerbird/workbench/collaboration'

const agent = createHeadlessSession({
  transport: sharedHttp(
    process.env.DREAMBIRD_SCENE_URL,
    process.env.DREAMBIRD_SCENE_TOKEN,
    process.env.DREAMBIRD_SCENE_CLIENT_ID,
    3000,
  ),
})
function requireSuccess(result) {
  if (result.ok) return result
  const actions = {
    LOCKED: 'inspect',
    CONFLICT: 'observe',
    EXPIRED: 'acquire',
    UNKNOWN: 'recover',
    OFFLINE: 'reconnect',
    DENIED: 'contactHost',
    DISABLED: 'join',
    INVALID: 'preflight',
    BOUNDARY: 'stop',
  }
  const failure = {
    ...result,
    nextAction: result.nextAction ?? actions[result.code],
  }
  throw Object.assign(new Error(result.message), {failure})
}

try {
  requireSuccess(await agent.join())
  const seen = requireSuccess(await agent.observe())
  const target = seen.targets.find((item) => item.uid === 'box-c')
  if (!target?.operations.includes('position'))
    requireSuccess({
      ok: false,
      code: 'INVALID',
      message: 'Target unavailable',
      nextAction: 'observe',
    })
  const edit = {
    uid: target.uid,
    source: 'target | position(0.75, 1.8, 0)',
  }
  requireSuccess(await agent.preflight([edit], seen.revision))
  let outcome = await agent.pipe({...edit, base: seen.revision})
  for (let attempt = 0; attempt < 3 && agent.view().pending; attempt++) {
    outcome = await agent.recover()
    if (!outcome.ok && !['UNKNOWN', 'OFFLINE', 'LOCKED'].includes(outcome.code))
      break
  }
  const requestId = agent.view().pending
  if (requestId)
    requireSuccess({
      ok: false,
      code: 'UNKNOWN',
      message:
        'The authority may have committed this request. Ask the host to check the original receipt and inspect the current scene before another write.',
      details: {requestId},
      nextAction: 'checkReceipt',
    })
  const {receipt} = requireSuccess(outcome)
  if (!receipt)
    requireSuccess({
      ok: false,
      code: 'UNKNOWN',
      message: 'Commit receipt missing',
    })
  console.log(JSON.stringify(receipt))
} catch (error) {
  console.error(
    JSON.stringify(
      error.failure ?? {
        ok: false,
        code: 'UNKNOWN',
        message: 'SDK call did not complete',
        nextAction: 'inspect',
      },
    ),
  )
  process.exitCode = 1
} finally {
  try {
    if (agent.view().lease && !agent.view().pending) await agent.cancel()
  } finally {
    await agent.close()
  }
}
```

- `box-c` is a Playground example. Match the task to a target from `observe()`,
  verify its `operations`, and use its UID as the `target` binding. Read mesh,
  rig and animation identifiers from the same observed snapshot.
- On the Playground fixture, `panel` accepts a topology operation with
  `source: 'target | meshEdit(' + JSON.stringify(JSON.stringify([{op: 'extrude', face: 9, delta: [0, 0, 1]}])) + ')'`.
  On `actor`, use `target | fk("mixamorigHead", [0, 0, 0.6, 0.8])`. On `film`,
  use `target | move_strip("slide", "main", start=2)`. Confirm that the current
  snapshot contains the required face, joint or strip. Submit each with its own
  observed `base`. Use `submit(edits, base)` for an atomic batch.
- Query `inspect()` for leases and `analyze(edits)` for the provisional
  dependency scope. Assign each Agent a distinct scope and have each Agent
  observe before writing. Use `pipe()` or `submit()` to manage leases
  automatically. For manual reservations, use `begin()` before preview and
  `cancel()` if you abandon it.
- For images, use a host-supplied `render` adapter and
  `observe({command: 'object model:Box C', quality: 'standard'})`. Base the edit
  on that observation's revision. The adapter renders a copy of the authority
  snapshot.
- On `LOCKED`, inspect occupancy and wait for release. On `CONFLICT` or
  `EXPIRED`, observe again and reconsider the intent before submitting. On
  `UNKNOWN`, keep the session and use `recover()` to resolve the original
  request, with a bounded attempt count and per-request timeout. On `DENIED` or
  `DISABLED`, stop writing and return the error to the host. Handle `INVALID` by
  checking the command and target. Treat `BOUNDARY` as the end of available
  personal history.
- To undo a confirmed reversible edit, call `await agent.undo()` and verify the
  new receipt. The authority checks related edits by other authors. Check
  `view().pending` and check any outstanding write before exit. Report an
  unresolved request ID to the host. Release any active preview with `cancel()`,
  then call `close()`.

Run the [shared workflow](../../../examples/playground/devEnv/skillWorkflow.ts)
from the repository root to exercise these calls with two distinct accounts, a
local HTTP host and the modeling kernel. The fixture's FK joint is `Head`. The
workflow checks lease acquisition and release, disjoint writes, stale-base
recovery, undo receipts and a history boundary after the domain changes.

```sh
pnpm --filter @dreamerbird/workbench build
node --import tsx examples/playground/devEnv/skillWorkflow.ts
```

Use the SDK's `code`, `details` and `nextAction` to route failures. A new lease
after expiration uses a newly inspected scene. On a stale edit, review the new
geometry and dependencies before choosing a revised edit. For uncertain writes,
the example limits recovery to three attempts, with a three-second timeout for
each HTTP request. The host may supply `DREAMBIRD_SCENE_CLIENT_ID` and retain
the association with the delegated identity. After an unresolved exit, the host
can look up the original request in its audit store, or query
`receipt(requestId)` with the original client ID and authenticated identity if
access is still available. Inspect current scene state before considering
another write.

The [Chromium workflow](../../../examples/playground/src/collaboration.e2e.ts)
runs image observations against a room with a doorway and interior props. It
tests `floorplan`, `structure`, `interior` and a custom object angle at three
quality settings. See the
[headless collaboration guide](../../../docs/guides/headless-collaboration.md)
for the host renderer interface.

## Shared browser sessions (P3)

When the host indicates a shared scene, leave its full editor and HTTP bridge
alone. DreamLoom reserves shared writes for authorized human editors. If a
different trusted host explicitly delegates a position submission, use only its
scoped command with the observed UID, scene revision and
`target | position(x, y, z)`. Check the returned client status. Never substitute
a newer revision, retry a conflict automatically, change sharing settings,
discard human drafts or switch to an unrestricted editor. Wait for confirmation
before reporting success.

## Local delegation preview

If the host explicitly supplies a P2 delegated capability, use **only** that
capability for this task. Do not request a bridge token, take over the editor or
fall back to HTTP on refusal. Check `capabilities()`, then `observe()`. Use the
returned stable target UID and revision together. For example, pass
`{uid, baseRevision: revision, commitId, position: [1, 0, 0]}` to `move`, or
replace position with `source: 'target | position(1, 0, 0)'` for `pipe`. The
literal alias `target` is bound to the supplied UID. Coordinates are absolute in
meters. Only listed static solids qualify.

Wait for the human on LOCKED. On CONFLICT obtain a new observation and
reconsider the intent. On UNKNOWN query `receipt(commitId)` and retry only the
same payload and ID if still uncertain. A confirmed save with
`reload-confirmed-scene` requires host recovery. Stop on revoked authority or
invalid targets. Keep the session open until outstanding writes resolve. See the
[host example](../../../docs/guides/workbench-embedding.md#p2-本地人机协作预览).

## Full HTTP bridge

Use `scripts/scene-api.mjs` for every HTTP scene operation. Do not click
Workbench DOM controls or guess object IDs.

All examples run from the repository root. If your current directory differs,
resolve the skill's own directory first and invoke the script by absolute path.
stdout is machine-readable JSON only; errors go to stderr as a JSON envelope
with a non-zero exit code.

## Setup

Require `STUDIO_API_URL` and `STUDIO_TOKEN` from the deployer. The token is read
from the environment only — never print it, never write it into files or logs.

1. Run `health` and confirm the scene is connected.
2. Run `schema` and read [references/commands.md](references/commands.md) for
   detailed DTOs.
3. Run `call scene.getSnapshot '{}'` and use the returned typed IDs (`model:`,
   `camera:`, `anchor:`, `path:` prefixes) — never invent IDs.
4. If the schema includes `context.inspect`, run `call context.inspect '{}'`
   before editing. When `busy` is true, let the user finish or cancel the
   preview. Inspect again before writing. Treat `operators` as available editor
   actions, never as arbitrary command names. For a Pipe-only read, validate the
   standalone script `inspect_context()`; its result includes the current
   context even while a gesture is busy. An edit mode alone does not mean the
   scene is busy: completed UI action and pose edits are committed and undoable,
   while Escape cancels an active gesture. UI pose editing and agent pose
   sessions have separate lifecycles; use the session commit/cancel commands for
   agent sessions.

## Decide before writing

- For a multi-step scene script, check for `pipe.validate` and `pipe.execute` in
  the schema. Use the [scene Pipe workflow](references/workflows.md#scene-pipe)
  to validate a file, execute against the returned revision and inspect partial
  results.

- Change a static object: `objects.update`.
- Animate a property over time: `keyframes.set`. Use `keyframes.inspect` to
  distinguish a static value, an animated value between keys and a key at the
  playhead. Use `keyframes.setCurve` for a connected numeric segment.
- For viewport selection, query `view.getWorkspace` and `selection.pick` or
  `selection.box` before applying `selection.selectObjects`. Change the cursor,
  pivot, orientation, snap or proportional editing via `view.setWorkspace`. See
  [Viewport selection](references/studio-2.md#viewport-selection).
- Convert existing transform keys with `animationStrips.packTransform`. Prefer
  exact restoration with `animationStrips.unpackTransform`. Only enable
  `allowBake` when resampling is intended. See
  [Curves and transform strips](references/studio-2.md#curves-and-transform-strips).
- Read `sequence.getState` for the timeline fps and length. Use
  `sequence.seekFrame` for zero-based frames. Sequence positions and keyframes
  use seconds. Strip and path clip times use milliseconds.
- Schedule a skeletal action with `animationStrips.insert` using a compatible
  `assetId` and `startMs`. Omit `trackId` for automatic placement. To overlap
  skeletal motion, pass `trackBlend` to create a separate layer. Use
  `animationStrips.setTrackBlend` for replace or additive blending, weight, mute
  and solo. Set fades, `autoCrossfade`, influence and `mask` with
  `animationStrips.setStripBlend`. Use `right_arm` to wave while preserving a
  walking base. Move and retime with one `animationStrips.moveToTrack` call. For
  an object transform strip use `objectChannels` and `sourceOutMs`. Check
  `animationStrips.list`. Reserve `animations.apply` for legacy object-level
  actions. See [Animation strips](references/workflows.md#7-animation-strips).
- For [motion editing](references/workflows.md#motion-editing), read
  `motion.status`, `motion.contacts` and `motion.trajectory` first. Preserve
  pending poses unless the user asks to key or discard them. Match clips before
  baking. Bake a paused, loaded scene with `motion.bake` and use the returned
  strip IDs with `motion.refine`. Recheck the revision after each write.
- For keyframes inside a strip, use `actions.get` to discover channels, then
  `actions.setKeyframe`, `actions.duplicateKeyframe`, `actions.moveKeyframe` or
  `actions.deleteKeyframe`. Use `actions.setInterpolation` on the outgoing
  segment for linear, hold or Bézier motion. For multiple keys, use a single
  `actions.moveKeyframes`, `scaleKeyframes`, `duplicateKeyframes`,
  `copyKeyframes` or `deleteKeyframes` operation. Use `actions.setKeyComponent`
  and `actions.setComponentCurve` for per-axis edits. Use local source
  milliseconds. Default edits affect one strip. Use `scope: "all"` only when the
  user requests editing every shared reference and `canApplyToAll` is true. See
  [Action keyframes](references/workflows.md#7a-action-keyframes).
- For camera motion use `paths.create` for a custom curve or
  `paths.createPreset` for a library move. Read `paths.get` before editing
  control points. Configure `cameras.bindPath` and verify `cameras.getPath`. Use
  [Follow Path and point timing](references/workflows.md#3a-follow-path-and-point-timing)
  to key shared or independent progress.
- To change the timeline display, use `sequence.getView`, `sequence.setView` and
  `sequence.frameView`. See
  [Timeline view](references/workflows.md#4a-timeline-view).
- For timed movement, multiple paths or per-clip orientation use
  `characterPathClips.insert`, `update`, `list` and `remove`. Use
  `progressCurve` on each clip for pacing. For a single full-length clip,
  `characterPaths.bind` creates the clip. See
  [Character paths](references/workflows.md#8-character-paths).
- For a DreamLoom shot, set the project camera lens through `objects.update`
  with numeric millimetres and an explicit `sensorFit`. Follow
  [Storyboard timing and lenses](references/workflows.md#8a-storyboard-timing-and-lenses).
- Match body poses and hand gestures to the humanoid model's rig. Workbench
  exposes default pose and gesture controls on humanoid models.
- Check a seated character with `geometry.measureSeatContact` using
  `characterId` and `seatId` from the snapshot. The signed world-Y distance is
  in scene units; negative means sampled penetration, positive means a gap.
  `no_surface` is inconclusive. The tool estimates the seat from the most widely
  supported upward-facing height on the chair and samples hips-weighted skinned
  vertices. Unusual shapes or broad bases may select another surface; inspect
  the returned points, verify visually, and recheck after each pose or timeline
  change.
- Start a pose session and check `poses.session.getSettings`. For IK, list
  control points and send a world-space target with `poses.session.setIkTarget`.
  Specify `mode: "local"` to keep the rest of the body still. For FK, use
  `poses.session.listFkJoints` and `poses.session.setFkRotation` with a local
  quaternion. Use `poses.session.setSettings` for joint limits and
  `poses.session.mirror` to copy or swap sides. Inspect the pose before
  committing or cancelling.
- Preview a shot with `cameras.setActive` and `view.setShotView`. To move the
  camera, follow
  [Lock camera to view](references/workflows.md#11-lock-camera-to-view). Check
  `view.getState`, use `view.setCameraLock` and `cameras.navigate`, then verify
  the transform. The `view.orbit`, `view.pan`, and `view.dolly` commands control
  the director view only.
- Set manga mode, shadows, halftone, or name labels: use `view.setRendering`,
  then read back `view.getRendering`.
- Import an asset: upload, `assets.importModel`, then `wait`.
- Use `modeling.features` for semantic targets and `modeling.preflight` before a
  guarded edit. Stop on ambiguity or stale versions. See
  [semantic edits](references/studio-2.md#semantic-edits) for `bindParam`,
  budgets and the Scene Pipe wall example.
- For nested joins, source recovery, mesh diagnostics and advanced bevel,
  extrusion or loop parameters, check `modeling.capabilities` and follow
  [editable topology](references/studio-2.md#editable-topology). Stop on
  ambiguous sources or incomplete checks.

- For atomic edits across editable objects, inspect every mesh and use
  `modeling.applyMulti` or Scene Pipe `meshEdit`; follow
  [Multi-object mesh edits](references/studio-2.md#multi-object-mesh-edits).
- Build point chains with `polyline`, create isolated points, or edit a polygon
  by persistent ID. Check `modeling.capabilities().topologyOperations` and
  follow [Editable topology](references/studio-2.md#editable-topology).
- Create or edit a native parametric model: use `modeling.capabilities`,
  `modeling.create`, `modeling.inspect`, and `modeling.apply`; use
  `modeling.bakeAsset` for a static asset copy. For editable primitives, custom
  workplanes and parameter changes, follow
  [Native solids](references/studio-2.md#native-solids).
- Create a new low/mid-poly stylized model: write a recipe for
  [references/modeling.md](references/modeling.md), run
  `scripts/build-model.mjs`, then `assets.saveModel`.
- Save the fixed meshes of one independently placeable object with
  `assets.saveModel`, then `wait`.
- Rebuild a high-fidelity sculpt or textured asset with primitives: stop and use
  `assets.importModel` with GLB/GLTF/FBX instead.
- Count physical items and choose their positions before creating or importing
  assets. Two rows of separate banquet tables are a layout of single tables.
  Call `models.create` once per table, reusing the same single-table `assetId`
  for identical tables. Read back a distinct `objectId` and transform per
  planned item before reporting completion.
- Rename one placed object's display name with `objects.rename` and its existing
  `objectId`.
- Create or reuse a named native collection when requested or when a defined set
  will repeatedly move, rotate, or scale together while keeping its relative
  layout. Use `collections.list` to check existing membership. For a one-off
  adjustment use separate edits, or temporary multiselect when it supports the
  requested operation. Follow
  [the set grouping workflow](references/workflows.md#1d-decide-when-to-group-set-pieces)
  for criteria, examples, and the fallback when a collection command is
  unavailable.
- Retry a write after transport failure: reuse the original requestId.
- Read after writing. A job acceptance or resource loading state is not final
  success.

## Recipes and failures

Read [references/modeling.md](references/modeling.md) for shape recipes and
modeling limits, [references/workflows.md](references/workflows.md) for
end-to-end recipes, and [references/errors.md](references/errors.md) for
recovery rules.
