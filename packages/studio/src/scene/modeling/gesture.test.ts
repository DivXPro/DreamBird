import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {patchSettings} from '../viewportSettings'
import {bindKernel} from './kernel'
import {bindMesh} from './mesh'
import {selectionPivot} from './gesturePivot'
import {toolsFor} from './operators'
import {Matrix4, Mesh, PerspectiveCamera, Vector2, Vector3} from 'three'
import {box, initialSize, encode, decode, validEffect} from './document'
import {
  beginGesture,
  solveGesture,
  constrainGesture,
  type GestureInput,
} from './gesture'
import type {SolidController} from './commands'
import type {FaceSelection} from './selection'

const pick = {
  xray: false,
  mode: 'vertex' as const,
  pinned: true,
  count: 2,
  epoch: 1,
  parts: [
    [-0.5, 0, 0],
    [0.5, 0, 0],
  ],
  anchors: [-0.5, 0, 0, 0.5, 0, 0],
}
const mesh = new Mesh()
const faces = {
  mesh,
  read: () => pick,
  snapshot: () => () => {},
} as unknown as FaceSelection
const canvas = {
  getBoundingClientRect: () => ({left: 0, top: 0, width: 800, height: 600}),
} as HTMLCanvasElement
afterEach(() => {
  patchSettings(canvas, {
    orientation: 'global',
    pivot: 'median',
    cursor: [0, 0, 0],
    step: 0.1,
    snap: false,
    snapTarget: 'increment',
  })
  mesh.position.setScalar(0)
  mesh.rotation.set(0, 0, 0)
  mesh.scale.setScalar(1)
})
const controller = {
  isExact: () => true,
  read: () => ({shape: box, size: initialSize}),
  revision: () => 'initial',
  linkStamp: () => '',
  packet: () => ({positions: [0, 0.5, 0, 0, 1, 0], edgeEndpoints: [0, 1]}),
  object: {sheet: {sequence: {position: 0}}},
} as unknown as SolidController
const camera = new PerspectiveCamera(60, 4 / 3, 0.01, 100)
camera.position.z = 6
test('screen moves use the fixed start matrix, support vertex snap and retain typed sign', () => {
  patchSettings(canvas, {snapTarget: 'vertex', orientation: 'local'})
  mesh.scale.set(2, 0.5, 3)
  const g = beginGesture(
    'G',
    controller,
    faces,
    canvas,
    camera,
    new Vector2(400, 300),
  )!
  const input: GestureInput = {
    cursor: g.proj.project(new Vector3(0, 0.5, 0)),
    digits: '',
    snap: true,
    fine: false,
  }
  mesh.scale.setScalar(1)
  const drag = solveGesture(g, input)
  expect(drag.solid.shape.effects![0]).toMatchObject({
    kind: 'move',
    delta: [0, 0.5, 0],
  })
  expect(drag.target).toEqual(input.cursor)
  const precision = solveGesture(g, {...input, axis: 'X', digits: '-0.75'})
  expect(precision.solid.shape.effects![0]).toMatchObject({
    kind: 'move',
    delta: [-0.75, -0, -0],
  })
  const fine = solveGesture(g, {...input, axis: 'Y', snap: false, fine: true})
    .solid.shape.effects![0]
  if (fine.kind !== 'move') throw new Error('Expected translation')
  expect(fine.delta[1]).toBeCloseTo(0.05, 4)
})
test('tools only expose operations compatible with a pinned selection', () => {
  expect(toolsFor(null)).toEqual([])
  expect(toolsFor({...pick, pinned: false})).toEqual(['K'])
  expect(toolsFor(pick)).toEqual(['G', 'R', 'S', 'J', 'K'])
  expect(toolsFor({...pick, mode: 'edge', count: 1})).toContain('L')
  expect(toolsFor({...pick, mode: 'edge'})).not.toContain('L')
  expect(toolsFor({...pick, mode: 'face'})).toContain('E')
  expect(toolsFor({...pick, mode: 'face'})).not.toContain('P')
})

