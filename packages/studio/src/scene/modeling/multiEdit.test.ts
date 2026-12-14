import type * as Commands from './commands'
import type * as Selection from './selection'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {
  Mesh,
  PerspectiveCamera,
  Scene,
  Vector2,
  Vector3,
  type WebGLRenderer,
} from 'three'
import {patchSettings} from '../viewportSettings'
import {
  appendEffect,
  box,
  decode,
  encode,
  initialSize,
  validEffect,
} from './document'
import {solveGesture} from './gesture'
import {bindKernel, InvalidGeometry, type Packet} from './kernel'
import {bindMesh} from './mesh'
import {beginGroupGesture, groupEdits, groupSelection} from './multiEdit'
import {ModelingRuntime} from './runtime'

const picks = jest.fn()
jest.mock('../boxSelectPicking', () => ({pickFeatureIds: picks}))
jest.mock('../../runtime', () => ({
  getProjectUserEditing: () => ({
    readOnly: false,
    guard: () => () => true,
    onCancel: () => () => {},
  }),
}))
jest.mock('../agent/propAccess', () => ({isPropSequenced: () => false}))
jest.mock('@dreamerbird/core', () => ({getStudioSync: () => mockStudio}))
const mockStudio = {
  selection: [] as object[],
  transaction: jest.fn(),
}
const {bindSolid, changeTogether} =
  jest.requireActual<typeof Commands>('./commands')
const {faceSelection} = jest.requireActual<typeof Selection>('./selection')
const triangle: Packet = {
  positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
  normals: new Float32Array(9),
  uv: new Float32Array(6),
  indices: new Uint32Array([0, 1, 2]),
  triangleToFace: new Uint32Array([0]),
  edgeEndpoints: new Uint32Array([0, 1, 1, 2, 2, 0]),
}

function setup(packet = triangle) {
  const runtime = new ModelingRuntime({enabled: true})
  const evaluate = jest.spyOn(runtime, 'evaluate').mockResolvedValue(packet)
  const members = [-2, 2].map((x) => {
    const value = {modelingDocument: encode(box), modelingParams: initialSize}
    const obj = {
      address: {projectId: 'test'},
      value,
      props: {modelingDocument: value},
      sheet: {sequence: {position: 0}},
      onValuesChange: () => () => {},
    } as unknown as Parameters<typeof bindSolid>[0]
    const mesh = new Mesh()
    bindMesh(mesh, packet)
    mesh.position.x = x
    if (x > 0) {
      mesh.rotation.z = Math.PI / 2
      mesh.scale.set(2, 3, 1)
    }
    const faces = faceSelection(mesh, () => {})
    const apply = jest.fn()
    const controller = bindSolid(obj, runtime, apply, () => {}, true, {
      shape: box,
      size: initialSize,
      mesh: packet,
    })
    return {controller, faces, apply}
  })
  mockStudio.selection = members.map((m) => m.controller.object)
  mockStudio.transaction.mockReset().mockImplementation((write) =>
    write({
      set: (value: {modelingDocument: string}, document: string) => {
        value.modelingDocument = document
      },
    }),
  )
  const group = groupSelection(members)
  const edits = members.map(({controller}) => ({
    controller,
    revision: controller.revision(),
    solid: {
      size: initialSize,
      shape: appendEffect(box, {
        kind: 'move',
        anchors: [0, 0, 0],
        delta: [1, 0, 0],
      }),
    },
  }))
  return {members, group, edits, evaluate}
}
const camera = new PerspectiveCamera(60, 4 / 3, 0.01, 100)
camera.position.z = 8
const rect = {left: 0, top: 0, width: 10, height: 10}
const gl = {} as WebGLRenderer
const scene = new Scene()

test('box picks visit all meshes, replace clicks clear peers, and selection commands stay in sync', () => {
  const {
    members,
    group: {faces},
  } = setup()
  faces.toggle('vertex')
  picks.mockReturnValueOnce([1]).mockReturnValueOnce([2])
  faces.pick(gl, scene, camera, rect, 'replace')
  expect(faces.read()?.count).toBe(2)
  expect(faces.read()).toBe(faces.read())
  picks.mockReturnValueOnce([]).mockReturnValueOnce([1])
  faces.pick(gl, scene, camera, rect, 'replace', 8)
  expect(members.map((m) => m.faces.read()?.count)).toEqual([0, 1])
  picks.mockReturnValueOnce([2])
  faces.pick(gl, scene, camera, rect, 'toggle', 8)
  expect(faces.read()?.count).toBe(2)
  faces.toggle('edge')
  faces.toggleXray()
  faces.select('all')
  expect(faces.read()).toMatchObject({mode: 'edge', count: 6, xray: true})
  faces.stop()
  expect(members.every((m) => !m.faces.read())).toBe(true)
})

