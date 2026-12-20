# Workbench 2.0 editing recipes

For shared scenes, go straight to [Shared scenes](#shared-scenes) and use the collaboration SDK. For the local HTTP bridge, follow [setup](../SKILL.md#setup) first. Check the live schema for the commands used below. Run the JavaScript snippets in order in one Node session started with `node --input-type=module` and stdin from the repository root. Choose the steps that match the request. The helper uses only the bundled CLI. Keep the request ID and original arguments for any transport retry.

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

The base and creation operation remain editable. Use the returned modifier ID. Refresh both revision and input hash after a conflict and re-evaluate the edit. Inspect warnings, stats and paged faces before further changes. For a requested static copy, call `modeling.bakeAsset` with `objectId`, `name` and a zero-based `frame`. Run `wait` with the returned `jobId` and read `result.assetId` on success. The original remains editable.

| primitive | size and height | optional input |
| --- | --- | --- |
| cyl, cone, pipe | outer diameter and height | segments 3–128 |
| sphere, torus | outer diameter, height required but unused | segments 3–128 |
| icosphere | diameter, height required but unused | segments 0–4 for subdivisions |
| gear | pitch diameter and height | segments 3–128 for teeth |
| thread | outer diameter and height | segments 1–128 for turns |
| text3d | extrusion depth and glyph height | text, defaults to TEXT |

## Modifier stacks and Boolean tools

For a through opening, place the cutter through both faces of the wall. Check that the two objects are distinct, ready solids. Use `difference` to cut the target, `union` to combine volumes and `intersection` to keep their overlap. Choose `linked: true` for a tool that should follow later shape and transform changes. Choose `false` for a snapshot. The host captures geometry in target space. Keep the original tool unless its removal is requested and safe.

### Local Agent API

Use the `call` helper above. Read the target and tool IDs from the scene. Use a fresh modifier ID of the form `op1` through `op999999999`. Inspect existing IDs first and respect reserved IDs. The example assumes `op1` is free.

```js
function editStack(objectId, ops) {
  const caps = call('modeling.capabilities')
  if (caps.readOnlyReason || !caps.preflight || ops.some(step => !caps.operations.includes(step.op)))
    throw new Error(caps.readOnlyReason || 'Unsupported modifier operation')
  const before = call('modeling.inspect', {objectId})
  const request = {
    objectId, expectedRevision: before.revision,
    expectedInputHash: before.inputHash, ops,
  }
  const plan = call('modeling.preflight', request)
  if (ops.some(step => step.operand && !plan.reads.includes(step.operand)))
    throw new Error('Check the cutter dependency')
  call('modeling.apply', request)
  return call('modeling.inspect', {objectId}).modifiers
}
function cutOpening(wallId, toolId) {
  return editStack(wallId, [
    {op: 'boolean', id: 'op1', operand: toolId, operation: 'difference', linked: true},
  ])
}
```

Inspect the result after each batch. Verify the modifier order, operation, enabled state and tool linkage. For volume checks request `sectionHeight` in `modeling.inspect` and read `analysis.metrics.volume`. Refresh both objects and reconsider the edit after a conflict. Keep topology operations in a separate batch.

| Task | Entry in `ops` |
| --- | --- |
| Replace a tool while preserving the operation and enabled state | `{op:'setBooleanOperand', id:'op1', operand:otherToolId, linked:true}` |
| Capture the current linked tool and detach it | `{op:'freeze', id:'op1'}` |
| Change the operation | `{op:'setParam', id:'op1', field:'operation', value:'union'}` |
| Append a disabled copy with a fresh ID | `{op:'duplicateModifier', id:'op1', newId:'op2'}` |
| Enable after adjusting the copy | `{op:'setEnabled', id:'op2', enabled:true}` |
| Move one step earlier or later | `{op:'move', id:'op2', direction:-1}` or `direction:1` |
| Remove a step | `{op:'remove', id:'op2'}` |

The copy starts disabled and keeps the current parameters and any Boolean link. Parameter bindings stay on the original. Adjust array spacing before enabling a copy to avoid coincident geometry. Base chamfer and rectangular openings are excluded. Inspect the resulting stack before a dependent edit. Use `freeze` only for a linked tool that still exists. Never send triangle buffers, internal source tuples or an `append` modifier of kind `boolean`.

### Shared scenes

Use the collaboration SDK workflow in [the shared scene guide](collaboration.md). Use observed UIDs for both the target and operand. Check `target.operations` for `modeling`. Creating a Boolean also requires `boolean`. Preflight the batch against the observed revision. The example uses the same operation fields as the local API.

```js
function sharedCut(targetUid, toolUid, id) {
  const ops = [{op:'boolean', id, operand:toolUid, operation:'difference', linked:true}]
  return {uid:targetUid, source:'target | modeling(' + JSON.stringify(JSON.stringify(ops)) + ')'}
}
```

Hosts that only expose the dedicated `boolean` command can create a cut with `target | boolean("tool-uid","difference",linked=true)`. Check the actual UID and host support first. If a requested edit is unavailable, report it without changing the requested linkage or silently baking the object.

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

For ABI 24, inspect `topology.diagnostics` before repairing a mesh. Check `boundary` (edge IDs), `nonManifold`, `nonManifoldVertices`, `inconsistent` (edge IDs) and `intersections` (face ID pairs). An incomplete scan or an ambiguous boundary requires review. Never fill all openings by default. For one verified closed boundary use `{op:"fill",edges:ring}` with the current revision, hash and generation. Inspect again before another edit. Workbench offers a cancellable preview under Check mesh. The intersection scan excludes triangles sharing a vertex and stops at 128 pairs or one million candidate checks.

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

For source restoration, select only the participants with `selection.selectObjects` and inspect each object. Submit `modeling.apply` on the active object with its revision, input hash and generation and a single `{op:'join',targets:[{objectId,expectedInputHash,expectedGeneration},...]}`. Targets exclude the active object and the total is 2–64 distinct objects. Inspect `sources` for depth, parts and any issue. To restore one layer, select the joined object and submit `{op:'separate',mode:'sources'}` alone with fresh guards. Repeat after inspecting each restored object. `placementId` identifies the placement; `sourceId` identifies the geometry source. Scene Pipe provides `meshJoin([a,b])` and `meshSeparate(a)` for existing objects with the same selection requirement. Do not assume a locally edited or ambiguous source can be restored losslessly.

For a through cut, send separate local paths in one Scene Pipe `meshKnife` call. Bind `part` to a unit box with a bottom-center origin for this example. Each path needs 2–512 points. Check the remaining modifier budget first. The JS equivalent is one guarded `modeling.apply` with an append per path, each modifier using `{kind:"meshEdit", op:"knife", enabled:true, id:"op1", anchors:[...]}`. Use distinct unused op IDs and flatten each path into XYZ triples. Omit expectedGeneration for this modifier batch.

```pipe
meshKnife(part, [[[-0.5,0.25,0.5],[0.1,0.6,0.5],[0.5,0.65,0.5]],[[-0.5,0.25,-0.5],[0.1,0.6,-0.5],[0.5,0.65,-0.5]]])
```

For advanced edits, inspect current IDs. `dissolve` removes compatible shared edges while preserving the surrounding surface. `bridge` accepts `cuts` (0–32) and `twist` (−1024–1024), joining two disjoint simple closed boundary or wire cycles, including unequal lengths. `gridFill` accepts `span` (1 to half the boundary edge count minus one) and `offset` (−2048–2048) on one simple even cycle. Both reject folded results. `bevel` accepts `segments` (1–32, default 1) and `profile` (0–1, default 0.5). `extrude` accepts `faces` and `mode:'region'` with `delta`, or `mode:'individual'|'normal'` with `distance`; the single `face` and `delta` form remains available. Reinspect after each operation and refresh references from the selection and remap.

In Geometry Pipe use `bridgeLoops(edges=[…],cuts=1,twist=0)`, `gridFill(edges=[…],span=2,offset=0)`, `bevelEdges(edges=[…],amount=0.05,segments=2,profile=0.5)`, and `extrude(faces=[…],mode="region",delta=[0,0,1])`. Split labels are invalidated after bevel. See [chamfer.pipe](../../../../examples/pipe/chamfer.pipe).

## Semantic edits

Check `modeling.capabilities` for `featureKinds`, `preflight`, limits and write access. Run [the wall recipe](../../../../examples/pipe/wall-door.pipe) with Scene Pipe. Given its `objectId`, bind the width to one fifth of the wall. The query locates a jamb, while the dimension belongs to the opening.

```js
const edge = call('modeling.features', {
  objectId, query: {kind: 'edge', owner: 'opening01', role: 'jambLeft', adjacent: 'front'},
})
if (edge.diagnostic || edge.totalMatches !== 1) throw new Error(JSON.stringify(edge.diagnostic))
const edit = {
  objectId, expectedRevision: edge.revision, expectedInputHash: edge.inputHash,
  ops: [{op: 'bindParam', id: 'opening01', field: 'width', expression: 'box.width / 5'}],
}
const plan = call('modeling.preflight', edit)
if (plan.writes.length !== 1 || plan.writes[0] !== objectId) throw new Error('Review affected objects')
call('modeling.apply', edit)
```

- Re-query after changes. Keep semantic filters and unique `refs` when available. Pick ordinals and face numbers are local to the result. Narrow `ambiguous` queries or request `cardinality: 'many'` intentionally. Pagination uses top-level `offset` and `limit` (default 64, maximum 128). A page with one item can still be ambiguous. Stop on `noMatch`.
- Inspect `targets`, `reads`, `writes` and `budget`. The scene revision protects indirect dependencies. Topology edits also need `expectedGeneration` from fresh mesh inspection. After conflicts, inspect and preflight again. A plan reserves no resources.
- Formulas support decimal numbers, parentheses, arithmetic and references to box dimensions, opening dimensions/offsets and existing bevel width. Avoid cycles and zero divisors. Send `expression: null` to detach a target. Scene Pipe also accepts `bind`, `unbind`, `resize` and `features`. A dependent step on a newly created object only has a scene-level plan until execution.
