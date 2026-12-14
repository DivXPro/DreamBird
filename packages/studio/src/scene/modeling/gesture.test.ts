import {toolsFor} from './operators'
import {Mesh, PerspectiveCamera, Vector2, Vector3} from 'three'
import {box, initialSize} from './document'
import {beginGesture, solveGesture, type GestureInput} from './gesture'
import type {SolidController} from './commands'
import type {FaceSelection} from './selection'

const pick = {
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
  getBoundingClientRect: () => ({width: 800, height: 600}),
} as HTMLCanvasElement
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
  expect(offAxis.solid.shape.effects![0]).toMatchObject({
    kind: 'move',
    delta: [0, 0.4, 0],
  })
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
