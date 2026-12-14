import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {Box3, Matrix4, PerspectiveCamera, Vector2, Vector3} from 'three'
import {bindKernel} from './kernel'
import {box, initialSize, decode, encode} from './document'
import {primitiveKinds, primitiveSolid} from './primitiveModel'
import {
  operationCode,
  presetFields,
  segmentedPrimitives,
  validOperation,
} from './recipes'
import {
  applyControl,
  operationHandles,
  toolDefaults,
  lineCut,
  viewportRay,
  appendPoint,
  solidTools,
} from './viewportControls'

const solve = bindKernel(
  new WebAssembly.Instance(
    new WebAssembly.Module(readFileSync(join(__dirname, 'kernel.wasm'))),
  ),
)
const bounds = new Box3(new Vector3(-0.5, 0, -0.5), new Vector3(0.5, 1, 0.5))
const base = {size: initialSize, shape: box}

test.each(solidTools)(
  '%s uses a valid initial modifier and stable id on drag',
  (op) => {
    const effect = toolDefaults(op, bounds)
    const solid = applyControl(base, effect)!
    const model = operationHandles(effect, bounds, 'X')
    const h = model.handles[0]
    const changed = applyControl(solid, h.change(h.value + 0.03), 'op1')!
    expect(changed.shape.effects).toHaveLength(1)
    expect(decode(encode(changed.shape))).toEqual(changed.shape)
    expect(solve(initialSize, changed.shape).indices.length).toBeGreaterThan(0)
    expect(applyControl(solid, h.change(h.value), 'missing')).toBeUndefined()
  },
)

test.each(primitiveKinds)(
  'reopens %s with dimensional controls and preserves tessellation',
  (kind) => {
    const solid = primitiveSolid(kind, initialSize, 12)
    const step = solid.shape.effects![0]
    if (step.kind !== 'operation') throw Error()
    const handles = operationHandles(step, bounds, 'Y').handles
    expect(handles.length).toBeGreaterThan(0)
    for (const h of handles) {
      expect(h.point.toArray().every(Number.isFinite)).toBe(true)
      expect(h.change(h.value)).toEqual(step)
    }
    if (segmentedPrimitives.includes(kind)) {
      expect(presetFields(operationCode(step)).fields.segments).toEqual('12')
      expect(
        validOperation({...step, params: {...step.params, segments: 2}}),
      ).toBe(false)
      const other = primitiveSolid(kind, initialSize, 18)
      expect(solve(initialSize, other.shape).indices.length).not.toEqual(
        solve(initialSize, solid.shape).indices.length,
      )
    }
  },
)

test('two-pointer positions create an oblique cutting plane; drill through the entire solid', () => {
  const camera = new PerspectiveCamera(55, 1, 0.1, 100)
  camera.position.set(0, 0.5, 4)
  camera.updateMatrixWorld()
  const ray = viewportRay(camera, new Matrix4(), {
    width: 800,
    height: 800,
  } as DOMRect)
  const effect = lineCut(
    toolDefaults('bisect', bounds),
    ray,
    new Vector2(200, 300),
    new Vector2(600, 500),
  )!
  const shape = applyControl(base, effect)!.shape
  const report = (shape: typeof box) =>
    JSON.parse(
      Buffer.from(
        solve(initialSize, shape, {format: 'json'}).artifact!,
      ).toString(),
    ).metrics
  expect(report(shape).volume).toBeCloseTo(0.5, 4)
  const drill = toolDefaults('cut', bounds)
  expect(report(applyControl(base, drill)!.shape).volume).toBeCloseTo(
    1 - Math.PI / 144,
    3,
  )
  expect(appendPoint(drill, ray, new Vector2(400, 400), 'X')).toBeUndefined()
})
