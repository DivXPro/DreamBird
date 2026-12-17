import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {Mesh, PerspectiveCamera, Scene, Vector2, Vector3} from 'three'
import {patchSettings} from '../viewportSettings'
import type {SolidController} from './commands'
import {initialSize} from './document'
import {bindMesh} from './mesh'
import {
  emptyTopology,
  topologyShape,
  type EditableRecord,
  type editTopology,
} from './editable'
import {editableSelection, resolveEditableGesture} from './editableGesture'
import {
  beginGesture,
  solveGesture,
  type GestureInput,
  type Gesture,
} from './gesture'
import {bindTopology, bindKernel} from './kernel'
import {groupEdits, beginGroupGesture, groupSelection} from './multiEdit'
import type {FaceSelection} from './selection'
import type {Mode} from './topology'
import {continuation, editableSlots} from './continuation'

const instance = new WebAssembly.Instance(
  new WebAssembly.Module(readFileSync(join(__dirname, 'kernel.wasm'))),
)
const edit = bindTopology(instance)
const render = bindKernel(instance)
const run: typeof editTopology = async (
  mesh,
  commands,
  expectedGeneration = mesh.generation,
) => edit({mesh, commands, expectedGeneration})
const camera = new PerspectiveCamera(60, 4 / 3, 0.01, 100)
camera.position.z = 6
const canvas = {
  getBoundingClientRect: () => ({left: 0, top: 0, width: 800, height: 600}),
} as HTMLCanvasElement
beforeEach(() =>
  patchSettings(canvas, {
    orientation: 'local',
    pivot: 'median',
    cursor: [0, 0, 0],
    snapTarget: 'increment',
    snap: false,
    step: 0.25,
    proportional: false,
    influence: undefined,
  }),
)
function fixture(mode: Mode, ids: number[]) {
  const record: EditableRecord = {
    ...emptyTopology(),
    nextId: 15,
    vertices: [
      [0, 0, 0],
      [2, 0, 0],
      [2, 1, 0],
      [0, 1, 0],
      [0, 0, 0],
      [4, 0, 0],
      [0, 0, 0],
    ].map((position, i) => ({id: i + 1, position})),
    edges: [
      [1, 2],
      [2, 3],
      [3, 4],
      [4, 1],
      [5, 6],
      [1, 6],
    ].map((vertices, i) => ({id: 8 + i, vertices})),
    faces: [{id: 14, vertices: [1, 2, 3, 4], material: 5}],
  }
  let shape = topologyShape(record)
  let packet = render(initialSize, shape)
  const mesh = new Mesh()
  const parts = ids.map((id) => {
    const vs =
      mode === 'vertex'
        ? [id]
        : (mode === 'edge' ? record.edges : record.faces).find(
            (e) => e.id === id,
          )?.vertices ?? [1]
    return vs.flatMap((v) => record.vertices[v - 1].position)
  })
  const faces = {
    mesh,
    read: () => ({
      pinned: ids.length > 0,
      mode,
      count: ids.length,
      anchors: parts.flat(),
      parts,
      epoch: 1,
    }),
    snapshot: () => () => {},
    capture: () => ({mode, ids: [1], xray: false}),
    selectedElementIds: () => ids,
    resume: jest.fn(),
  } as unknown as FaceSelection
  const controller = {
    isExact: () => true,
    read: () => ({shape, size: initialSize}),
    packet: () => packet,
    revision: () => String(shape.editable!.generation),
    linkStamp: () => '',
    object: {sheet: {sequence: {position: 0}}},
  } as unknown as SolidController
  return {
    record,
    faces,
    controller,
    replace(next: typeof shape) {
      shape = next
      packet = render(initialSize, shape)
    },
    gesture(tool: 'G' | 'R' | 'S' | 'E') {
      return beginGesture(tool, controller, faces, canvas, camera)!
    },
  }
}
const input: GestureInput = {
  cursor: new Vector2(400, 300),
  digits: '1',
  axis: 'X',
  snap: false,
  fine: false,
}
async function resolve(g: Gesture, params: Partial<GestureInput> = {}) {
  const result = solveGesture(g, {...input, ...params})
  expect(result.solid.shape).toBe(g.shape)
  const {shape} = await resolveEditableGesture(
    g,
    result.motion!,
    {signal: new AbortController().signal, influence: result.influence},
    run,
  )
  expect(shape.effects).toBeUndefined()
  expect(shape.editable!.generation).toBe(1)
  return shape
}
test('a surface vertex on a wire moves once, leaving the two coincident IDs untouched', async () => {
  const {gesture, record} = fixture('vertex', [1])
  const g = gesture('G')
  const shape = await resolve(g)
  const positions = shape.editable!.vertices.map((v) => v.position)
  expect(positions[0]).toEqual([1, 0, 0])
  expect(positions[4]).toEqual([0, 0, 0])
  expect(positions[6]).toEqual([0, 0, 0])
  expect(record.vertices[0].position).toEqual([0, 0, 0])
  expect(shape.editable!.edges).toEqual(record.edges)
  expect(shape.editable!.faces[0].material).toBe(5)
})
test('snap eligibility distinguishes coincident endpoints and excludes the moving identity', () => {
  patchSettings(canvas, {snapTarget: 'vertex'})
  const g = fixture('vertex', [7]).gesture('G')
  expect(g.targets.has('0,0,0')).toBe(true)
  const h = fixture('vertex', [1, 5, 7]).gesture('G')
  expect(h.targets.has('0,0,0')).toBe(false)
})
test('global X step snapping uses the frozen object scale', async () => {
  patchSettings(canvas, {orientation: 'global'})
  const source = fixture('vertex', [7])
  source.faces.mesh.scale.set(2, 1, 1)
  const g = source.gesture('G')
  const cursor = g.proj
    .project(g.center.clone().add(new Vector3(0.125, 0, 0)))
    .sub(g.pivot)
    .add(g.start)
  source.faces.mesh.scale.setScalar(1)
  const next = await resolve(g, {snap: true, digits: '', cursor})
  expect(next.editable!.vertices[6].position).toEqual([0.125, 0, 0])
})
test('cursor rotation operates about the local cursor, without changing any other ID', async () => {
  patchSettings(canvas, {pivot: 'cursor', cursor: [1, 0, 0]})
  const g = fixture('vertex', [7]).gesture('R')
  const next = await resolve(g, {axis: 'Z', digits: '90'})
  const p = next.editable!.vertices[6].position
  expect(p[0]).toBeCloseTo(1)
  expect(p[1]).toBeCloseTo(-1)
  expect(next.editable!.vertices[0].position).toEqual([0, 0, 0])
})
test('active and individual edge pivots distinguish disconnected coincident endpoints', async () => {
  const source = fixture('edge', [8, 12])
  patchSettings(canvas, {pivot: 'active'})
  const active = await resolve(source.gesture('S'), {
    axis: undefined,
    plane: 'Z',
    digits: '2',
  })
  expect(active.editable!.vertices[0].position).toEqual([-2, 0, 0])
  patchSettings(canvas, {pivot: 'individual'})
  const individual = await resolve(source.gesture('S'), {digits: '2'})
  const vertices = individual.editable!.vertices
  expect(vertices[0].position).toEqual([-1, 0, 0])
  expect(vertices[4].position).toEqual([-2, 0, 0])
  expect(vertices[5].position).toEqual([6, 0, 0])
})
test.each(['vertex', 'edge', 'face'] as const)(
  'Shift+D copies %s and translates only the copy in a single generation',
  async (mode) => {
    const source = fixture(mode, [
      mode === 'vertex' ? 1 : mode === 'edge' ? 8 : 14,
    ])
    const g = {...source.gesture('G'), duplicate: true}
    const resume = continuation([source])
    const copy = await resolve(g, {digits: '3'})
    expect(copy.editable!.vertices.slice(0, 7)).toEqual(source.record.vertices)
    expect(copy.editable!.vertices[7].position).toEqual([3, 0, 0])
    if (mode === 'face') expect(copy.editable!.faces[1].material).toBe(5)
    source.replace(copy)
    resume([3, 0, 0])
    const selected = (source.faces.resume as jest.Mock).mock.calls[0][1]
    expect(selected).toHaveLength(1)
    expect(selected[0]).toBeGreaterThan(1)
  },
)