test.each(['G', 'R', 'S'] as const)(
  '%s applies one world transform to differently oriented and scaled meshes',
  (tool) => {
    const {members, group} = setup()
    group.faces.toggle('vertex')
    picks.mockReturnValueOnce([1]).mockReturnValueOnce([1])
    group.faces.pick(gl, scene, camera, rect, 'replace')
    const canvas = {
      getBoundingClientRect: () => ({...rect, width: 800, height: 600}),
    } as HTMLCanvasElement
    patchSettings(canvas, {proportional: true})
    const g = beginGroupGesture(tool, members, group, canvas, camera)!
    const {solid} = solveGesture(g, {
      axis: 'X',
      cursor: new Vector2(),
      digits: '2',
      snap: false,
      fine: false,
      radius: 3,
    })
    const result = groupEdits(g, solid)
    expect(result).toHaveLength(2)
    result.forEach(({solid}, i) => {
      const effect = solid.shape.effects![0]
      expect(effect).toMatchObject({radius: 3})
      expect(validEffect(effect)).toBe(true)
      const matrix = members[i].faces.mesh.matrixWorld
      if (effect.kind === 'move') {
        const delta = new Vector3()
          .fromArray(effect.delta)
          .applyMatrix3(g.members![i].basis)
        expect(delta.distanceTo(new Vector3(2, 0, 0))).toBeLessThan(1e-8)
      } else if (effect.kind === 'rotate' || effect.kind === 'scale') {
        expect(
          new Vector3()
            .fromArray(effect.pivot!.values)
            .applyMatrix4(matrix)
            .length(),
        ).toBeLessThan(1e-8)
        if (i === 1) expect(effect.basis).toEqual(g.members![i].basis.toArray())
      } else throw new Error('Expected transform')
    })
  },
)

test('all exact documents share a single undo transaction', async () => {
  const {members, edits} = setup()
  expect(await changeTogether(edits, false, () => true)).toBe(true)
  expect(mockStudio.transaction).not.toHaveBeenCalled()
  expect(await changeTogether(edits, true, () => true)).toBe(true)
  expect(mockStudio.transaction).toHaveBeenCalledTimes(1)
  for (const {controller} of members) {
    expect(
      decode(controller.object.value.modelingDocument)?.effects?.[0].kind,
    ).toBe('move')
    expect(controller.isExact()).toBe(true)
  }
})

test.each([false, true])(
  'a rejected member rolls back all previews (exact=%s)',
  async (exact) => {
    const {edits, evaluate, members} = setup()
    await changeTogether(edits, false, () => true)
    const failedDraft = {...triangle}
    evaluate
      .mockResolvedValueOnce(failedDraft)
      .mockRejectedValueOnce(new InvalidGeometry())
    expect(await changeTogether(edits, exact, () => true)).toBe(false)
    expect(mockStudio.transaction).not.toHaveBeenCalled()
    for (const {controller, apply} of members) {
      expect(controller.isExact()).toBe(true)
      expect(controller.read().shape).toEqual(box)
      expect(apply.mock.calls.some(([value]) => value === failedDraft)).toBe(
        false,
      )
    }
  },
)

test('revalidates earlier worker results at the transaction boundary', async () => {
  const {edits, evaluate, members} = setup()
  let release!: (packet: Packet) => void
  evaluate.mockResolvedValueOnce(triangle).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve
      }),
  )
  const saving = changeTogether(edits, true, () => true)
  await Promise.resolve()
  mockStudio.selection.shift()
  release(triangle)
  expect(await saving).toBe(false)
  expect(mockStudio.transaction).not.toHaveBeenCalled()
  expect(members.every(({controller}) => controller.isExact())).toBe(true)
})

test('serialized whole-mesh scaling replays about one world pivot in the native kernel', () => {
  const solve = bindKernel(
    new WebAssembly.Instance(
      new WebAssembly.Module(readFileSync(join(__dirname, 'kernel.wasm'))),
    ),
  )
  const {members, group} = setup(solve(initialSize))
  group.faces.toggle('vertex')
  group.faces.select('all')
  const canvas = {
    getBoundingClientRect: () => ({...rect, width: 800, height: 600}),
  } as HTMLCanvasElement
  const g = beginGroupGesture('S', members, group, canvas, camera)!
  const solved = solveGesture(g, {
    axis: 'X',
    digits: '2',
    snap: false,
    fine: false,
    cursor: new Vector2(),
  })
  const edits = groupEdits(g, solved.solid)
  // The centres of the two meshes start at -2 and 0.5 after the second's
  // quarter-turn and nonuniform scale. Their shared median is -0.75.
  edits.forEach(({solid}, i) => {
    const mesh = members[i].faces.mesh
    const data = solve(initialSize, decode(encode(solid.shape))!)
    const x = []
    for (let offset = 0; offset < data.positions.length; offset += 3)
      x.push(
        new Vector3()
          .fromArray(data.positions, offset)
          .applyMatrix4(mesh.matrixWorld).x,
      )
    expect((Math.min(...x) + Math.max(...x)) / 2).toBeCloseTo(i ? 1.75 : -3.25)
  })
})

test('cancelling during exact evaluation drops late replies and leaves no history', async () => {
  const {edits, evaluate, members} = setup()
  await changeTogether(edits, false, () => true)
  let release!: (result: Packet) => void
  let active = true
  evaluate.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve
      }),
  )
  const saving = changeTogether(edits, true, () => active)
  await Promise.resolve()
  active = false
  members.forEach(({controller}) => controller.cancel())
  release(triangle)
  expect(await saving).toBe(false)
  expect(mockStudio.transaction).not.toHaveBeenCalled()
  expect(members.every(({controller}) => controller.isExact())).toBe(true)
})

test('a failed transaction restores the previous revisions and packets', async () => {
  const {edits, members} = setup()
  mockStudio.transaction.mockImplementationOnce((write) =>
    write({
      set: () => {
        throw new Error('write failed')
      },
    }),
  )
  expect(await changeTogether(edits, true, () => true)).toBe(false)
  members.forEach(({controller}, i) => {
    expect(controller.revision()).toBe(edits[i].revision)
    expect(controller.isExact()).toBe(true)
  })
})
