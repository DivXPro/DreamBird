# Scene Pipe

**English** · [简体中文](scene-pipe.zh-CN.md)

Use Scene Pipe to build geometry, animate a character, and direct a camera in one file. Scripts run in the current Workbench scene. You can keep editing the resulting modifiers, path clips, animation strips, and keyframes in the editor.

Use [DreamBird 2.1.0 or later](../../README.md#embed-workbench-in-react). Check `api.describe().commands` or `GET /v1/schema` for `pipe.validate` and `pipe.execute`.

[Character walk script](../../examples/pipe/character-walk.pipe) · [Preview and walkthrough](../../README.md#character-animation-and-camera-movement) · [HTTP bridge](studio-agent-http.md)

## Run a file

### Connect the local Playground

Install dependencies at the repository root, then open three terminals there. Use the same temporary token in each terminal, supplied through the environment. The browser can read `VITE_` variables, so keep production credentials out of this example and never commit the token.

1. **Bridge.** Set `STUDIO_BRIDGE_TOKEN`. Run `pnpm --filter @dreamerbird/workbench-bridge build:ts`, then `node packages/workbench-bridge/dist/cli.js --port 43110 --cors-origin http://localhost:8082`.
2. **Playground.** Set `VITE_STUDIO_AGENT_WS=ws://127.0.0.1:43110`, `VITE_STUDIO_AGENT_HTTP=http://127.0.0.1:43110`, and `VITE_STUDIO_AGENT_TOKEN`. Run `pnpm playground` and open [localhost:8082](http://localhost:8082). If the page origin differs, update the bridge’s `--cors-origin` to match.
3. **CLI.** Set `STUDIO_API_URL=http://127.0.0.1:43110` and `STUDIO_TOKEN`. Keep this terminal open for the commands below.

### Validate and execute

Open an editable scene. For the example, load the built-in `Male` model and `Mixamo Locomotion - Walking` animation and allow at least three seconds on the timeline. From the repository root, check the connection and validate the file.

```sh
client=.claude/skills/studio-agent/scripts/scene-api.mjs
file=examples/pipe/character-walk.pipe
node "$client" health
node "$client" pipe validate "$file"
```

Check the returned `revision` and `assetIds`. Replace `7` with the revision you received. To read from standard input, use `-` in place of the file path.

```sh
node "$client" pipe execute "$file" --revision 7 --request-id character-walk-1
```

In a browser, get `api` from `useWorkbench()` and pass the script as a string. This example uses Geometry Pipe to round the corners of a plate and Scene Pipe to set its material and position. [Enable native modeling](../../README.md#embed-workbench-in-react) in the host first.

```js
await api.ready
const geometry = 'result = box(2.8, 2.8, 0.36) | bevel("vertical", 0.38, 8)'
const script = `part = solid(${JSON.stringify(geometry)})
  | material("#2288cc", roughness=0.4)
  | position(0, 0, 0)`
const plan = await api.pipe.validate({script})
const result = await api.pipe.execute({script, expectedRevision: plan.revision})
console.log(result.objects.part)
```

## Write a script

- Put each statement on a new line or separate statements with semicolons. Use `#` for line comments. Strings use JSON double quotes and `\n` for line breaks.
- Variable names may contain Unicode letters, digits, and underscores. The first character cannot be a digit. Assign each variable once. Place named arguments after positional arguments.
- Each script can contain up to 32,768 UTF-16 code units and 128 operations. Scripts have no commands for evaluating arbitrary JavaScript, dispatching commands dynamically, or reading and writing files.
- Scene Pipe uses meters, seconds, and degrees, with Y pointing up. Embedded Geometry Pipe scripts use the modeling kernel’s local coordinates, with Z pointing up. The **Advanced modeling** modifier only accepts Geometry Pipe.

### Check the interaction context

To inspect the active gesture even while it is busy, run `api.pipe.validate({script: "inspect_context()"})`. The returned `context` has the same fields as `context.inspect`; this read-only statement must be used alone. `pipe.execute` also returns the context when idle.

On hosts that list `context.inspect` in the schema, read `await api.context.inspect()` or run `node "$client" call context.inspect '{}'`. If an edit depends on editor state, make `require_context` the first statement. For example, to pause only in the viewport with a single object selected and the move action available, use

```pipe
require_context(mode="object", region="viewport", selectionCount=1, operator="transform.move")
pause()
```

Specify at least one condition. The count must be a nonnegative integer. The other arguments match exact strings. The operator must appear in `operators` and is never invoked. Get actual object IDs from `selection.get`. Validation and execution check the conditions and require an idle editor. A mismatch returns `INVALID_STATE` before any edit, even if the project revision still matches. Check `details.cause.expected` and `details.cause.actual`. If a preview starts during execution, a later write can fail. Check `details.completed` before resuming. An edit mode by itself does not make the editor busy: completed action and pose gestures are committed and undoable. Escape cancels an active gesture. F9 opens the last applicable modeling operation for parameter adjustment; confirm or cancel it before a scene write. Agent pose sessions have their own commit and cancel lifecycle.

### Create or reference objects

| Expression | Effect |
| --- | --- |
| `actor = model("Male")` | Place a model at the origin. Models, poses, and animations match an exact asset ID first, then a name. Use an ID when names are ambiguous. |
| `part = solid("result = box(1, 2, 3)")` | Commit a one-meter cube and a geometry script as its first modifier. The script can reference `base` and may contain up to 8,192 UTF-16 code units. |
| `route = path([(0,0,0), (1,0,1), (2,0,0)])` | Create an open path at the origin with at least two 3D control points. |
| `shot = camera()` | Create a camera at the origin with zero rotation. Use `active()` to select it and enter shot view. |
| `item = object("model:…")` | Reference an existing object by its actual ID from a previous result or `scene.getSnapshot`. Variable names last for one run. |

### Chain operations with `|`

| Operation | Effect |
| --- | --- |
| `position(x,y,z)`, `rotate(x,y,z)`, `scale(x,y,z)` | Set static properties supported by the object. Use `keyframe` for animated properties. |
| `primitive("box")` | Create a plane, box, sphere or cylinder. |
| `material("#2288cc", slot=0, metalness=0.1, roughness=0.4)` | Set a model material. Slots start at zero and default to the first slot. Optional metalness and roughness values range from 0 to 1. |
| `pose("Pose name")` | Apply a pose asset to a character with a matching skeleton. |
| `animate("Animation name", start=0, repeat=1)` | Insert an animation strip. The start time defaults to zero. The repeat count must be a positive integer. Scene Pipe waits up to 15 seconds for the animation to load. |
| `follow(route, orient=true)` | Add a path clip with linear progress. By default the character faces the direction of travel. The clip inherits timing from the last animation inserted on this variable. Override it with `start` and `duration`. Without an animation, supply `duration`. |
| `root_motion("auto")` | Set the last animation strip on this variable to `auto`, `inPlace`, `apply`, or `original`. |
| `fov(82)`, `active()` | Set the camera field of view or activate the camera and enter shot view. |
| `keyframe("position.x", 1, 2)` | Set X to 2 at one second. Animate a single position, rotation, or scale axis, or camera `fov`. Workbench snaps the time to the frame grid and restores the playhead after writing. |
| `linear("position.x")`, `curve("position.x", 0.2, 0, 0.8, 1)` | Apply linear or cubic Bézier interpolation to the last two keys written by this script on this variable and track. The keys must be consecutive, connected, and in increasing time order. |

### Glass and object names

Name a new `solid`, `mesh` or `primitive` once with `name="Glass"` or `| name("Glass")`. For physical glass, keep opacity at 1 and use transmission. For alpha blending, use `opacity=0.35, transmission=0`. Opacity and transmission range from 0 to 1 and the index of refraction from 1 to 2.333.

```text
glass = solid("result = box(1, 1, 0.04)", name="Glass")
  | material("#e1f6ff", roughness=0.06, metalness=0, opacity=1, transmission=0.96, ior=1.52)
```

### Layer and edit animation

See [the layered motion example](../../examples/pipe/layered-motion.pipe) for a walking character with an additive running layer and a custom hip curve.

`animate("Walk", start=0, repeat=1, layer="replace", weight=0.8, mute=false, solo=false, influence=0.75, fade_in=0.2, fade_out=0.3)` creates a new bone track when `layer` is `replace` or `additive`. Track `weight`, `mute`, and `solo` require `layer`; `influence` and fades apply to the strip. Times are seconds. Adjust existing layers with `blend_track("track-id", weight=0.8, mode="additive", mute=false, solo=false)` and `blend_strip("strip-id", influence=0.75, fade_in=0.2, fade_out=0.3)`.

Action operations use the latest strip for the variable, or an explicit `strip="id"`. For example: `action_key("bone:Hips", 0.3, [0,0,0], [0,0,0,1], [1,1,1])`, `action_duplicate("bone:Hips", 0.3, 0.4)`, `action_move("bone:Hips", 0.3, 0.4)`, `action_delete("bone:Hips", 0.3)`, and `action_curve("bone:Hips", 0.3, "bezier", handles=[0.25,0.1,0.25,1])`. Position, scale, and quaternion channels use a single vector. Use `scope="all"` to edit shared references.

[Walking and waving](../../examples/pipe/masked-motion.pipe) uses a right-arm mask to preserve the walking legs and root motion.

`animate` and `blend_strip` also accept `mask="right_arm"` or a custom mask such as `mask=[["boneName",0.7],["other",1]]`, and `auto_crossfade=true`. Custom masks use exact bone names; unspecified bones have zero weight.

Batch edits: `action_move_keys([["position",.05],["bone:Hips",.2]],.3)`, `action_duplicate_keys(keys,delta)`, `action_scale_keys(keys,factor,pivot)`, `action_copy_keys(keys,toTime)`, and `action_delete_keys(keys)` accept `strip`, `scope`, and `snap` options. Times are seconds. Edit components with `action_component("position",.05,"position.x",1,to=.25)` and curves with `action_component_curve("bone:Hips",.2,"quaternion.w","bezier",handles=[.25,1,.75,-1])`; modes include `linear`, `hold`, `bezier`, and `reset`.

`move_strip("stripId", "targetTrackId", start=1.2)` moves a strip and optionally sets its start in seconds in the same transaction.

Pose operations `mirror_pose("swap")`, `fk("jointId", [0,0,0,1], limits=true)`, and `ik("pointId", [0,0,0], mode="local", limits=true)` each open and commit a transient pose session. Discover joint and point IDs through the pose session API first. Pipe defaults to local IK. Pass `mode="fullbody"` for whole-body solving. Direct `poses.session.setIkTarget` calls default to full-body solving for compatibility.

### Control playback and export

Use `length(3)` to set the sequence to three seconds, `seek(0)` to pause at the beginning, or `pause()` to stop at the current time. `play()` starts at the playhead and waits until playback ends or pauses.

An export must be the last command. To export the character example, replace the final `play()` with one of these commands.

```pipe
still(at=1, width=1280, height=720)
```

```pipe
video(start=0, end=2.067, fps=30, width=1280, height=720)
```

Stills default to the current playhead. Videos default to the entire sequence and support 1–60 fps. If you specify a video start time, include the end time too. Provide both dimensions or omit both.

Check the job with `api.jobs.get({jobId: result.jobIds[0]})` or run `node "$client" wait "$jobId"`. Wait for `succeeded` before reading the file.

## Validate and recover from errors

- **Validate.** `validate` checks syntax, commands, arguments, variable types, assets, and existing object references without changing the scene. It returns `steps`, `assetIds`, and `revision`. Geometry evaluation, skeleton compatibility, material slots, track conflicts, and export availability are checked at execution time.
- **Execute.** `execute` validates again and runs the underlying Agent commands in order. Each command keeps its own commit and undo behavior. Pass `expectedRevision` to check for concurrent edits. A successful result includes the revision, an `objects` map from variable names to object IDs, and `stripIds`, `clipIds`, and `jobIds` in creation order.
- **Recover.** For parse errors, check `details.line` and `details.column`. Execution errors also identify the failing `command`, the number of `completed` operations, IDs already obtained, and the underlying `cause`. Committed changes remain in the scene. Inspect a fresh snapshot and resume with `object(...)` to avoid duplicating objects.

## Build a plate from named vertices

Check that `modeling.capabilities().topologyOperations` includes `fill` on the connected host. The [plate example](../../examples/pipe/plate.pipe) is a **Geometry Pipe** program. Paste it into the Advanced modeling editor, pass it as `modeling.create`'s `recipe` on a box base, or wrap it for Scene Pipe as shown below.

```js
const geometry = `result = mesh()
  | vertex("a", 0, 0, 0)
  | vertex("b", 2, 0, 0)
  | vertex("c", 2, 1, 0)
  | vertex("d", 0, 1, 0)
  | face(["a", "b", "c", "d"])
  | extrude("all", 0.2)`
const script = `plate = solid(${JSON.stringify(geometry)})`
const {revision} = await api.pipe.validate({script})
const {objects} = await api.pipe.execute({script, expectedRevision: revision})
const plate = await api.modeling.inspect({
  objectId: objects.plate, topology: true, sectionHeight: 0.1,
})
console.log(plate.topology.mesh.faces.length, plate.analysis.metrics.volume)
```

The result has six faces, dimensions of 2 × 1 × 0.2 m in the Z-up recipe frame and a volume of 0.4 m³. Geometry Pipe requires a `result` binding. Each `mesh()` starts a new set of names. Give every vertex a unique name and three coordinates. Optional `connect("a","b")` creates one edge. A `face` reuses existing edges and creates the missing ones. Supply the vertex names once each in boundary order around a simple planar polygon. Extruding an isolated face also creates a bottom.

Every point and edge must belong to a face before leaving the constructor. The recipe must end with a valid closed solid. A failing recipe leaves no placement. Scene Pipe checks the geometry at execution and preserves earlier successful steps. To save an open surface or isolated points, use `modeling.create({base:{kind:"mesh"}})` and `modeling.apply`. Each topology batch commits once and uses local **Y-up** coordinates. Read `modeling.inspect({objectId,topology:true})` before each batch. Reuse its `revision`, `inputHash` and `topology.mesh.generation` as `expectedRevision`, `expectedInputHash` and `expectedGeneration`. Use persistent element IDs from that mesh. On conflict, inspect again and rebuild the batch.

### Named topology operations

[Sliding plate](../../examples/pipe/sliding-plate.pipe) moves the front edge a quarter of the way toward the back, then moves it 0.4 m to the right. The back edge lies halfway along the linear falloff and moves 0.2 m. Extruding the resulting parallelogram produces a closed 0.3 m³ solid. Run this file as the geometry string inside `solid(...)`.

```pipe
outline = mesh()
  | vertex("a", 0, 0, 0)
  | vertex("b", 2, 0, 0)
  | vertex("c", 2, 1, 0)
  | vertex("d", 0, 1, 0)
  | polyline(["a","b","c","d"], closed=true, edges=["front","right","back","left"])
  | face(edges=["front","right","back","left"], name="panel")
result = outline
  | slide(edges=["front"], factor=0.25)
  | transform(edges=["front"], offset=[0.4,0,0], radius=1.5, falloff="linear", connected=true)
  | extrude(face="panel", delta=[0,0,0.2], name="cap")
  | validate(solid=true)
```

Keep topology edits in the `mesh()` chain before ordinary polygon modifiers. Select by name with `vertices`, `edges` or `faces`. Bind intermediate meshes to reuse a shape in multiple branches. Named faces become selectable with `tag:cap` after conversion to polygons.

| Operation | Behavior |
| --- | --- |
| `connect("a","b",name="front")`, `polyline(["a","b","c"])` | Connect existing vertices in order. For a closed loop set `closed=true` and omit the repeated first vertex. Optional edge names must match the number of segments. |
| `face(["a","b","c"],name="panel")` | Fill one ordered planar loop. Alternatively pass a closed ring of named edges. |
| `duplicate(faces=["panel"],offset=[0,0,1],prefix="copy_")` | Assign new IDs and prefix copied names. Omit the transform to duplicate in place. |
| `weld(["a","near"])`, `merge(["a","near"],distance=0.01)` | Weld into the first point or merge within a distance. Resolved names follow surviving vertices. |
| `delete("onlyFaces",faces=["panel"])` | Keep boundary edges. Other modes are `vertices`, `edges`, `faces`, `onlyEdgesAndFaces` and `loose`. Use `delete("loose")` for global cleanup. |
| `transform(vertices=["a"],offset=[0,0,1])` | Accepts an offset or a column-major affine matrix of 16 numbers. Optional radius in metres ranges from 0.001 to 10,000. Falloff is smooth, linear or constant. Connected mode measures distance along edges. |
| `slide(vertices=["a"],factor=0.25)` | Select vertices or edges separately. The signed factor must be nonzero and strictly inside (−1, 1). Use a positive value for a boundary edge. Branching or ambiguous selections can fail. |
| `extrude(face="panel",delta=[0,0,1],name="cap")` | Extrude one face by a vector and rename the moving cap. |
| `separate(faces=["cap"])` | Return the selected region as a new mesh value. Keep the original in another binding. Use the Agent operation to create separate scene objects. |
| `validate()`, `validate(solid=true)` | Check editable geometry or require a closed solid at this step. |

For a persistent editable object, use `modeling.apply` with the separate operation `{op:"polyline",points:[[0,0,0],[2,0,0],[0,1,0]],closed:true}`. Here points are local Y-up positions. The response includes `selection.vertices` in creation order. Read the latest revision before filling the loop.

### Multi-object mesh editing

[Multi-mesh](../../examples/pipe/multi-mesh.pipe) uses `mesh()` to create two empty editable objects and applies a separate topology operation list to each with `meshEdit`. The objects and operation lists are paired in order; each list is a JSON string. Validate the script before executing it, then inspect both objects. The edit is guarded and committed as one multi-object operation; `separate` must be performed separately.

For direct API calls, inspect each model with `modeling.inspect({objectId,topology:true})`. Pass a shared `expectedRevision` and 2 to 64 distinct targets to `modeling.applyMulti`. Each target needs its own `objectId`, `expectedInputHash`, `expectedGeneration` and `ops`. IDs are local to each mesh. One undo reverts the entire edit. An invalid target leaves the batch unchanged. Earlier Scene Pipe steps, including object creation, retain their own undo entries.

### Advanced Geometry Pipe edges

Use named edges in the `mesh()` chain. See the [segmented chamfer example](../../examples/pipe/segmented-chamfer.pipe).

| Geometry Pipe | Agent operation | Requirements |
| --- | --- | --- |
| `bridgeLoops(edges=[…])` | `bridge` | Two disjoint simple closed boundary or wire cycles; unequal counts supported. Optional `cuts` and `twist`. |
| `gridFill(edges=[…])` | `gridFill` | One simple even boundary; optional `span` and `offset`. |
| `dissolveEdges(edges=["diag"])` | `dissolve` | Each edge joins two compatible faces |
| `bevelEdges(edges=["front"],amount=0.05)` | `bevel` | Optional `segments` (1–32) and `profile` (0–1); topology and amount must be valid. |

Beveling invalidates any label that splits into multiple elements. For Agent calls, refresh references from the returned selection and remap.

Bind `part` to a unit box with a bottom-center origin. Scene Pipe takes explicit front and back paths in local Y-up meters. Each path has 2–512 points and consumes one modifier. Both cuts commit in one undo step.

```pipe
meshKnife(part, [[[-0.5,0.25,0.5],[0.1,0.6,0.5],[0.5,0.65,0.5]],[[-0.5,0.25,-0.5],[0.1,0.6,-0.5],[0.5,0.65,-0.5]]])
```

Use `meshJoin([a,b])` to join bound objects and `meshSeparate(a)` to restore one source layer. Select only the participants first and inspect source status before restoration. Local edits or ambiguous sources may prevent lossless restoration.

### Semantic wall modeling

[Wall and door](../../examples/pipe/wall-door.pipe) creates a box with `wall(width,height,depth)`, adds a front opening with `door(id,width,height)`, binds its center to an expression, bevels the wall and changes the door width. Opening IDs use `opening` followed by 2–12 digits. `door` also accepts `center`, `bottom`, `owner` and `face` options. `resize(id,field,value)` changes a parameter; `bind(id,field,expression)` links it to other parameters. `unbind(id,field)` removes a binding. Expressions support arithmetic and references such as `box.width` and `opening01.width`.

Use `features("{\"kind\":\"feature\",\"owner\":\"opening01\"}")` to query features; optional `offset` and `limit` named arguments paginate results (maximum limit 128). Results and any zero-match or ambiguity diagnostic appear in `features`. The `modeling` step accepts a JSON array of modeling operations for other edits. `pipe.validate` reports `modelingPlans` with read and write dependencies for existing, unmodified objects. For new objects and steps dependent on earlier writes it reports scene scope; execution guards the scene revision and rechecks the current input hash before each edit. Each modeling step is a separate undo entry.