function groupTransform(
  tool: 'G' | 'R' | 'S',
  members: ReturnType<typeof fixture>[],
) {
  return beginGroupGesture(
    tool,
    members,
    groupSelection(members),
    canvas,
    camera,
  )!
}

test.each(['G', 'R', 'S'] as const)(
  'multi-object %s preserves one world transform across nonuniform mirrored frames',
  async (tool) => {
    patchSettings(canvas, {orientation: 'global'})
    const a = fixture('vertex', [7]),
      b = fixture('vertex', [5])
    a.faces.mesh.position.x = -1
    a.faces.mesh.scale.set(2, 3, 1)
    b.faces.mesh.position.x = 3
    b.faces.mesh.rotation.z = Math.PI / 2
    b.faces.mesh.scale.set(-2, 0.5, 1)
    const members = [a, b]
    const g = groupTransform(tool, members)
    const solved = solveGesture(g, {
      ...input,
      axis: tool === 'R' ? 'Z' : 'X',
      digits: tool === 'R' ? '90' : '2',
    })
    const edits = groupEdits(g, solved.solid, solved.step, solved.motion)
    for (const [i, e] of edits.entries()) {
      const m = g.members![i]
      const {shape} = await resolveEditableGesture(
        m,
        e.motion!,
        {signal: new AbortController().signal},
        run,
      )
      const v = shape.editable!.vertices[i ? 4 : 6]
      const actual = new Vector3().fromArray(v.position).applyMatrix4(m.matrix)
      const sign = i ? 1 : -1
      const expected =
        tool === 'R'
          ? new Vector3(1, sign * 2, 0)
          : new Vector3(tool === 'G' ? 3 + sign * 2 : 1 + sign * 4, 0, 0)
      expect(actual.distanceTo(expected)).toBeLessThan(1e-6)
      expect(shape.editable!.vertices[0]).toEqual(members[i].record.vertices[0])
    }
  },
)

