# Workbench 2.0 editing recipes

Follow [setup](../SKILL.md#setup) first. Check the live schema for the commands used below. Run the JavaScript snippets in order in one Node session started with `node --input-type=module` and stdin from the repository root. Choose the steps that match the request. The helper uses only the bundled CLI. Keep the request ID and original arguments for any transport retry.

```js
import {execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
const cli = '.claude/skills/studio-agent/scripts/scene-api.mjs'
function call(name, args = {}, id = randomUUID()) {
  console.error(name, id)
  return JSON.parse(execFileSync(process.execPath,
    [cli, 'call', name, JSON.stringify(args), '--request-id', id],
    {encoding: 'utf8', maxBuffer: 16 * 1024 * 1024}))
}
```

## Viewport selection

Use normalized canvas coordinates in [0, 1], measured right and down from the top left. Divide canvas-local CSS pixels by the reported width and height. Exclude toolbars and page margins. A box starts at its top left and must fit inside the canvas. A query leaves the selection unchanged.

```js
const workspace = call('view.getWorkspace')
if (workspace.canPick) {
  const point = call('selection.pick', {x: 0.5, y: 0.5})
  const area = call('selection.box', {x: 0.25, y: 0.25, width: 0.5, height: 0.5})
  console.log(point.objectIds, area.objectIds)
}
```

For overlaps, inspect candidates with `objects.get`. The first point hit is the preferred target. Path strokes can be picked and camera helpers have lower priority. For a named target, use the typed ID from `scene.getSnapshot` directly. If picking is unavailable, preserve the user's current tool or edit session.

Apply only the intended IDs with `selection.selectObjects`. Default mode `replace` with an empty list clears selection. Modes `add` and `subtract` preserve unrelated selections. All IDs must be unique and mounted. Verify with `selection.get`. Only change workspace options when requested. These session changes do not enter project undo history. Snapping affects interactive tools. Explicit API coordinates remain exact.

```js
call('view.setWorkspace', {
  cursor: [0, 1, 0], pivot: 'cursor', orientation: 'local',
  snap: true, snapTarget: 'vertex', step: 0.25, proportional: true, radius: 2,
})
```

## Native solids

This example creates an editable cylinder on a wall with its local +Y pointing along world +X. The position anchors the bottom center. Omit both position and normal for automatic placement. Check `readOnlyReason` before writing. A normal needs a position and nonzero length.

```js
const caps = call('modeling.capabilities')
if (caps.readOnlyReason || !caps.primitives?.includes('cyl')) {
  throw new Error(caps.readOnlyReason || 'Cylinder unavailable')
}
const {objectId} = call('modeling.create', {
  base: {kind: 'primitive', primitive: 'cyl', size: 1, height: 1, segments: 24},
  position: {x: 1, y: 1, z: 0}, normal: {x: 1, y: 0, z: 0},
  expectedRevision: call('scene.getSnapshot').revision,
})
const solid = call('modeling.inspect', {objectId})
const cylinder = solid.modifiers.find(m => m.kind === 'operation' && m.op === 'cyl')
if (!cylinder) throw new Error('Recheck the modifier stack')
call('modeling.apply', {
  objectId, expectedRevision: solid.revision, expectedInputHash: solid.inputHash,
  ops: [{op: 'setParam', id: cylinder.id, field: 'radius', value: 0.6}],
})
console.log(call('modeling.inspect', {objectId}).modifiers)
call('selection.selectObjects', {mode: 'add', objectIds: [objectId]})
```

The base and creation operation remain editable. Use the returned modifier ID. Refresh both revision and input hash after a conflict and re-evaluate the edit. Inspect warnings, stats and paged faces before further changes. Use `modeling.bakeAsset` only for a requested static copy.

| primitive | size and height | optional input |
| --- | --- | --- |
| cyl, cone, pipe | outer diameter and height | segments 3–128 |
| sphere, torus | outer diameter, height required but unused | segments 3–128 |
| icosphere | diameter, height required but unused | segments 0–4 for subdivisions |
| gear | pitch diameter and height | segments 3–128 for teeth |
| thread | outer diameter and height | segments 1–128 for turns |
| text3d | extrusion depth and glyph height | text, defaults to TEXT |

## Curves and transform strips

Check the timeline length with `sequence.getState`. The example animates the new solid over one second. For existing tracks inspect the exact adjacent positions first. Use `sequenced` and `currentKey !== null` to distinguish an animated property from a key at the playhead, including time zero.

```js
const target = {objectId, propPath: ['position', 'x']}
const first = call('keyframes.set', {...target, at: 0, value: 1})
const second = call('keyframes.set', {
  ...target, at: 1, value: 2, expectedRevision: first.revision,
})
const segment = call('keyframes.setCurve', {
  ...target, from: 0, to: 1, curve: [0.25, 0.05, 0.8, 1],
  expectedRevision: second.revision,
})
console.log(call('keyframes.inspect', target).keys)
const packed = call('animationStrips.packTransform', {
  ...target, expectedRevision: segment.revision,
})
console.log(call('animationStrips.list', {objectId}).tracks)
```

A segment belongs to its left key. A null curve marks a gap or the last key. Use `"hold"` for a step or four Bézier handle coordinates for a connected numeric segment. X coordinates stay within [0, 1]. Y may overshoot. Packing moves keys into a model's object strip. Supply one axis, a property such as `["rotation"]`, or omit propPath for all transforms.

To reverse the conversion, use the current strip ID and revision. Skip this step if the user wants to keep the strip.

```js
const restored = call('animationStrips.unpackTransform', {
  objectId, stripId: packed.stripId, expectedRevision: packed.revision,
})
console.log(restored.mode, call('keyframes.inspect', target).keys)
```

A native untrimmed strip can restore the original keys and handles. A trim, repeat, playback curve or legacy strip can require frame sampling. On `INVALID_STATE`, inspect the strip and any conflicting tracks. Only pass `allowBake: true` when sampled keys are acceptable. Check the returned mode and verify the resulting keys. Each conversion is one project undo step.

| Desired change | Command and time domain |
| --- | --- |
| Property interpolation | `keyframes.setCurve` between scene times in seconds |
| Object or skeletal strip pacing | `animationStrips.updateTiming` with the existing timing in milliseconds and `playbackCurve` in the unit square |
| Source action keys | `actions.get` then `actions.setKeyframe` in local source milliseconds |
| Character travel along a path | `characterPathClips.update` with the clip's `progressCurve` |
| Walking motion versus path movement | `animationStrips.inspectRootMotion` then `animationStrips.setRootMotion`, see [animation strips](workflows.md#7-animation-strips) |

## Editable topology

Use the CLI helper above. Read `modeling.capabilities` first. Check `topologyOperations` and `readOnlyReason`. Work in local Y-up metres. Request `topology:true` to validate the control mesh without writing it. Use the vertex, edge and face IDs in `topology.mesh`. Reinspect after each batch. Coincident vertices retain distinct IDs until an explicit merge.

```js
const part = call('modeling.create', {base: {kind: 'mesh'}})
const readMesh = () => call('modeling.inspect', {objectId: part.objectId, topology: true})
function updateMesh(view, ops) {
  return call('modeling.apply', {
    objectId: part.objectId, expectedRevision: view.revision,
    expectedInputHash: view.inputHash, expectedGeneration: view.topology.mesh.generation,
    ops,
  })
}
const corners = [[0,0,0], [2,0,0], [2,0,-1], [0,0,-1]]
updateMesh(readMesh(), corners.map(position => ({op: 'createVertex', position})))
const outline = readMesh()
const ids = outline.topology.mesh.vertices.map(v => v.id)
const surface = updateMesh(outline, [{op: 'fill', vertices: ids}])
updateMesh(readMesh(), [{op: 'extrude', face: surface.selection.faces[0], delta: [0,0.2,0]}])
console.log(readMesh().topology.diagnostics)
```

- A topology batch accepts 1–64 operations and commits once. Send modifier operations separately without `expectedGeneration`. On a stale revision, hash or generation, inspect again and resolve all IDs before retrying. Check the zero-based `details.index` for a rejected operation.
- Use `connect` for two vertices, `fill` for ordered coplanar vertices or a closed edge loop, and `delete` with `mode: 'onlyFaces'` to preserve a boundary. Use `duplicate` for in-place copies and inspect `remap` before moving them with a column-major affine `transform`. Use `merge` only when welding is intended. For separation, first use `call('selection.selectObject', {objectId: part.objectId})` to select the static object. Submit `separate` alone. Verify `created` and `remaps`.
- The first topology write to a parametric object converts its evaluated geometry to an editable base with the earlier document retained as source. Keep using modifier operations when the user needs to adjust the original live stack.
- For a complete solid in one create command, set a box base and pass Geometry Pipe in `recipe`. For instance, use `result = mesh() | vertex("a",0,0,0) | vertex("b",2,0,0) | vertex("c",0,1,0) | face(["a","b","c"]) | extrude("all",0.2)`. Geometry Pipe uses Z-up metres. Scene Pipe accepts this code as a quoted string in `part = solid(...)`. A failed geometry recipe leaves no object. Earlier Scene Pipe steps remain committed.

Proportional `transform` accepts `proportional: {radius, falloff, connected}`: radius 0.001–10000, falloff `smooth` (default), `linear` or `constant`, and connected defaults to false. `slide` accepts a vertex-only or edge-only selection and a signed factor strictly between -1 and 1, excluding zero; its sign chooses the side. For point chains, create vertices, reinspect their IDs, then connect adjacent pairs.

Alternatively submit `polyline` alone with `points` (2–32 local coordinate triples) and optional `closed` (requires at least 3 points). The returned `selection.vertices` contains the new vertex IDs in input order. No edge is created between consecutive coincident points.

### Named geometry in Scene Pipe

Use a Z-up Geometry Pipe recipe inside Scene Pipe's `solid(...)` for a reproducible shape. Bind `result` and use names from the same mesh. For example, after naming a boundary edge `front` and its face `panel`, continue the recipe with

```text
result = outline
  | slide(edges=["front"], factor=0.25)
  | transform(edges=["front"], offset=[0.4,0,0], radius=1.5, falloff="linear", connected=true)
  | extrude(face="panel", delta=[0,0,0.2], name="cap")
  | validate(solid=true)
```

See `examples/pipe/sliding-plate.pipe` for the complete outline. Validate the Scene Pipe script before execution. To edit an existing object in place, use Y-up local coordinates and current element IDs with `modeling.apply`. Map recipe coordinates (x, y, z) to (x, z, −y).

### Multi-object mesh edits

When the same edit session must update several editable meshes atomically, inspect each target with `modeling.inspect({objectId, topology: true})`, then call `modeling.applyMulti` with a single `expectedRevision` and one target per object. Each target supplies its own `expectedInputHash`, `expectedGeneration` and topology `ops`. Read `results` by `objectId` for the new generation, selection, remap and diagnostics. On a stale guard, reinspect every target and resolve IDs again before retrying; do not reuse element IDs across objects. `separate` is excluded from multi-object batches and must be submitted separately.

Scene Pipe can create empty editable meshes with `mesh()` or bind existing models with `object(id)` and submit their independent topology operations with `meshEdit([left, right], [leftOpsJson, rightOpsJson])`; each operation list is a JSON string. See [multi-mesh.pipe](../../../../examples/pipe/multi-mesh.pipe). Validate before execution and inspect the resulting objects. Geometry Pipe coordinates are Z-up, while topology operations use local Y-up coordinates.

For advanced edge edits, use IDs from the current inspection: `bridge` connects boundary edges, `gridFill` fills a boundary, `dissolve` removes edges while preserving the surrounding surface, and `bevel` takes an `amount`. Their operation shapes are `{op:'bridge', edges}`, `{op:'gridFill', edges}`, `{op:'dissolve', edges}` and `{op:'bevel', edges, amount}`. Bridge requires two closed boundary cycles with equal edge counts. Grid fill requires one even-length closed boundary cycle. Bevel requires manifold, trivalent endpoints and an amount less than half the length of each neighboring edge. Reinspect after each operation to discover the resulting IDs and diagnostics; topology constraints reject unsuitable selections.

In Geometry Pipe `mesh()` recipes use named edges with `bridgeLoops(edges=[…])`, `gridFill(edges=[…])`, `dissolveEdges(edges=["diag"])` or `bevelEdges(edges=["front"],amount=0.05)`. Follow the same geometric constraints as the Agent operations. Split labels are invalidated after bevel. See [chamfer.pipe](../../../../examples/pipe/chamfer.pipe).
