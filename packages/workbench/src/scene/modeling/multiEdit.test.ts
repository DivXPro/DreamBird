import type * as Commands from './commands'
import type * as Selection from './selection'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {
  Mesh,
  OrthographicCamera,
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
  type Shape,
} from './document'
import {solveGesture} from './gesture'
import {knifeScene, knifeSurface} from './knifePath'
import type * as KnifeSession from './knifeSession'
import {bindKernel, bindTopology, InvalidGeometry, type Packet} from './kernel'
import {
  emptyTopology,
  topologyFromPacket,
  topologyShape,
  type EditableRequest,
  type EditableRecord,
} from './editable'
import {editableMeshActions} from './editableMeshTools'
import {continuation} from './continuation'
import {bindMesh} from './mesh'
import {beginGroupGesture, groupEdits, groupSelection} from './multiEdit'
import type * as MeshSession from './meshSession'
import {ModelingRuntime} from './runtime'

const picks = jest.fn()
function buffer(ids: number[], distanceSq = 0) {
  picks.mockReturnValueOnce({ids, distanceSq})
}
jest.mock('../boxSelectPicking', () => ({pickFeatureIds: picks}))
jest.mock('../../runtime', () => ({
  getProjectUserEditing: () => ({
    readOnly: false,
    guard: () => () => true,
    onCancel: () => () => {},
  }),
}))
jest.mock('../agent/propAccess', () => ({isPropSequenced: () => false}))
jest.mock('@dreamerbird/core', () => ({getWorkbenchSync: () => mockStudio}))
const mockStudio = {
  selection: [] as object[],
  transaction: jest.fn(),
}
const {bindSolid, changeTogether} =
  jest.requireActual<typeof Commands>('./commands')
const {faceSelection} = jest.requireActual<typeof Selection>('./selection')
const {meshEditSession, lastMeshBatch} =
  jest.requireActual<typeof MeshSession>('./meshSession')
const triangle: Packet = {
  positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
  normals: new Float32Array(9),
  uv: new Float32Array(6),
  indices: new Uint32Array([0, 1, 2]),
  triangleToFace: new Uint32Array([0]),
  edgeEndpoints: new Uint32Array([0, 1, 1, 2, 2, 0]),
}