test('active pivot follows the last persistent element on the focused member', () => {
  patchSettings(canvas, {pivot: 'active'})
  const a = fixture('edge', [12]),
    b = fixture('edge', [12, 8])
  b.faces.mesh.position.x = 1
  b.faces.mesh.scale.x = 2
  const pick = b.faces.read()!
  jest.spyOn(b.faces, 'read').mockReturnValue({...pick, parts: undefined})
  const members = [a, b]
  const group = {...groupSelection(members), active: () => b.faces}
  const g = beginGroupGesture('S', members, group, canvas, camera)!
  expect(g.controller).toBe(b.controller)
  for (const m of g.members!)
    expect(m.center.clone().applyMatrix4(m.matrix).toArray()).toEqual([3, 0, 0])
})

test.each([
  ['vertex', 1.5, 1],
  ['edge', 2, 0],
  ['face', 1, 0.5],
] as const)(
  'a stationary %s on a second participant survives preview changes',
  (snapTarget, x, y) => {
    patchSettings(canvas, {orientation: 'global', snapTarget})
    const a = fixture('vertex', [7]),
      b = fixture('vertex', [7])
    a.faces.mesh.position.x = -3
    a.faces.mesh.scale.set(0.5, 1, 1)
    b.faces.mesh.position.x = 0.5
    b.faces.mesh.scale.x = 0.5
    const members = [a, b]
    const g = groupTransform('G', members)
    const point = new Vector3(x, y, 0).applyMatrix4(g.matrix.clone().invert())
    const cursor = g.proj.project(point)
    const drag = {...input, axis: undefined, cursor, digits: '', snap: true}
    const solved = solveGesture(g, drag)
    expect(solved.target?.distanceTo(cursor)).toBeLessThan(1e-6)
    const edits = groupEdits(g, solved.solid, solved.step, solved.motion)
    for (const [i, e] of edits.entries()) {
      if (e.motion?.kind !== 'move') throw new Error('Expected move')
      const delta = new Vector3()
        .fromArray(e.motion.delta)
        .applyMatrix3(g.members![i].basis)
      expect(delta.distanceTo(new Vector3(x + 1.25, y, 0))).toBeLessThan(1e-6)
    }
    b.faces.mesh.position.set(3, 1, 0)
    b.faces.mesh.updateMatrixWorld(true)
    expect(solveGesture(g, drag)).toEqual(solved)
  },
)

test('moving vertices on other participants are excluded from live scene snapping', () => {
  patchSettings(canvas, {snapTarget: 'vertex'})
  const a = fixture('vertex', [7]),
    b = fixture('vertex', [2])
  const scene = new Scene()
  bindMesh(b.faces.mesh, b.controller.packet()!)
  a.faces.mesh.position.x = -3
  scene.add(a.faces.mesh, b.faces.mesh)
  scene.updateMatrixWorld(true)
  const members = [a, b]
  const g = groupTransform('G', members)
  const cursor = g.proj.project(new Vector3(4.99, 0.01, 0))
  expect(
    solveGesture(g, {...input, axis: undefined, cursor, digits: '', snap: true})
      .target,
  ).toBeUndefined()
})

test('one moving corner excludes the whole polygon including its other triangles', () => {
  patchSettings(canvas, {snapTarget: 'face'})
  const a = fixture('vertex', [7]),
    b = fixture('vertex', [2])
  a.faces.mesh.position.x = -3
  const g = groupTransform('G', [a, b])
  for (const x of [0.1, 1.9])
    for (const y of [0.1, 0.9])
      expect(
        g.surface(g.proj.project(new Vector3(x + 3, y, 0))),
      ).toBeUndefined()
})

