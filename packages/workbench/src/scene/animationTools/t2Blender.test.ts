import {execFileSync} from 'node:child_process'
import {mkdirSync, writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {Group, PerspectiveCamera, Vector3} from 'three'
import {sampleActionEditorChannels} from '../actionEditor/keys'
import type {ActionEditorChannel} from '../actionEditor/keys'
import {registerCameraLens, updateCameraLens} from '../cameraLens'
import {resolveShotCameraPathOrientation} from '../followPath'
import {createPlacementTransform} from '../placementTransform'
import {createPrimitive} from '../primitives'

// The inputs are shared, but neither evaluator sees the other's output.
const rig = {
  position: [1.5, -1, 2],
  rotation: [0.24, -0.65, 0.1],
  scale: [1.25, 0.8, 1.1],
}
const box = {
  position: [0, 0, 0],
  rotation: [-0.72, 0.12, -0.28],
  scale: [-0.6, 1.2, 2],
}
const keys = [
  {frame: 2, position: [-1, 0, 1], handles: [0.2, 1.6, 0.75, -0.4]},
  {frame: 14, position: [2, 1, -1], handles: [0.35, 1.8, 0.85, 0.6]},
  {frame: 32, position: [2, -2, 0]},
] as const
const fps = 25
// Include extrapolation, subframes near steps and backwards seeks.
const frames = [0, 2, 4.5, 8, 13.75, 14, 15, 25, 31.75, 32, 42, 19.5, 8]
const eye = [4, 3.5, 8]
const shots = (['AUTO', 'HORIZONTAL', 'VERTICAL'] as const).flatMap(
  (sensorFit) =>
    [true, false].map((portrait) => ({
      sensorFit,
      sensorWidth: 36,
      sensorHeight: 24,
      focalLength: portrait ? 35 : 55,
      near: 0.1,
      far: 300,
      width: portrait ? 720 : 1920,
      height: portrait ? 1280 : 1080,
    })),
)

type Frame = {
  position: number[]
  world: number[]
  corners: number[][]
  camera: number[]
}

function blender(): {frames: Frame[]; projections: number[][]} {
  const script = resolve(
    __dirname,
    '../../../../../tests/scenes/blender/reference.py',
  )
  const output = execFileSync(
    process.env.BLENDER_BIN || 'blender',
    [
      '--background',
      '--factory-startup',
      '--threads',
      '1',
      '--python-exit-code',
      '1',
      '--python',
      script,
      '--',
      JSON.stringify({fps, frames, keys, rig, box, eye, shots}),
    ],
    {encoding: 'utf8', timeout: 60_000},
  )
  const line = output.split('\n').find((s) => s.startsWith('T2='))
  if (!line) throw new Error(`Missing Blender scene results\n${output}`)
  return JSON.parse(line.slice(3))
}

function workbenchFrames(): Frame[] {
  const parent = new Group()
  const child = new Group()
  const mesh = createPrimitive('box')
  parent.add(child)
  child.add(mesh)
  const xyz = (v: readonly number[]) => new Vector3().fromArray(v)
  const transform = (v: typeof rig) => ({
    position: xyz(v.position),
    rotation: xyz(v.rotation),
    scale: xyz(v.scale),
  })
  const channels: ActionEditorChannel[] = [
    {
      kind: 'position',
      keys: keys.map((k) => ({
        id: String(k.frame),
        timeMs: (k.frame * 1000) / fps,
        value: xyz(k.position),
        componentCurves:
          'handles' in k
            ? {
                'position.x': {interpolation: 'bezier', handles: k.handles},
                'position.y': {interpolation: 'linear'},
                'position.z': {interpolation: 'hold'},
              }
            : undefined,
      })),
    },
  ]
  createPlacementTransform()(
    parent,
    transform(rig),
    undefined,
    undefined,
    0,
    false,
    true,
  )
  const update = createPlacementTransform()
  const camera = new PerspectiveCamera()
  camera.position.fromArray(eye)
  const vertices = mesh.geometry.getAttribute('position')
  return frames.map((frame) => {
    const {object} = sampleActionEditorChannels(channels, (frame * 1000) / fps)
    update(child, transform(box), object, undefined, 0, false, false)
    const aim = new Vector3().setFromMatrixPosition(child.matrixWorld)
    camera.quaternion.copy(
      resolveShotCameraPathOrientation(
        {},
        null,
        camera.position,
        camera.up,
        aim,
      )!,
    )
    camera.updateMatrixWorld()
    return {
      position: child.position.toArray(),
      world: child.matrixWorld.toArray(),
      corners: Array.from({length: vertices.count}, (_, i) =>
        new Vector3()
          .fromBufferAttribute(vertices, i)
          .applyMatrix4(mesh.matrixWorld)
          .toArray(),
      ),
      camera: camera.matrixWorld.toArray(),
    }
  })
}

function maxDelta(a: number[], b: number[]) {
  expect(a).toHaveLength(b.length)
  return Math.max(...a.map((v, i) => Math.abs(v - b[i])))
}

// Three duplicates vertices at face seams. Compare both directions so
// omitted corners and extra vertices both contribute to the error.
function directedDistance(a: number[][], b: number[][]) {
  return Math.max(
    ...a.map((p) =>
      Math.min(
        ...b.map((q) =>
          new Vector3().fromArray(p).distanceTo(new Vector3().fromArray(q)),
        ),
      ),
    ),
  )
}

const metrics: {name: string; value: number; limit: number; unit: string}[] = []
function check(name: string, errors: number[], unit: string, limit: number) {
  const value = Math.max(...errors)
  metrics.push({name, value, unit, limit})
  expect(Number.isFinite(value)).toBe(true)
  expect(value).toBeLessThanOrEqual(limit)
}

// The scene runner always sets SCENE_REPORT_DIR. Plain Jest needs no external binary.
const describeBlender =
  process.env.SCENE_REPORT_DIR || process.env.BLENDER_BIN
    ? describe
    : describe.skip

describeBlender('T2 Blender headless', () => {
  let reference: ReturnType<typeof blender>
  let actual: Frame[]
  beforeAll(() => {
    reference = blender()
    expect(reference.frames).toHaveLength(frames.length)
    expect(reference.projections).toHaveLength(shots.length)
    actual = workbenchFrames()
  }, 65_000)

  afterAll(() => {
    const dir = process.env.SCENE_REPORT_DIR
    if (dir && metrics.length) {
      mkdirSync(dir, {recursive: true})
      writeFileSync(resolve(dir, 't2.json'), JSON.stringify(metrics, null, 2))
    }
  })

  test('T2 position F-curves with free handles, linear and constant segments', () => {
    check(
      'F-curve max error',
      actual.map((f, i) => maxDelta(f.position, reference.frames[i].position)),
      'scene units',
      1e-5,
    )
  })
  test('T2 nested placement with reflected and nonuniform scales', () => {
    check(
      'World matrix max error',
      actual.map((f, i) => maxDelta(f.world, reference.frames[i].world)),
      'absolute',
      2e-5,
    )
  })
  test('T2 transformed primitive geometry', () => {
    check(
      'Cube Hausdorff distance',
      actual.map((f, i) => {
        const corners = reference.frames[i].corners
        return Math.max(
          directedDistance(f.corners, corners),
          directedDistance(corners, f.corners),
        )
      }),
      'scene units',
      2e-5,
    )
  })
  test('T2 animated camera aim vs TRACK_TO', () => {
    check(
      'Tracking matrix max error',
      actual.map((f, i) => maxDelta(f.camera, reference.frames[i].camera)),
      'absolute',
      1e-5,
    )
  })
  test('T2 camera projections for three sensor fits and both aspect orientations', () => {
    check(
      'Projection matrix max error',
      shots.map((shot, i) => {
        const camera = new PerspectiveCamera(
          50,
          shot.width / shot.height,
          shot.near,
          shot.far,
        )
        const release = registerCameraLens(camera, () => ({...shot, fov: 50}))
        updateCameraLens(camera)
        release()
        return maxDelta(
          camera.projectionMatrix.toArray(),
          reference.projections[i],
        )
      }),
      'absolute',
      1e-5,
    )
  })
})