test('axis constrained moves do not advertise off-axis vertices at the same pixel', () => {
  patchSettings(canvas, {snapTarget: 'vertex'})
  const g = beginGesture(
    'G',
    controller,
    faces,
    canvas,
    camera,
    new Vector2(400, 300),
  )!
  const point = new Vector3(0, 0.4, 0)
  const cursor = g.proj.project(point)
  const input: GestureInput = {
    axis: 'Y',
    cursor,
    digits: '',
    snap: true,
    fine: false,
  }
  g.targets.clear()
  g.targets.set('behind', {point: new Vector3(0, 0.4, -0.1), screen: cursor})
  const offAxis = solveGesture(g, input)
  expect(offAxis.target).toBeUndefined()
  const move = offAxis.solid.shape.effects![0]
  if (move.kind !== 'move') throw Error()
  expect(move.delta[0]).toBe(0)
  expect(move.delta[1]).toBeCloseTo(0.4, 5)
  expect(move.delta[2]).toBe(0)
  g.targets.set('reachable', {point, screen: cursor})
  expect(solveGesture(g, input).target).toEqual(cursor)
})

test('selection tools build one native step with stable part boundaries and wheel parameters', () => {
  const top = [-0.5, 1, -0.5, 0.5, 1, -0.5, 0.5, 1, 0.5, -0.5, 1, 0.5]
  const bottom = top.map((n, i) => (i % 3 === 1 ? 0 : n))
  function run(
    tool: Parameters<typeof beginGesture>[0],
    mode: typeof pick.mode | 'edge' | 'face',
    parts: number[][],
  ) {
    const selection = {
      ...pick,
      mode,
      anchors: parts.flat(),
      count: parts.length,
      parts,
      normal: [0, 1, 0],
      role: 4,
    }
    const source = {...faces, read: () => selection} as unknown as FaceSelection
    const g = beginGesture(tool, controller, source, canvas, camera)!
    const result = solveGesture(g, {
      cursor: g.start,
      digits: '0.1',
      snap: false,
      fine: false,
      segments: 7,
      companion: 0.2,
    })
    expect(result.solid.shape.effects).toHaveLength(1)
    return result.solid.shape.effects![0]
  }
  const edge = top.slice(0, 6)
  expect(run('B', 'edge', [edge])).toMatchObject({
    kind: 'fillet',
    anchors: edge,
    segments: 7,
    radius: 0.1,
  })
  expect(run('T', 'edge', [edge])).toMatchObject({kind: 'split', anchors: edge})
  expect(run('J', 'vertex', [edge.slice(0, 3), edge.slice(3)])).toMatchObject({
    kind: 'weld',
    anchors: edge,
  })
  expect(run('F', 'face', [top, bottom])).toMatchObject({
    kind: 'bridge',
    firstSize: 4,
    anchors: [...top, ...bottom],
  })
  expect(run('H', 'face', [top])).toMatchObject({kind: 'shell', thickness: 0.1})
  expect(run('E', 'face', [top])).toMatchObject({
    kind: 'faceDetail',
    inset: 0.2,
    depth: 0.1,
  })
  expect(run('I', 'face', [top])).toMatchObject({
    kind: 'faceDetail',
    inset: 0.1,
    depth: 0.2,
  })
})

test('Shift axis locks a plane for translation, excludes unreachable snaps and serializes planar scale', () => {
  patchSettings(canvas, {snapTarget: 'vertex'})
  const g = beginGesture(
    'G',
    controller,
    faces,
    canvas,
    camera,
    new Vector2(400, 300),
  )!
  const cursor = new Vector2(430, 250)
  const input: GestureInput = {
    cursor,
    plane: 'X',
    digits: '',
    snap: true,
    fine: false,
  }
  g.targets.clear()
  const screen = g.proj.project(
    new Vector3(0, g.screenDelta(cursor.clone().sub(g.start)).y, 0),
  )
  g.targets.set('behind', {point: new Vector3(0.3, 0.1, 0), screen})
  const drag = solveGesture(g, input)
  expect(drag.target).toBeUndefined()
  const move = drag.solid.shape.effects![0]
  if (move.kind !== 'move') throw Error()
  expect(move.delta[0]).toBe(0)
  expect(move.delta[1]).toBeGreaterThan(0)
  const scale = beginGesture('S', controller, faces, canvas, camera)!
  for (const [plane, axis] of [
    ['X', 'YZ'],
    ['Y', 'XZ'],
    ['Z', 'XY'],
  ] as const)
    expect(
      solveGesture(scale, {...input, plane, digits: '1.5'}).solid.shape
        .effects![0],
    ).toMatchObject({kind: 'scale', axis, factor: 1.5})
})