test('an unpinned wire endpoint contributes a snap target without joining the write set', () => {
  patchSettings(canvas, {snapTarget: 'vertex'})
  const a = fixture('vertex', [7]),
    b = fixture('vertex', [])
  b.faces.mesh.position.set(-2, 2, 0)
  const members = [a, b]
  const g = groupTransform('G', members)
  const cursor = g.proj.project(new Vector3(2, 2, 0))
  const solved = solveGesture(g, {
    ...input,
    axis: undefined,
    cursor,
    digits: '',
    snap: true,
  })
  expect(solved.target).toEqual(cursor)
  expect(
    groupEdits(g, solved.solid, solved.step, solved.motion).map(
      (e) => e.controller,
    ),
  ).toEqual([a.controller])
})

test('a stale selection and late preview cannot write a coordinate effect', async () => {
  const source = fixture('edge', [32])
  expect(source.gesture('G')).toBeUndefined()
  const valid = fixture('face', [14])
  expect(
    beginGesture('I', valid.controller, valid.faces, canvas, camera),
  ).toBeUndefined()
  const g = valid.gesture('G')
  const abort = new AbortController()
  const pending = resolveEditableGesture(
    g,
    solveGesture(g, input).motion!,
    {signal: abort.signal},
    run,
  )
  abort.abort()
  await expect(pending).rejects.toThrow()
  expect(g.shape.editable).toEqual(valid.record)
})

test('selection slots follow persistent IDs across repeated corners and isolated vertices', () => {
  const {controller} = fixture('vertex', [1, 5, 7])
  const packet = controller.packet()!
  expect(editableSlots(packet, 'vertex', [7, 5, 1, 100])).toEqual([13, 9, 1])
  expect(editableSlots(packet, 'edge', [12, 8])).toEqual([5, 1])
  expect(editableSlots(packet, 'face', [14])).toEqual([1])
})

test('E uses signed depth and keeps the original face ID on the cap', async () => {
  patchSettings(canvas, {pivot: 'cursor', cursor: [8, 2, 1]})
  const source = fixture('face', [14])
  const gesture = source.gesture('E')
  expect(gesture.center.toArray()).toEqual([1, 0.5, 0])
  const resume = continuation([source])
  const shape = await resolve(gesture, {digits: '-0.75'})
  const {vertices, faces} = shape.editable!
  expect(faces).toHaveLength(6)
  const cap = faces.find((f) => f.id === 14)!
  expect(cap.material).toBe(5)
  expect(
    cap.vertices.map((id) => vertices.find((v) => v.id === id)!.position[2]),
  ).toEqual([-0.75, -0.75, -0.75, -0.75])
  expect(source.record.faces).toHaveLength(1)
  source.replace(shape)
  resume()
  expect((source.faces.resume as jest.Mock).mock.calls[0][1]).toEqual(
    editableSlots(source.controller.packet()!, 'face', [14]),
  )
})

test('E drag projects against the frozen local face normal even with nonuniform scale', async () => {
  const source = fixture('face', [14])
  source.faces.mesh.rotation.y = Math.PI / 3
  source.faces.mesh.scale.set(2, 1, 0.75)
  const g = source.gesture('E')
  const cursor = g.proj
    .project(g.center.clone().add(new Vector3(0, 0, 0.5)))
    .sub(g.pivot)
    .add(g.start)
  source.faces.mesh.rotation.y = 0
  const shape = await resolve(g, {digits: '', cursor})
  expect(shape.editable!.vertices.at(-1)!.position[2]).toBeCloseTo(0.5)
  expect(fixture('face', [14, 14]).gesture('E')).toBeUndefined()
  expect(fixture('edge', [8]).gesture('E')).toBeUndefined()
})

test('GG slides editable edge endpoints along their neighboring edges and accepts typed factors', async () => {
  const g = fixture('edge', [8]).gesture('G')
  const shape = await resolve(g, {slide: g.start, digits: '0.5'})
  expect(shape.editable!.vertices.slice(0, 2).map((v) => v.position)).toEqual([
    [0, 0.5, 0],
    [2, 0.5, 0],
  ])
  await expect(resolve(g, {slide: g.start, digits: '1'})).rejects.toThrow()
})