function setup(
  packet = triangle,
  shape: Shape = box,
  workerFactory?: () => Worker,
) {
  const runtime = new ModelingRuntime({
    enabled: true,
    wasmUrl: 'test',
    workerFactory,
  })
  const evaluate = jest.spyOn(runtime, 'evaluate').mockResolvedValue(packet)
  const members = [-2, 2].map((x) => {
    const value = {modelingDocument: encode(shape), modelingParams: initialSize}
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
    const apply = jest.fn((next: Packet) => {
      if (shape.editable) bindMesh(mesh, next)
    })
    const controller = bindSolid(obj, runtime, apply, () => {}, true, {
      shape,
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
  buffer([1])
  buffer([2])
  faces.pick(gl, scene, camera, rect, 'replace')
  expect(faces.read()?.count).toBe(2)
  expect(faces.read()).toBe(faces.read())
  buffer([])
  buffer([1])
  faces.pick(gl, scene, camera, rect, 'replace', 8)
  expect(members.map((m) => m.faces.read()?.count)).toEqual([0, 1])
  buffer([2])
  buffer([])
  faces.pick(gl, scene, camera, rect, 'toggle', 8)
  expect(faces.read()?.count).toBe(2)
  faces.toggle('edge')
  faces.toggleXray()
  faces.select('all')
  expect(faces.read()).toMatchObject({mode: 'edge', count: 6, xray: true})
  faces.stop()
  expect(members.every((m) => !m.faces.read())).toBe(true)
})

test('M25 clicks and linked picks use the closest visible pixel, misses keep the edit group', () => {
  const {members, group} = setup()
  const {faces} = group
  const counts = () => members.map((m) => m.faces.read()?.count)
  faces.toggle('vertex')
  buffer([1], 16)
  buffer([1], 1)
  faces.pick(gl, scene, camera, rect, 'replace', 8)
  expect(counts()).toEqual([0, 1])
  expect(group.active()).toBe(members[1].faces)
  buffer([1], 1)
  buffer([2], 9)
  faces.pick(gl, scene, camera, rect, 'toggle', 8)
  expect(counts()).toEqual([1, 1])
  buffer([2], 25)
  buffer([1], 1)
  faces.pick(gl, scene, camera, rect, 'toggle', 8)
  expect(counts()).toEqual([1, 0])
  buffer([1], 9)
  buffer([1], 4)
  faces.pickLinked(gl, scene, camera, rect, 8)
  expect(counts()).toEqual([1, 3])
  buffer([])
  buffer([])
  expect(faces.pick(gl, scene, camera, rect, 'toggle', 8)).toBe(true)
  expect(counts()).toEqual([1, 3])
  buffer([])
  buffer([])
  expect(faces.pick(gl, scene, camera, rect, 'replace', 8)).toBe(true)
  expect(counts()).toEqual([0, 0])
  expect(faces.read()?.mode).toBe('vertex')
  faces.stop()
})

test('M25 surface picks retain exact local hits and ignore Shift on outsiders', () => {
  const {members, group} = setup()
  group.faces.toggle('face')
  const hit = (object: Mesh, additive = false) => {
    const point = object.localToWorld(new Vector3(0.25, 0.5, 0))
    group.faces.hit({object, point, distance: 1, faceIndex: 0}, true, additive)
  }
  hit(members[0].faces.mesh)
  hit(members[1].faces.mesh, true)
  expect(group.faces.read()?.count).toBe(2)
  expect(group.active()).toBe(members[1].faces)
  expect(group.active().read()?.point?.[0]).toBeCloseTo(0.25)
  hit(new Mesh(), true)
  expect(group.faces.read()?.count).toBe(2)
  hit(new Mesh())
  expect(group.faces.read()).toMatchObject({mode: 'face', count: 0})
  group.faces.stop()
})

test('M25 additive and subtractive boxes and visibility stay local across mode changes', () => {
  const {
    members,
    group: {faces},
  } = setup()
  const counts = () => members.map((m) => m.faces.read()?.count)
  faces.toggle('face')
  buffer([1])
  buffer([1])
  faces.pick(gl, scene, camera, rect, 'add')
  expect(counts()).toEqual([1, 1])
  buffer([])
  buffer([1])
  faces.pick(gl, scene, camera, rect, 'subtract')
  expect(counts()).toEqual([1, 0])
  faces.visibility('hide')
  faces.toggle('vertex')
  faces.toggle('face')
  faces.select('all')
  expect(counts()).toEqual([0, 1])
  faces.visibility('unhide')
  faces.select('all')
  expect(counts()).toEqual([1, 1])
  faces.stop()
})

test.each(['G', 'R', 'S'] as const)(
  '%s applies one world transform to differently oriented and scaled meshes',
  (tool) => {
    const {members, group} = setup()
    group.faces.toggle('vertex')
    buffer([1])
    buffer([1])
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

test('a duplicate controller cannot submit two writes for one document', async () => {
  const {edits, evaluate} = setup()
  evaluate.mockClear()
  expect(await changeTogether([edits[0], edits[0]], true, () => true)).toBe(
    false,
  )
  expect(evaluate).not.toHaveBeenCalled()
  expect(mockStudio.transaction).not.toHaveBeenCalled()
})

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
  const instance = new WebAssembly.Instance(
    new WebAssembly.Module(readFileSync(join(__dirname, 'kernel.wasm'))),
  )
  const solve = bindKernel(instance)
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

describe('local topology in a shared preview session', () => {
  const instance = new WebAssembly.Instance(
    new WebAssembly.Module(readFileSync(join(__dirname, 'kernel.wasm'))),
  )
  const solve = bindKernel(instance)
  const topology = bindTopology(instance)
  const cube = solve(initialSize)
  const frame = (fn: FrameRequestCallback) => {
    queueMicrotask(() => fn(0))
    return 1
  }
  beforeEach(() => {
    Object.assign(globalThis, {
      requestAnimationFrame: frame,
      cancelAnimationFrame: jest.fn(),
    })
  })
  const raf = globalThis.requestAnimationFrame
  const caf = globalThis.cancelAnimationFrame
  afterEach(() => {
    Object.assign(globalThis, {
      requestAnimationFrame: raf,
      cancelAnimationFrame: caf,
    })
  })
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
  function pick(
    mode: 'face' | 'vertex' | 'edge',
    left: number[],
    right: number[],
  ) {
    const result = setup(cube)
    const {group, evaluate} = result
    evaluate.mockImplementation(async (_, size, _draft, shape) =>
      solve(size, shape),
    )
    group.faces.toggle(mode)
    buffer(left)
    buffer(right)
    group.faces.pick(gl, scene, camera, rect, 'replace')
    return result
  }
  function editablePair(
    record: EditableRecord,
    left: number[],
    right: number[],
  ) {
    const shape = topologyShape(record)
    // Exercise the worker protocol and the real Rust kernel in-process.
    const fixture = setup(solve(initialSize, shape), shape, () => {
      const worker = {
        terminate() {},
        postMessage(message: {
          id: number
          protocol: number
          topology: EditableRequest
        }) {
          let result
          try {
            result = topology(message.topology)
          } catch {
            /* invalid selection */
          }
          worker.onmessage?.({data: {...message, result}} as MessageEvent)
        },
      } as unknown as Worker
      return worker
    })
    fixture.evaluate.mockImplementation(async (_, size, _draft, shape) =>
      solve(size, shape),
    )
    fixture.group.faces.toggle('edge')
    fixture.members.forEach((m, i) =>
      m.faces.selectElementIds('edge', i ? right : left),
    )
    return fixture
  }
  function loops() {
    const record = emptyTopology()
    for (const z of [0, 2]) {
      const start = record.nextId
      for (const [x, y] of [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ]) {
        record.vertices.push({id: record.nextId++, position: [x, y, z]})
      }
      for (let i = 0; i < 4; i++)
        record.edges.push({
          id: record.nextId++,
          vertices: [start + i, start + ((i + 1) % 4)],
        })
    }
    return record
  }
  test.each([
    'fill',
    'gridFill',
    'bridge',
    'bevel',
    'dissolveEdges',
    'edgeSlide',
  ] as const)(
    'editable %s commits per-object IDs together and resumes the result selection',
    async (op) => {
      let record = loops()
      let left = [5, 6, 7, 8],
        right = [13, 14, 15, 16]
      if (op === 'bridge') left = right = [...left, ...right]
      if (op === 'bevel') {
        record = topologyFromPacket(cube)
        left = [record.edges[0].id]
        right = [record.edges[1].id]
      }
      if (op === 'dissolveEdges') {
        for (const k of [0, 8]) {
          record.edges.push({id: record.nextId++, vertices: [k + 1, k + 3]})
          record.faces.push(
            {id: record.nextId++, vertices: [k + 1, k + 2, k + 3]},
            {id: record.nextId++, vertices: [k + 1, k + 3, k + 4]},
          )
        }
        left = [17]
        right = [20]
      }
      if (op === 'edgeSlide') {
        record.faces.push(
          {id: record.nextId++, vertices: [1, 2, 3, 4]},
          {id: record.nextId++, vertices: [9, 10, 11, 12]},
        )
        left = [5]
        right = [13]
      }
      const {members, group} = editablePair(record, left, right)
      const actions = editableMeshActions(
        (k) => k,
        members.map((m) => m.faces.read()!),
        true,
        jest.fn(),
      )
      expect(actions.map((a) => a.id)).toContain('mesh.' + op)
      const report = jest.fn()
      const session = meshEditSession(members, op, undefined, jest.fn(), report)
      const resume = continuation(members, session.resultSelection)
      group.faces.stop()
      session.preview({amount: 0.1})
      session.commit()
      await settle()
      expect(report).toHaveBeenLastCalledWith('saving')
      expect(mockStudio.transaction).toHaveBeenCalledTimes(1)
      expect(session.committed()).toBe(true)
      resume()
      expect(group.faces.read()?.mode).toBe(
        op === 'edgeSlide' ? 'edge' : 'face',
      )
      for (const {controller, faces} of members) {
        const after = decode(controller.object.value.modelingDocument)!
          .editable!
        expect(after.generation).toBe(record.generation + 1)
        expect(faces.selectedElementIds().length).toBeGreaterThan(0)
      }
      if (op === 'gridFill' || op === 'fill') {
        expect(
          members.map((m) =>
            m.controller
              .read()
              .shape.editable!.faces[0].vertices.slice()
              .sort((a, b) => a - b),
          ),
        ).toEqual([
          [1, 2, 3, 4],
          [9, 10, 11, 12],
        ])
      }
    },
  )
  test('a broken loop on one mesh prevents both previews and the transaction', async () => {
    const {members, group, evaluate} = editablePair(
      loops(),
      [5, 6, 7, 8],
      [5, 6, 13, 14],
    )
    const report = jest.fn()
    const session = meshEditSession(
      members,
      'gridFill',
      undefined,
      jest.fn(),
      report,
    )
    group.faces.stop()
    session.preview({})
    session.commit()
    await settle()
    expect(report).toHaveBeenLastCalledWith('invalid')
    expect(evaluate).not.toHaveBeenCalled()
    expect(mockStudio.transaction).not.toHaveBeenCalled()
    expect(members.every((m) => m.controller.isExact())).toBe(true)
  })
  test('mixed selected bases refuse advanced edits before any worker receives a request', () => {
    const editable = editablePair(loops(), [5, 6, 7, 8], [])
    const legacy = pick('edge', [], [1, 2, 3, 4])
    const members = [editable.members[0], legacy.members[1]]
    const close = jest.fn()
    const session = meshEditSession(
      members,
      'gridFill',
      undefined,
      close,
      jest.fn(),
    )
    session.preview({})
    expect(close).toHaveBeenCalledTimes(1)
    expect(legacy.evaluate).not.toHaveBeenCalled()
    expect(editable.evaluate).not.toHaveBeenCalled()
    expect(mockStudio.transaction).not.toHaveBeenCalled()
  })
  test('editable bevel rejects an oversized sample and rolls back both previous previews', async () => {
    const record = topologyFromPacket(cube)
    const {members, group} = editablePair(
      record,
      [record.edges[0].id],
      [record.edges[1].id],
    )
    const report = jest.fn()
    const session = meshEditSession(
      members,
      'bevel',
      undefined,
      jest.fn(),
      report,
    )
    group.faces.stop()
    session.preview({amount: 0.05})
    await settle()
    expect(report).toHaveBeenLastCalledWith('ready')
    session.preview({amount: 100})
    session.commit()
    await settle()
    expect(report).toHaveBeenLastCalledWith('invalid')
    expect(mockStudio.transaction).not.toHaveBeenCalled()
    expect(members.every((m) => m.controller.isExact())).toBe(true)
  })
  test.each(['E', 'I', 'B', 'V', 'T', 'L', 'H'] as const)(
    '%s reuses the numeric step with per-object topology in the Rust kernel',
    (tool) => {
      const face = 'EIH'.includes(tool)
      const {members, group} = pick(face ? 'face' : 'edge', [1], [face ? 5 : 2])
      const canvas = {
        getBoundingClientRect: () => ({...rect, width: 800, height: 600}),
      } as HTMLCanvasElement
      const g = beginGroupGesture(tool, members, group, canvas, camera)!
      const {solid, step} = solveGesture(g, {
        digits: tool === 'L' ? '50' : '0.08',
        cursor: new Vector2(),
        snap: false,
        fine: false,
      })
      const results = groupEdits(g, solid, step)
      expect(results).toHaveLength(2)
      expect(g.members![0].refs.anchors).not.toEqual(g.members![1].refs.anchors)
      for (const [i, item] of results.entries()) {
        const shape = decode(encode(item.solid.shape))!
        expect(shape.effects![0]).toMatchObject(g.members![i].refs)
        expect(solve(initialSize, shape).indices.length).toBeGreaterThan(0)
      }
    },
  )
  test('disjoint local face ids and origins survive serialization and kernel replay', async () => {
    const {members, group} = pick('face', [1], [5])
    const parts = members.map((m) => m.faces.read()!.parts!.flat())
    expect(parts[0]).not.toEqual(parts[1])
    const edit = meshEditSession(
      members,
      'deleteFaces',
      undefined,
      jest.fn(),
      jest.fn(),
    )
    group.faces.stop()
    edit.preview({})
    edit.commit()
    await settle()
    expect(mockStudio.transaction).toHaveBeenCalledTimes(1)
    members.forEach(({controller}, i) => {
      const shape = decode(controller.object.value.modelingDocument)!
      expect(shape.effects![0]).toMatchObject({
        op: 'deleteFaces',
        anchors: parts[i],
        parts: [4],
      })
      expect(solve(initialSize, shape).indices).toHaveLength(30)
    })
  })
  test('unpicked peers keep their packets, documents and history', async () => {
    const {members} = pick('vertex', [], [2])
    const edit = meshEditSession(
      members,
      'vertexSlide',
      undefined,
      jest.fn(),
      jest.fn(),
    )
    expect(edit.count).toBe(1)
    members[0].apply.mockClear()
    edit.preview({amount: 0.25})
    edit.commit()
    await settle()
    expect(mockStudio.transaction).toHaveBeenCalledTimes(1)
    expect(members[0].controller.object.value.modelingDocument).toBe(
      encode(box),
    )
    expect(members[0].apply).not.toHaveBeenCalled()
    expect(members[1].controller.lastEdit()).toMatchObject({op: 'vertexSlide'})
    expect(lastMeshBatch(members)).toBeUndefined()
  })
  test('one invalid mesh rolls back the entire preview', async () => {
    const {members} = pick('face', [1], [1, 3, 5, 7, 9, 11])
    members[1].faces.select('all')
    const report = jest.fn()
    const edit = meshEditSession(
      members,
      'deleteFaces',
      undefined,
      jest.fn(),
      report,
    )
    edit.preview({})
    edit.commit()
    await settle()
    expect(report).toHaveBeenLastCalledWith('invalid')
    expect(mockStudio.transaction).not.toHaveBeenCalled()
    expect(members.every((m) => m.controller.isExact())).toBe(true)
  })
  test('F9 only couples edits committed together, regardless of selection order', async () => {
    const {members} = pick('edge', [1], [2])
    const edit = meshEditSession(
      members,
      'subdivideEdges',
      undefined,
      jest.fn(),
      jest.fn(),
    )
    edit.preview({amount: 2})
    edit.commit()
    await settle()
    const previous = lastMeshBatch([...members].reverse())!
    expect(previous.map((e) => e.amount)).toEqual([2, 2])
    const another = pick('edge', [1], [2])
    const otherEdit = meshEditSession(
      another.members,
      'subdivideEdges',
      undefined,
      jest.fn(),
      jest.fn(),
    )
    otherEdit.preview({amount: 2})
    otherEdit.commit()
    await settle()
    expect(lastMeshBatch([members[0], another.members[1]])).toBeUndefined()
    expect(lastMeshBatch([members[0]])).toBeUndefined()
  })
  test('timeline changes during confirmation also release the still-current peers', async () => {
    const {members, evaluate} = pick('edge', [1], [2])
    const close = jest.fn()
    const session = meshEditSession(
      members,
      'subdivideEdges',
      undefined,
      close,
      jest.fn(),
    )
    session.preview({amount: 2})
    await settle()
    let finish!: (packet: Packet) => void
    evaluate.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    session.commit()
    await settle()
    members[0].controller.object.sheet.sequence.position = 1
    finish(cube)
    await settle()
    expect(close).toHaveBeenCalledTimes(1)
    expect(mockStudio.transaction).not.toHaveBeenCalled()
    expect(members.every((m) => m.controller.isExact())).toBe(true)
  })

  test.each([false, true])(
    'knife previews intersections and writes both documents once (through=%s)',
    async (through) => {
      const {knifeSession} =
        jest.requireActual<typeof KnifeSession>('./knifeSession')
      const {members} = pick('face', [], [])
      const view = new OrthographicCamera(-4, 4, 3, -3, 0.1, 100)
      view.position.z = 8
      view.updateMatrixWorld()
      const surface = knifeScene(
        members.map(({faces}, index) => {
          faces.mesh.updateMatrixWorld()
          return knifeSurface(
            cube,
            view,
            faces.mesh.matrixWorld,
            {width: 800, height: 600},
            index,
          )
        }),
      )
      const a = surface.pick(new Vector2(80, 265))!
      const segment = (x: number) =>
        surface.segment(a, surface.pick(new Vector2(x, 265))!, through)!
      const full = segment(720)
      expect(full.map((s) => s.owner)).toEqual(through ? [0, 0, 1, 1] : [0, 1])
      const session = knifeSession(members, jest.fn(), jest.fn())
      session.preview(full)
      await settle()
      expect(members.every(({controller}) => !controller.isExact())).toBe(true)
      session.preview(segment(280))
      await settle()
      expect(members[1].controller.isExact()).toBe(true)
      expect(mockStudio.transaction).not.toHaveBeenCalled()
      session.preview(full)
      session.commit()
      await settle()
      expect(mockStudio.transaction).toHaveBeenCalledTimes(1)
      for (const {controller, faces} of members) {
        const shape = decode(controller.object.value.modelingDocument)!
        expect(shape.effects).toHaveLength(through ? 2 : 1)
        const effect = shape.effects![0]
        if (effect.kind !== 'meshEdit' || effect.op !== 'knife')
          throw new Error('Expected knife path')
        for (let i = 0; i < effect.anchors.length; i += 3)
          expect(
            new Vector3()
              .fromArray(effect.anchors, i)
              .applyMatrix4(faces.mesh.matrixWorld).y,
          ).toBeCloseTo(0.35)
        expect(new Set(solve(initialSize, shape).triangleToFace).size).toBe(
          through ? 8 : 7,
        )
      }
    },
  )

  test.each([Math.PI / 2, Math.PI / 5])(
    'one world plane cuts local frames rotated by %s radians',
    async (angle) => {
      const {members, group} = pick('edge', [], [])
      members[1].faces.mesh.rotation.z = angle
      const canvas = {
        getBoundingClientRect: () => ({...rect, width: 800, height: 600}),
      } as HTMLCanvasElement
      const g = beginGroupGesture('K', members, group, canvas, camera)!
      const cut = (offset: number) =>
        groupEdits(
          g,
          solveGesture(g, {
            axis: 'Y',
            digits: String(offset),
            cursor: new Vector2(),
            snap: false,
            fine: false,
          }).solid,
        )
      expect(cut(10)).toEqual([])
      const edits = cut(0.35)
      expect(edits).toHaveLength(2)
      expect(await changeTogether(edits, false, () => true)).toBe(true)
      expect(mockStudio.transaction).not.toHaveBeenCalled()
      expect(await changeTogether(edits, true, () => true)).toBe(true)
      expect(mockStudio.transaction).toHaveBeenCalledTimes(1)
      for (const {controller, faces} of members) {
        const shape = decode(controller.object.value.modelingDocument)!
        const replay = solve(initialSize, shape)
        expect(new Set(replay.triangleToFace).size).toBe(10)
        const crossings = []
        for (let i = 0; i < replay.positions.length; i += 3) {
          const p = new Vector3().fromArray(replay.positions, i)
          if (Math.abs(p.applyMatrix4(faces.mesh.matrixWorld).y - 0.35) < 1e-6)
            crossings.push(p)
        }
        expect(crossings.length).toBeGreaterThanOrEqual(4)
      }
    },
  )
})
