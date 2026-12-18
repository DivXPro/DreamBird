<p align="center">
  <img src="examples/playground/public/playground.svg" width="80" alt="" />
</p>

<h1 align="center">DreamBird</h1>

<p align="center"><strong>English</strong> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center">An AI-native 3D modeling and animation workbench for the web.</p>

<p align="center">
  <a href="#semantic-modeling">Semantic modeling</a> ·
  <a href="#character-animation-and-camera-movement">Animation</a> ·
  <a href="#run-scene-pipe">Run a script</a> ·
  <a href="#run-the-playground">Playground</a> ·
  <a href="#embed-workbench-in-react">React</a> ·
  <a href="docs/guides/studio-agent-js-api.md">Agent API</a> ·
  <a href="MIGRATION.md">Migration</a> ·
  <a href="LICENSE">Apache-2.0</a>
</p>

**Describe a shape or a movement in Pipe, then refine it in Workbench.** Round every vertical edge with `bevel("vertical", 0.38, 8)` or make a character turn along a curved path with `follow(route, orient=true)`. You and your AI agent work on the same scene. Every modifier, animation clip, and camera keyframe stays editable.

| Task | Where to run it | Example |
| --- | --- | --- |
| Reshape a selected solid | Geometry Pipe in **Advanced modeling**. Local Z points up. | [Flange with four mounting holes](#semantic-modeling) |
| Direct models, characters, paths, and cameras | Scene Pipe through the CLI or `api.pipe`. World Y points up. | [Low-angle tracking shot](#character-animation-and-camera-movement) · [Script](examples/pipe/character-walk.pipe) |

Try the [wall and door example](examples/pipe/wall-door.pipe) in Scene Pipe. Change the door width and locate its jamb again using the same semantic query. [Inspect a proposed edit](.claude/skills/studio-agent/references/studio-2.md#semantic-edits) before applying it. The [storage benchmarks](docs/verification/m31-a.md) explain the current geometry limits.

## Semantic modeling

Editable meshes support multi-segment bevels, region and normal extrusion, and source-aware joining and separation. Inspect the mesh after each edit to refresh element IDs.

![A Pipe script beside the flange it generates, with rounded corners, four mounting holes, and a stepped bore in the central hub](docs/images/dreambird-semantic-modeling-en.png)

Select edges by what they have in common. In this example, `bevel("vertical", 0.38, 8)` finds the four upright edges of the plate by direction. You can change the plate dimensions without looking up new edge IDs. Then `radial(4)` arranges four copies of a cylinder around the center, and a single `cut` drills all four holes.

<details>
<summary><strong>Build the flange in Workbench</strong></summary>

[Start the Playground](#run-the-playground), create a native box, and select it. Open **Advanced modeling** in the properties panel, paste the script, and click **Apply**. Dimensions are in meters, with Z pointing up.

```text
hub = cyl(0.78, 0.7, 64, z0=0.25)
bolt = cyl(0.15, 1, z0=-0.1)
  | move(1, 1, 0) | radial(4)
result = box(2.8, 2.8, 0.36)
  | bevel("vertical", 0.38, 8)
  | union(hub)
  | cut(cyl(0.6, 1, 64, z0=0.8))
  | cut(cyl(0.44, 2, 64, z0=-0.1))
  | cut(bolt)
```

**Try widening the holes.** Edit the modifier and change the radius on the second line from `0.15` to `0.2`. All four holes grow together. Workbench stores the script as one modifier, so one undo restores the previous size.

This script builds a new shape with `box(...)`. To work on existing geometry, use `base` to refer to the previous result. DreamBird’s Rust/WebAssembly kernel generated the geometry in the illustration. The materials and lighting were set up in Blender.

</details>

<details>
<summary><strong>Create the same flange and assign a material with Scene Pipe</strong></summary>

In a [host with modeling enabled](#embed-workbench-in-react), get `api` from `useWorkbench()` and put the geometry script above into a string named `geometry`. The `solid()` command commits the base and its first modifier together. The `material()` command sets the color and roughness of the first material slot.

```js
await api.ready
const script = `part = solid(${JSON.stringify(geometry)})
  | material("#2288cc", roughness=0.4)`
const plan = await api.pipe.validate({script})
const {objects} = await api.pipe.execute({script, expectedRevision: plan.revision})
console.log(await api.modeling.inspect({objectId: objects.part}))
```

</details>

To edit an existing model in batches, read its face labels and revision with `modeling.inspect()`, then submit modifiers with `modeling.apply()`. For example, use `selector: "top"` to extrude a unique top face. You can undo an entire `modeling.apply()` call in one step.

[Geometry Pipe and presets](packages/workbench/SCENE.md#%E9%AB%98%E7%BA%A7%E5%BB%BA%E6%A8%A1) · [Face selection and batch edits](packages/workbench/SCENE.md#%E5%8E%9F%E7%94%9F%E5%BB%BA%E6%A8%A1-api-%E4%B8%8E%E9%9D%99%E6%80%81%E8%B5%84%E4%BA%A7) · [JavaScript modeling examples](docs/guides/studio-agent-js-api.md#%E5%8E%9F%E7%94%9F%E5%8F%AF%E7%BC%96%E8%BE%91%E5%BB%BA%E6%A8%A1)

## Character animation and camera movement

**The character walks toward the lens, strides past it, and turns away.** The skeletal animation supplies the gait. A path clip controls position and heading, while the camera tracks sideways on its own keyframes.

![A top view shows the curved gold walking path and straight green camera track alongside the resulting low-angle shot](docs/images/dreambird-character-path-en.webp)

The overhead view uses positions sampled from the scene. Workbench exported the character on the right frame by frame. The grid and timestamps illustrate the camera movement.

**[Open character-walk.pipe](examples/pipe/character-walk.pipe)** · [Run the example](#run-scene-pipe) · [Run the browser tests](#test-the-pipe-examples)

Five control points define the arc. `animate` plays the walk twice, `follow` matches the path clip to the actual animation duration, and `root_motion("auto")` coordinates the movement in the source clip with the path. The camera sits 14 cm above the ground, tilts up about 25°, and travels 1.8 m sideways.

```pipe
seek(0)
actor = model("Male")
route = path([
  (-1.4, 0, -0.55), (-0.85, 0, 0.15),
  (0, 0, 0.42),
  (0.85, 0, 0.15), (1.4, 0, -0.55)
])
actor
  | animate("Mixamo Locomotion - Walking", repeat=2)
  | follow(route, orient=true)
  | root_motion("auto")

shot = camera()
  | position(-0.9, 0.14, 1.58)
  | rotate(24.64, 0, -6.88)
  | fov(82)
  | keyframe("position.x", 0, -0.9)
  | keyframe("position.x", 2.067, 0.9)
  | linear("position.x")
  | active()
play()
```

### Run Scene Pipe

Scene Pipe requires [DreamBird 2.1.0](CHANGELOG.md#210) or later. [Install matching versions of Core and Workbench](#embed-workbench-in-react) or [run the Playground from source](#run-the-playground). Start with a blank scene at least three seconds long. Wait for the built-in `Male` model and `Mixamo Locomotion - Walking` clip to load. Scene Pipe uses meters, seconds, and degrees.

Choose one of the two methods below. Each run creates another set of objects.

**Command line** — Connect Workbench using the [local bridge setup](docs/guides/scene-pipe.md#connect-the-local-playground) and set `STUDIO_API_URL` and `STUDIO_TOKEN`. For the local Playground, set the bridge’s `--cors-origin` to the page origin, usually `http://localhost:8082`. Run these commands from the repository root to check the connection, syntax, variable references, and asset names without modifying the scene.

```sh
client=.claude/skills/studio-agent/scripts/scene-api.mjs
file=examples/pipe/character-walk.pipe
node "$client" health
node "$client" pipe validate "$file"
```

Verify that the scene is connected and validation returns two asset IDs. Replace `7` with the returned `revision`. Workbench will reject the run if someone edits the project between validation and execution.

```sh
node "$client" pipe execute "$file" --revision 7
```

**JavaScript** — Get `api` from `useWorkbench()` in a mounted Workbench and store the Scene Pipe example above in a string named `script`.

```js
await api.ready
const plan = await api.pipe.validate({script})
const result = await api.pipe.execute({script, expectedRevision: plan.revision})
console.log(result.objects, result.stripIds, result.clipIds)
```

The timeline now contains a skeletal animation strip and a path clip lasting about 2.07 seconds. The camera’s X track has two keyframes. The `play()` command waits until playback ends or pauses.

| Try this | Edit the script |
| --- | --- |
| Tighten the framing | Change `fov(82)` to `fov(50)` |
| Ease the camera in and out | Replace `linear("position.x")` with `curve("position.x", 0.42, 0, 0.58, 1)` |
| Export a still at one second | Replace the final `play()` with `still(at=1, width=1280, height=720)` |
| Export the walk as a video | Replace the final `play()` with `video(start=0, end=2.067, fps=30)` |

Export commands return job IDs. Check progress with `api.jobs.get({jobId: result.jobIds[0]})` or wait for completion with `node "$client" wait "$jobId"`.

**If execution stops halfway**, committed edits remain in the scene. Undo them individually or inspect `details.completed` and `details.objects`, then use `object()` to resume without creating duplicates. [Scene Pipe commands and error handling](docs/guides/scene-pipe.md)

### Build the shot step by step in JavaScript

For finer control over the character and camera, start another blank scene and run the next two snippets in order, inside the same async function.

<details>
<summary><strong>1. Walk the character along an arc</strong></summary>

Both snippets share `api` and the variables declared below. If you bring your own assets, choose a character and animation with matching skeletons.

```js
await api.ready
await api.sequence.seek({position: 0})
const models = await api.assets.list({kind: 'model'})
const clips = await api.assets.list({kind: 'animation'})
const actor = models.find(item => item.name === 'Male')
const walk = clips.find(item => item.name === 'Mixamo Locomotion - Walking')
if (!actor || !walk) throw new Error('Example character or walking clip not found')

const {objectId} = await api.models.create({
  assetId: actor.id, position: {x: 0, y: 0, z: 0},
})
const {stripId, endMs} = await api.animationStrips.insert({
  objectId, assetId: walk.id, startMs: 0, repeat: 2,
  rootMotion: {mode: 'auto'},
})
const {pathId} = await api.paths.create({
  at: {x: 0, y: 0, z: 0},
  points: [
    {x: -1.4, y: 0, z: -0.55},
    {x: -0.85, y: 0, z: 0.15},
    {x: 0, y: 0, z: 0.42},
    {x: 0.85, y: 0, z: 0.15},
    {x: 1.4, y: 0, z: -0.55},
  ],
})
await api.characterPathClips.insert({
  objectId, pathId, orient: true, startMs: 0, durationMs: endMs,
  progressCurve: [
    {time: 0, value: 0, interpolation: 'linear'},
    {time: 1, value: 100, interpolation: 'linear'},
  ],
})
```

Five control points define the arc. With `orient: true`, the character faces the direction of travel. The strip starts at zero, so `endMs` also gives the path duration. In the progress curve, `time` is the fraction of the clip elapsed and `value` is the percentage of the path covered.

[Root motion and diagnostics](docs/guides/studio-agent-js-api.md#14-%E5%8A%A8%E7%94%BB%E6%9D%A1) · [Character paths](docs/guides/studio-agent-js-api.md#15-%E8%A7%92%E8%89%B2%E8%B7%AF%E5%BE%84%E7%BB%91%E5%AE%9A) · [Full-body IK](docs/guides/studio-agent-js-api.md#16-fullbody-ik)

</details>

<details>
<summary><strong>2. Track the character with a low, wide-angle camera</strong></summary>

Reuse `objectId`, `stripId`, and `endMs` from step 1. Wait for the animation to load, then move the camera along X. The JavaScript API uses milliseconds for animation strips, seconds for keyframes, and radians for camera rotation.

```js
const sample = {objectId, stripId, timeMs: endMs / 2}
const deadline = performance.now() + 15000
let motion = await api.animationStrips.inspectRootMotion(sample)
while (motion.status === 'loading' && performance.now() < deadline) {
  await new Promise(resolve => setTimeout(resolve, 100))
  motion = await api.animationStrips.inspectRootMotion(sample)
}
if (motion.status !== 'ready') throw new Error(JSON.stringify(motion.diagnostics))
console.log(motion.controls)

const camera = await api.cameras.create({
  transform: {
    position: {x: -0.9, y: 0.14, z: 1.58},
    rotation: {x: 0.43, y: 0, z: -0.12},
  },
})
await api.objects.update({objectId: camera.objectId, props: {fov: 82}})
const track = {objectId: camera.objectId, propPath: ['position', 'x']}
for (const [at, value] of [[0, -0.9], [endMs / 1000, 0.9]]) {
  await api.keyframes.set({...track, at, value})
}
const [start, end] = await api.keyframes.list(track)
await api.keyframes.setCurve({
  ...track, from: start.position, to: end.position, curve: [0, 0, 1, 1],
})
await api.cameras.setActive({objectId: camera.objectId})
await api.view.setShotView({on: true})
await api.sequence.seek({position: 0})
await api.sequence.play()
```

The camera is 14 cm off the ground, tilted up about 25° and rolled about −7°. It travels 1.8 m with an 82° field of view. Set `rotation.z` to `0` to level the horizon. Reading the saved keyframe positions keeps the curve aligned with the timeline’s frame grid. For a curved camera move, [bind the camera to a path](docs/guides/studio-agent-js-api.md#18-%E8%87%AA%E5%AE%9A%E4%B9%89%E8%B7%AF%E5%BE%84%E4%B8%8E%E7%9B%B8%E6%9C%BA%E8%B7%9F%E9%9A%8F).

</details>

## Run the Playground

Use Node.js 22 or 24 and the repository’s pinned pnpm 10.34.7. Run these commands from the repository root.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm playground
```

Open [localhost:8082](http://localhost:8082) in a WebGL 2 browser. The starter scene runs locally without an account or Agent service. The repository includes the modeling kernel’s WebAssembly files.

### Film Courier 01

![The Courier 01 biplane in DreamBird Workbench with the scene tree and six-second timeline visible](docs/images/dreambird-playground-en.png)

1. **Reshape the plane.** Select `Body` in the scene tree and change its width from 3.22 m to 3.5 m. You can also select the wings, landing gear, and clouds individually.
2. **Play the animation.** Press Play on the timeline. Over six seconds, `Propeller` spins twelve times and `Key Light` moves sideways. Scrub the timeline to see how the shadows shift.
3. **Frame the shot.** Select `Shot Camera`. It follows `Dolly Arc` while looking at `Focus`. Adjust the path or target and play the shot again.
4. **Save a copy.** Choose **Download project** from the folder menu or press Ctrl / ⌘ + S. The JSON file stores geometry and animation tracks. Keep local assets separately.

**Returning to the Playground?** The same browser and origin restore your last local save. Download a copy before choosing **Project → Restore starter scene**. Use **Open local scene** to import older `.theatre.json` files. [Playground controls and sync settings](docs/guides/playground.md)

## Embed Workbench in React

[Install matching versions](docs/guides/workbench-embedding.md#1-%E5%AE%89%E8%A3%85) of `@dreamerbird/core` and `@dreamerbird/workbench`. The host needs React and React DOM 19, React Three Fiber 9, and Three.js 0.185 or later.

```bash
pnpm add @dreamerbird/core@2.2.0 @dreamerbird/workbench@2.2.0 \
  react@19 react-dom@19 'three@>=0.185' @react-three/fiber@9
```

This full-screen editor enables native modeling.

```tsx
import {useWorkbench, WorkbenchViewport} from '@dreamerbird/workbench'

export function Editor() {
  const {ready, error, sceneProps} = useWorkbench({
    project: 'Flight',
    modeling: {enabled: true},
    ui: {locale: 'en', projectName: 'Flight'},
  })
  if (error) return <p role="alert">{error.message}</p>
  if (!ready) return <p>Loading scene…</p>
  return <WorkbenchViewport {...sceneProps} />
}
```

Use one Workbench instance per page. Desktop hosts can manage the scene lifecycle with `mountWorkbench`. For the timeline alone, call `startWorkbench()` from `@dreamerbird/workbench/animation`. [Complete host example](examples/playground/src/main.tsx)

One editor can now serve multiple [local observers](docs/guides/workbench-embedding.md#p1-本地会话预览). Each observer has its own camera, playhead, selection and tools. Hosts can use the local scene adapter to follow confirmed saves.

Hosts can opt into [local human–Agent editing](docs/guides/workbench-embedding.md#p2-本地人机协作预览). One delegated Agent can observe confirmed snapshots and reposition eligible static solids. Human edits take priority. Stale requests fail without changing the scene.

[Two-browser collaboration](docs/guides/workbench-embedding.md#p3-双客户端协作) lets authorized editors take turns moving static solids. The host checks scene revisions, persists receipts and notifies peers. Unconfirmed coordinates stay in the open tab during reconnect.

The unreleased collaboration SDK adds concurrent editing of independent resources. Open the Playground in separate browser profiles using `?collaboration=alice` and `?collaboration=bob`. Use the viewport gizmo to move separate objects, then try editing the same object to see how a lease protects an active edit. Undo and redo apply the author's reversible transforms while preserving unrelated remote changes. [Collaboration SDK guide](docs/guides/collaboration-sdk.md)

The SDK candidate supports atomic timeline edits across numeric camera, path and model transform tracks. Select up to 64 keys to move or delete them together. Copy and paste use the active editing session. The shared structure panel can change a display name while preserving the object key.

Run `DREAMBIRD_COLLABORATION=1 pnpm playground` for the reference host. Use `?collaboration=local` to try the same editing commands offline. A shared project with one editor still commits through the authority. The [integration guide](docs/guides/collaboration-host-integration.md) describes delegated Agent writes, permission checks and recovery. Pair Worker protocol 26 with ABI 25 when upgrading.

Node.js agents can join the same shared scene through `@dreamerbird/workbench/collaboration`. They get revision-tagged observations and can run supported Scene Pipe operations on transforms, meshes, modifiers, poses and animation. Each agent uses its own host-issued session and grant. The host provides authentication, storage and transport, and can supply a renderer for image observations. [Headless guide](docs/guides/headless-collaboration.md) · [Host integration](docs/guides/collaboration-host-integration.md)

## Code and documentation

| Module | What it does | Resources |
| --- | --- | --- |
| [Workbench](packages/workbench) | 3D viewport, timeline, characters, and cameras | [Embedding](docs/guides/workbench-embedding.md) · [Export](packages/workbench/SCENE.md) |
| [Core](packages/core) | Project state, keyframe evaluation, and playback | [Public API](packages/core/etc/core.api.md) |
| [Modeling](packages/modeling) | Rust geometry kernel, WebAssembly, and worker | [Kernel and tests](packages/modeling/README.md) |
| [Scene Pipe](examples/pipe/character-walk.pipe) | Script models, character animation, camera movement, and exports | [Command reference](docs/guides/scene-pipe.md) · [Tests](#test-the-pipe-examples) |
| [Workbench Bridge](packages/workbench-bridge) | Give external agents HTTP access to an open scene | [HTTP API](docs/guides/studio-agent-http.md) · [Skill](.claude/skills/studio-agent/SKILL.md) |
| [Collaboration SDK](packages/workbench/src/scene/collaboration) | Resource leases, conditional edits, personal history and headless sessions | [Operation matrix and verification](docs/plans/P4-P7-collaboration.md) |
| [Playground](examples/playground) | Browser host with local project storage | [Starter scene source](examples/playground/src/playgroundScene.ts) |

## Test the Pipe examples

After installing dependencies, run the [Pipe unit tests](packages/workbench/src/scene/agent/commands/pipe.test.ts) from the repository root. They cover argument validation, missing or ambiguous assets, revision conflicts, path timing, and partial results after an error.

```sh
pnpm exec jest --runInBand --runTestsByPath packages/workbench/src/scene/agent/commands/pipe.test.ts
```

Install Chromium before the first browser run. Playwright starts an isolated Playground and HTTP bridge with a test scene and handles the token for you.

```sh
pnpm --filter dreambird-playground exec playwright install chromium
pnpm test:e2e --project=chromium --grep 'scene Pipe|camera edits keep'
```

| Browser test | What it checks |
| --- | --- |
| [Character and tracking shot](examples/playground/src/scene-pipe.e2e.ts) | Runs the scene script on this page, samples the character and camera at three times, and checks that the still and video exports contain data |
| [Modeling and materials](examples/playground/src/scene-pipe.e2e.ts) | Reads the flange script above and checks the native modifier, material color, and roughness |
| [Camera keyframes](examples/playground/src/scene-pipe.e2e.ts) | Applies a Bézier curve and checks the playhead and rotation after writing keyframes |
| [CLI and HTTP bridge](examples/playground/src/agent-skill.e2e.ts) | Compares this README with the `.pipe` file, validates and executes it through the CLI, and reads back the character’s path binding |

<details>
<summary>Type checking, Playground build, and interaction tests</summary>

```sh
pnpm typecheck
pnpm --filter dreambird-playground build
pnpm test:e2e --project=chromium playground.e2e.ts
```

</details>

## License and credits

DreamBird is based on [Theatre.js](https://github.com/theatre-js/theatre) and licensed under the [Apache License 2.0](LICENSE). Third-party libraries, models, animations, and poses retain their own licenses and credits. See the [Workbench third-party notices](packages/workbench/NOTICE.scene.md).
