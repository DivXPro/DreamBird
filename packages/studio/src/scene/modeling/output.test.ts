import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {getProject, privateAPI} from '@dreamerbird/core'
import {Mesh, Scene, Vector3} from 'three'
import {bindKernel, type Packet} from './kernel'
import {bindSolid} from './commands'
import {ensureExactGeometry, registerSolid} from './output'
import {bindMesh} from './mesh'
import {faceSelection} from './selection'
import {appendEffect, encode} from './document'
import {ModelingRuntime} from './runtime'
import {modelingService, type ModelingServiceOptions} from './agentService'

jest.mock('../../runtime', () => ({
  getProjectUserEditing: () => ({readOnly: true, onCancel: () => () => {}}),
}))
jest.mock('../agent/propAccess', () => ({}))
const solve = bindKernel(
  new WebAssembly.Instance(
    new WebAssembly.Module(readFileSync(join(__dirname, 'kernel.wasm'))),
  ),
)
let serial = 0
function mount() {
  const scene = new Scene(),
    mesh = new Mesh()
  scene.add(mesh)
  const runtime = new ModelingRuntime()
  const evaluate = jest
    .spyOn(runtime, 'evaluate')
    .mockImplementation(async (_target, size, _preview, shape) =>
      solve(size, shape),
    )
  const sequence = getProject('Output ' + ++serial).sheet('Scene').sequence
  const value = {
    modelingDocument: encode({
      kind: 'box',
      openings: [
        {
          id: 'opening01',
          enabled: true,
          centerX: 0,
          width: 1,
          height: 2.25,
          bottom: 0,
        },
      ],
    }),
    modelingParams: {width: 4, height: 3, depth: 0.25},
  }
  const obj = {
    address: {projectId: 'test'},
    sheet: {sequence},
    value,
    onValuesChange: () => () => {},
  } as unknown as Parameters<typeof bindSolid>[0]
  const controller = bindSolid(
    obj,
    runtime,
    (p) => bindMesh(mesh, p),
    jest.fn(),
    true,
  )
  const unmount = registerSolid(scene, 'wall', {controller, mesh, id: 'wall'})
  runtime.mount('wall', scene, controller, faceSelection(mesh, jest.fn()))
  return {mesh, scene, controller, evaluate, sequence, value, unmount, runtime}
}
function volume(mesh: Mesh) {
  const geometry = mesh.geometry
  const point = (i: number) =>
    new Vector3().fromBufferAttribute(
      geometry.attributes.position,
      geometry.index!.getX(i),
    )
  let sum = 0
  for (let i = 0; i < geometry.index!.count; i += 3)
    sum += point(i).dot(point(i + 1).cross(point(i + 2))) / 6
  return sum
}
test('48 exact WASM wall frames, random seek and transform-only reuse without another RAF', async () => {
  const {mesh, scene, sequence, value, evaluate, controller} = mount()
  for (const frame of [...Array.from({length: 48}, (_, i) => i), 43, 0, 17]) {
    sequence.position = frame / 24
    const height = 3 + frame / 48
    value.modelingParams = {...value.modelingParams, height}
    await ensureExactGeometry(scene, frame)
    expect(volume(mesh)).toBeCloseTo(height - 0.5625, 6)
    expect(mesh.geometry.boundingBox!.max.y).toBeCloseTo(height, 6)
    expect(controller.isExact()).toBe(true)
  }
  const calls = evaluate.mock.calls.length
  mesh.scale.set(1, 3, 0.4)
  mesh.rotation.z = 0.25
  await ensureExactGeometry(scene, 17)
  expect(evaluate).toHaveBeenCalledTimes(calls)
})
test('an invalid interpolated opening keeps the last mesh, blocks capture and recovers', async () => {
  const {mesh, scene, sequence, value, controller} = mount()
  await ensureExactGeometry(scene, 0)
  sequence.position = 24 / privateAPI(sequence).subUnitsPerUnit
  value.modelingParams = {...value.modelingParams, height: 2}
  await expect(ensureExactGeometry(scene, 24)).rejects.toMatchObject({
    code: 'INVALID_STATE',
    details: {key: 'wall', frame: 24, parameters: {height: 2}},
  })
  expect(controller.read().failedFrame).toBe(24)
  expect(volume(mesh)).toBeCloseTo(2.4375, 6)
  value.modelingParams = {...value.modelingParams, height: 4}
  await ensureExactGeometry(scene, 25)
  expect(volume(mesh)).toBeCloseTo(3.4375, 6)
  expect(controller.read().failedFrame).toBeUndefined()
})
test('cancel prevents a late reply from binding, and replacement during evaluation rejects capture', async () => {
  const {mesh, scene, value, evaluate, unmount} = mount()
  await ensureExactGeometry(scene, 0)
  const abort = new AbortController()
  let reply!: (p: Packet) => void
  evaluate.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        reply = resolve
      }),
  )
  value.modelingParams = {...value.modelingParams, height: 9}
  const capturing = ensureExactGeometry(scene, 1, abort.signal)
  abort.abort()
  reply(solve(value.modelingParams))
  await expect(capturing).rejects.toMatchObject({name: 'AbortError'})
  expect(volume(mesh)).toBeCloseTo(2.4375, 6)
  value.modelingParams = {...value.modelingParams, height: 4}
  const removed = ensureExactGeometry(scene, 2)
  unmount()
  await expect(removed).rejects.toMatchObject({code: 'INVALID_STATE'})
})

test('capture rejects a different version even when a newer mesh is ready', async () => {
  const {scene, controller} = mount()
  await ensureExactGeometry(scene, 0)
  const revision = jest.spyOn(controller, 'revision')
  revision.mockReturnValueOnce('before').mockReturnValue('after')
  await expect(ensureExactGeometry(scene, 1)).rejects.toMatchObject({
    code: 'INVALID_STATE',
    details: {frame: 1, reason: 'superseded'},
  })
})

test('cancelling an inspection leaves the shared viewport evaluation intact', async () => {
  const {runtime, mesh, controller, value} = mount()
  const api = modelingService(() => ({runtime}) as ModelingServiceOptions)
  const abort = new AbortController()
  const reading = api.ensure('wall', abort.signal)
  abort.abort()
  await expect(reading).rejects.toMatchObject({name: 'AbortError'})
  expect(controller.isExact()).toBe(true)
  expect(volume(mesh)).toBeCloseTo(value.modelingParams.height - 0.5625, 6)
})

test('Agent prefix lookup shares the mounted frame and evaluates new references offscreen', async () => {
  const {runtime, scene, mesh, controller, evaluate} = mount()
  await ensureExactGeometry(scene, 0)
  const api = modelingService(() => ({runtime}) as ModelingServiceOptions)
  const original = controller.read()
  const packet = controller.packet()
  const count = evaluate.mock.calls.length
  expect(await api.referenceFrame('wall', original)).toBe(packet)
  expect(evaluate).toHaveBeenCalledTimes(count)
  const shape = appendEffect(original.shape, {
    kind: 'linearArray',
    axis: 'X',
    spacing: 6,
    count: 2,
  })
  const prefix = await api.referenceFrame('wall', {shape, size: original.size})
  expect(Object.values(prefix!.origins!)).toContain(
    'opening01:0/op1:linearArray:1',
  )
  expect(evaluate).toHaveBeenCalledTimes(count + 1)
  expect(controller.packet()).toBe(packet)
  expect(controller.read()).toEqual(original)
  expect(volume(mesh)).toBeCloseTo(2.4375, 6)
})
