import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {Box3, Vector3} from 'three'
import {appendEffect, box, decode, encode} from './document'
import {bindKernel} from './kernel'
import {
  deformDefaults,
  deformHandles,
  localToPipe,
  pipeToLocal,
} from './deformHandles'
import type {Operation} from './recipes'

const wasm = new WebAssembly.Module(
  readFileSync(join(__dirname, 'kernel.wasm')),
)
const solve = bindKernel(new WebAssembly.Instance(wasm))
const size = {width: 2, height: 4, depth: 1}
const bounds = new Box3(new Vector3(-1, 0, -0.5), new Vector3(1, 4, 0.5))

function evaluate(effect: Operation) {
  const shape = appendEffect(box, effect)
  const restored = decode(encode(shape))
  expect(restored).toEqual(shape)
  const {positions, indices} = solve(size, restored)
  expect(indices.length).toBeGreaterThan(0)
  expect(positions.every(Number.isFinite)).toBe(true)
  return Array.from({length: positions.length / 3}, (_, i) =>
    new Vector3().fromArray(positions, 3 * i),
  )
}

test.each(['bend', 'twist', 'taper'])(
  '%s uses the deformed kernel end caps and signed drag tangent',
  (op) => {
    const defaults = deformDefaults(op, bounds)
    expect(defaults.params.axis).toBe('z')
    evaluate(defaults)
    for (const axis of ['x', 'y', 'z']) {
      const effect = {...defaults, params: {...defaults.params, axis}}
      const control = deformHandles(effect, bounds, 'Y').handles[0]
      expect(control.direction.length()).toBeCloseTo(1)
      const next = control.change(op === 'taper' ? -0.35 : -20)
      expect(next.params).toMatchObject({axis, segments: 8})
      const mesh = evaluate(next)
      const {guides, handles} = deformHandles(next, bounds, 'Y')
      for (const rail of guides.slice(0, 4)) {
        for (const p of [rail[0], rail[rail.length - 1]]) {
          expect(mesh.some((v) => v.distanceTo(p) < 1e-5)).toBe(true)
        }
      }
      const current = handles[0]
      const adjusted = deformHandles(
        current.change(current.value + 0.001),
        bounds,
        'Y',
      ).handles[0]
      const delta = adjusted.point.clone().sub(current.point)
      expect(delta.dot(current.direction) * current.scale!).toBeCloseTo(
        0.001,
        6,
      )
    }
  },
)

test('lattice uses all eight original corners and edits a single local Z coordinate', () => {
  const effect = deformDefaults('lattice', bounds)
  expect(new Box3().setFromPoints(evaluate(effect))).toEqual(bounds)
  const {guides, handles} = deformHandles(effect, bounds, 'Z')
  expect(guides).toHaveLength(12)
  expect(handles).toHaveLength(8)
  expect(handles[7].point.toArray()).toEqual([1, 4, -0.5])
  const moved = handles[7].change(-0.8)
  expect(
    evaluate(moved).some((v) => v.distanceTo(new Vector3(1, 4, -0.8)) < 1e-5),
  ).toBe(true)
  const changed = deformHandles(moved, bounds, 'X').handles
  expect(changed.slice(0, 7).map((h) => h.point)).toEqual(
    handles.slice(0, 7).map((h) => h.point),
  )
  expect(handles[7].value).toBe(-0.5)
})

test('curve translates between local drag axes and absolute Pipe points', () => {
  const effect = deformDefaults('curve', bounds)
  const original = evaluate(effect)
  const {handles, guides} = deformHandles(effect, bounds, 'Y')
  expect(guides[0]).toEqual(handles.map((h) => h.point))
  expect(handles[1]).toMatchObject({field: 'path', index: 1, value: 2})
  const raised = handles[1].change(2.25)
  const moved = deformHandles(raised, bounds, 'Z').handles[1].change(0.125)
  expect(moved.params.path).toEqual([
    [0, 0, 0],
    [0, -0.125, 2.25],
    [0.8, 0, 4],
  ])
  expect(evaluate(moved)).not.toEqual(original)
  const offAxis = bounds.clone().translate(new Vector3(3, -1, 2))
  const point = offAxis.getCenter(new Vector3())
  expect(pipeToLocal(localToPipe(point))).toEqual(point)
  const shifted = deformDefaults('curve', offAxis)
  expect(deformHandles(shifted, offAxis, 'X').handles[1].point).toEqual(point)
})