const solve = bindKernel(
  new WebAssembly.Instance(
    new WebAssembly.Module(readFileSync(join(__dirname, 'kernel.wasm'))),
  ),
)
const original = solve(initialSize)
const bottom = [-0.5, 0, 0.5, 0.5, 0, 0.5, 0.5, 0, -0.5, -0.5, 0, -0.5]
const top = bottom.map((v, i) => (i % 3 === 1 ? 1 : v))
function edit(tool: 'G' | 'S' | 'R', parts: number[][] = [bottom, top]) {
  const body = new Mesh()
  bindMesh(body, original)
  body.rotation.copy(mesh.rotation)
  body.position.copy(mesh.position)
  body.scale.copy(mesh.scale)
  const source = {
    ...faces,
    mesh: body,
    read: () => ({
      ...pick,
      mode: parts[0].length === 3 ? 'vertex' : 'face',
      count: parts.length,
      parts,
      anchors: parts.flat(),
    }),
  } as unknown as FaceSelection
  return beginGesture(
    tool,
    {...controller, packet: () => original},
    source,
    canvas,
    camera,
  )!
}
const keyboard: GestureInput = {
  cursor: new Vector2(400, 300),
  digits: '2',
  fine: false,
  snap: false,
}
test('repeated axis and plane chords cycle the initial frame, alternate frame and free motion', () => {
  mesh.rotation.z = Math.PI / 2
  mesh.scale.set(2, 4, 1)
  const g = edit('G')
  const first = constrainGesture(g, keyboard, 'X', false)
  const second = constrainGesture(g, first, 'X', false)
  const globalMove = solveGesture(g, first).solid.shape.effects![0]
  if (globalMove.kind !== 'move') throw Error()
  expect(globalMove.delta[0]).toBeCloseTo(0)
  expect(globalMove.delta.slice(1)).toEqual([-0.5, 0])
  expect(solveGesture(g, second).solid.shape.effects![0]).toMatchObject({
    kind: 'move',
    delta: [2, 0, 0],
  })
  expect(constrainGesture(g, second, 'X', false).axis).toBeUndefined()
  patchSettings(canvas, {orientation: 'local'})
  const local = edit('S')
  const plane = constrainGesture(local, keyboard, 'Y', true)
  expect(plane.local).toBe(true)
  expect(solveGesture(local, plane).solid.shape.effects![0]).toMatchObject({
    kind: 'scale',
    axis: 'XZ',
  })
  const alternate = constrainGesture(local, plane, 'Y', true)
  expect(alternate.local).toBe(false)
  expect(constrainGesture(local, alternate, 'Y', true).plane).toBeUndefined()
})
test('step, precision and signed direct entry use the fixed world frame', () => {
  patchSettings(canvas, {step: 0.25})
  const g = edit('G')
  const drag = {
    ...keyboard,
    axis: 'X' as const,
    digits: '',
    snap: true,
    cursor: g.start.clone().add(new Vector2(35, 0)),
  }
  expect(solveGesture(g, drag).statusValue).toBe('0.5')
  expect(solveGesture(g, {...drag, fine: true}).statusValue).toBe('0.05')
  expect(
    solveGesture(g, {...drag, fine: true, digits: '-0.37'}).statusValue,
  ).toBe('-0.37')
})
test.each(['active', 'individual', 'median', 'cursor'] as const)(
  'native %s pivot replays on resized, referenced faces',
  (pivot) => {
    patchSettings(canvas, {pivot, cursor: [0, 3, 0]})
    const gesture = edit('S')
    const shape = solveGesture(gesture, keyboard).solid.shape
    const saved = decode(encode(shape))!
    expect(saved).toEqual(shape)
    const result = solve({...initialSize, height: 2}, saved)
    const ys = Array.from(result.positions).filter((_, i) => i % 3 === 1)
    const bounds = {
      active: [-2, 2],
      individual: [0, 2],
      median: [-1, 3],
      cursor: [-3, 1],
    }
    expect([Math.min(...ys), Math.max(...ys)]).toEqual(bounds[pivot])
  },
)
test('individual origins unify touching parts before editing', () => {
  const a = [0, 0, 0],
    b = [1, 0, 0],
    c = [2, 0, 0],
    d = [3, 0, 0],
    e = [4, 0, 0]
  const {selectionPivot: origin} = selectionPivot(
    [...a, ...b, ...c, ...d, ...e],
    [
      [...a, ...b],
      [...d, ...e],
      [...b, ...c],
    ],
    new Matrix4(),
    {
      orientation: 'global',
      pivot: 'individual',
      cursor: [0, 0, 0],
      step: 0.1,
      snap: false,
      snapTarget: 'increment',
    },
  )
  expect(origin?.values).toEqual([0, 0, 0, 1, 1])
})
test('unconstrained rotation uses the view through a rotated nonuniform mesh', () => {
  mesh.rotation.y = Math.PI / 2
  mesh.scale.set(2, 1, 3)
  const g = edit('R')
  const shape = solveGesture(g, {...keyboard, digits: '90'}).solid.shape
  const result = solve(initialSize, decode(encode(shape))!)
  const ys = Array.from(result.positions).filter((_, i) => i % 3 === 1)
  expect(Math.min(...ys)).toBeCloseTo(-1)
  expect(Math.max(...ys)).toBeCloseTo(2)
})
test('cursor pivot transforms one vertex, rejecting invalid pivot and matrix data', () => {
  mesh.position.x = 2
  patchSettings(canvas, {pivot: 'cursor', cursor: [2, 0.5, 0]})
  const g = edit('S', [top.slice(0, 3)])
  const shape = solveGesture(g, {...keyboard, digits: '1.2'}).solid.shape
  const effect = shape.effects![0]
  if (effect.kind !== 'scale') throw Error()
  expect(effect.pivot?.values).toEqual([0, 0.5, 0])
  expect(solve(initialSize, decode(encode(shape))!).positions).toContain(
    Math.fround(1.1),
  )
  expect(validEffect({...effect, basis: Array(9).fill(0)})).toBe(false)
  expect(
    validEffect({...effect, pivot: {kind: 'individual', values: [99]}}),
  ).toBe(false)
})
test.each(['edge', 'face'] as const)(
  'self-snap uses the original unselected %s across preview changes',
  (snapTarget) => {
    patchSettings(canvas, {snapTarget})
    const g = edit('G', [top.slice(6, 9)])
    const point = new Vector3(snapTarget === 'edge' ? 0.499 : 0, 0.45, 0.5)
    const cursor = g.proj.project(point)
    const input = {...keyboard, digits: '', cursor, snap: true}
    const before = solveGesture(g, input)
    expect(before.target?.x).toBeCloseTo(
      g.proj.project(point.setX(snapTarget === 'edge' ? 0.5 : 0)).x,
    )
    bindMesh(g.faces.mesh, solve({...initialSize, width: 4}))
    expect(solveGesture(g, input)).toEqual(before)
  },
)

test('individual origins group selected vertices along native edges', () => {
  patchSettings(canvas, {pivot: 'individual'})
  const g = edit('S', [
    top.slice(0, 3),
    top.slice(3, 6),
    bottom.slice(6, 9),
    bottom.slice(9),
  ])
  const effect = solveGesture(g, {...keyboard, digits: '1.1'}).solid.shape
    .effects![0]
  expect(effect).toMatchObject({
    kind: 'scale',
    pivot: {kind: 'individual', values: [0, 0, 1, 1]},
  })
})