test('GG mouse offset follows one persistent vertex and ignores proportional settings', async () => {
  patchSettings(canvas, {proportional: true})
  const g = fixture('vertex', [5]).gesture('G')
  const shape = await resolve(g, {
    slide: g.start,
    cursor: g.start.clone().add(new Vector2(50, 0)),
    digits: '',
  })
  expect(shape.editable!.vertices[4].position).toEqual([2, 0, 0])
  expect(shape.editable!.vertices[6].position).toEqual([0, 0, 0])
})

test('O move responds to radius and connected falloff without selecting coincident IDs', async () => {
  patchSettings(canvas, {proportional: true})
  const g = fixture('vertex', [1]).gesture('G')
  const shape = await resolve(g, {
    axis: 'Z',
    radius: 4,
    influence: {connected: true, falloff: 'linear'},
  })
  const zs = shape.editable!.vertices.map((v) => v.position[2])
  expect(zs[0]).toBe(1)
  expect(zs[1]).toBeCloseTo(0.5)
  expect(zs[3]).toBeCloseTo(0.75)
  expect(zs[6]).toBe(0)
  const all = await resolve(g, {axis: 'Z', radius: 1})
  expect(all.editable!.vertices[6].position[2]).toBe(1)
  expect(all.editable!.vertices[1].position[2]).toBe(0)
})

test.each(['R', 'S'] as const)(
  'O %s passes falloff to the affine transform',
  async (tool) => {
    patchSettings(canvas, {proportional: true})
    const g = fixture('edge', [8]).gesture(tool)
    const shape = await resolve(g, {
      axis: tool === 'R' ? 'Z' : 'X',
      digits: tool === 'R' ? '10' : '1.2',
      radius: 2,
    })
    const p = shape.editable!.vertices[2].position
    expect(p[0]).toBeCloseTo(
      tool === 'R' ? 1 + Math.cos(Math.PI / 36) - Math.sin(Math.PI / 36) : 2.1,
    )
  },
)

test('individual origins cannot apply overlapping proportional transforms twice', async () => {
  patchSettings(canvas, {pivot: 'individual', proportional: true})
  const source = fixture('edge', [8, 12])
  await expect(resolve(source.gesture('S'), {radius: 2})).rejects.toThrow(
    'Overlapping proportional origins',
  )
  expect(source.record.generation).toBe(0)
})

test.each(['E', 'GG'] as const)(
  'multi-object %s resolves every member against its own persistent IDs',
  async (name) => {
    const members =
      name === 'E'
        ? [fixture('face', [14]), fixture('face', [14])]
        : [fixture('edge', [8]), fixture('edge', [10])]
    if (name === 'E') {
      const source = members[1]
      source.replace(
        topologyShape({
          ...source.record,
          faces: [{id: 14, vertices: [4, 3, 2, 1]}],
        }),
      )
    }
    const g = beginGroupGesture(
      name === 'E' ? 'E' : 'G',
      members,
      groupSelection(members),
      canvas,
      camera,
    )!
    const solved = solveGesture(g, {
      ...input,
      digits: '0.25',
      slide: name === 'GG' ? g.start : undefined,
    })
    const shapes = await Promise.all(
      groupEdits(g, solved.solid, solved.step, solved.motion).map(
        async (e, i) => {
          const {shape} = await resolveEditableGesture(
            g.members![i],
            e.motion!,
            {signal: new AbortController().signal},
            run,
          )
          return shape.editable!
        },
      ),
    )
    if (name === 'E') {
      expect(shapes.map((s) => s.vertices.at(-1)!.position[2])).toEqual([
        0.25, -0.25,
      ])
    } else {
      expect(shapes.map((s) => s.vertices[0].position[1])).toEqual([0.25, 0])
      expect(shapes.map((s) => s.vertices[2].position[1])).toEqual([1, 0.75])
    }
  },
)

test('region extrusion direction averages the selected face normals', () => {
  const mesh: EditableRecord = {
    version: 1,
    generation: 0,
    nextId: 9,
    vertices: [
      {id: 1, position: [0, 0, 0]},
      {id: 2, position: [1, 0, 0]},
      {id: 3, position: [1, 1, 0]},
      {id: 4, position: [0, 1, 0]},
      {id: 5, position: [2, 0, 0]},
      {id: 6, position: [2, 1, 0]},
    ],
    edges: [],
    faces: [
      {id: 7, vertices: [1, 2, 3, 4]},
      {id: 8, vertices: [2, 5, 6, 3]},
    ],
  }
  const pick = editableSelection(mesh, 'face', [7, 8])!
  expect(pick.selection.faces).toEqual([7, 8])
  expect(pick.normal.toArray()).toEqual([0, 0, 1])
})
