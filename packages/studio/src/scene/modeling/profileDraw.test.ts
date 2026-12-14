import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {Matrix4, OrthographicCamera, PerspectiveCamera, Vector3} from 'three'
import {
  appendEffect,
  box,
  initialSize,
  decode,
  encode,
  type Solid,
} from './document'
import {bindKernel} from './kernel'
import {localProjection} from './ground'
import {
  drawHit,
  drawSolid,
  splicePath,
  startDrawing,
  type DrawDraft,
} from './profileDrawModel'

const wasm = new WebAssembly.Module(
  readFileSync(join(__dirname, 'kernel.wasm')),
)
const solve = bindKernel(new WebAssembly.Instance(wasm))
const base: Solid = {size: initialSize, shape: box}
function replay(d: DrawDraft, initial = base) {
  const solid = drawSolid(initial, d)!
  const restored = {...solid, shape: decode(encode(solid.shape))!}
  expect(drawSolid(restored, startDrawing(restored))).toEqual(restored)
  const packet = solve(restored.size, restored.shape, {format: 'json'})
  const report = JSON.parse(Buffer.from(packet.artifact!).toString())
  expect(report.metrics.watertight).toBe(true)
  return report.metrics.volume
}

test('drawing on transformed local planes round trips for perspective and orthographic cameras', () => {
  const matrix = new Matrix4()
    .makeRotationX(0.23)
    .scale(new Vector3(2, 3, 0.5))
    .setPosition(1, 1, 2)
  const rect = {width: 800, height: 600} as DOMRect
  for (const camera of [
    new PerspectiveCamera(55, 4 / 3, 0.1, 100),
    new OrthographicCamera(-4, 4, 3, -3, 0.1, 100),
  ]) {
    camera.position.set(4, 7, 9)
    camera.lookAt(0, 0, 0)
    camera.updateMatrixWorld()
    const p = new Vector3(0.25, 0.5, -1)
    const pixel = localProjection(camera, matrix, rect).project(p)
    for (const axis of ['x', 'y', 'z'] as const) {
      const hit = drawHit(camera, matrix, rect, pixel, axis, p[axis])!
      expect(hit.distanceTo(p)).toBeLessThan(1e-6)
    }
  }
})

test('an unfinished second hole cannot commit, completing both holes subtracts their full area', () => {
  const d = startDrawing(base)
  d.height = 2
  for (const x of [-0.35, 0.15]) {
    const points = [new Vector3(x, 0, -0.1), new Vector3(x + 0.2, 0, -0.1)]
    d.sections.push({y: 0, points})
    expect(drawSolid(base, d)).toBeUndefined()
    points.push(new Vector3(x + 0.2, 0, 0.1), new Vector3(x, 0, 0.1))
  }
  expect(replay(d)).toBeCloseTo(1.84, 5)
})

test('triangular and rectangular sections retain their authored vertices and heights', () => {
  const d = startDrawing(base, 'loft')
  expect(drawSolid(base, d)).toBeUndefined()
  d.sections[1].points = [
    new Vector3(0, 1, 0.25),
    new Vector3(0.25, 1, -0.25),
    new Vector3(-0.25, 1, -0.25),
  ]
  expect(replay(d)).toBeGreaterThan(0)
  const solid = drawSolid(base, d)!
  const after = {
    ...solid,
    shape: appendEffect(solid.shape, {
      kind: 'mirror',
      axis: 'Z',
      offset: 3,
      keep: true,
    }),
  }
  const edit = startDrawing(after)
  edit.sections[1].y = 2
  const effects = drawSolid(after, edit)!.shape.effects!
  expect(effects.map((e) => e.id)).toEqual(['op1', 'op2'])
  expect(effects[1]).toBe(after.shape.effects![1])
})

test('a 3D sweep stores the Y-up path in recipe coordinates and supports closure, twist and taper', () => {
  const d = startDrawing(base, 'sweep')
  d.closed = true
  d.angle = 10
  d.scaleEnd = 0.9
  d.path.push(new Vector3(0, 4, -1))
  expect(drawSolid(base, d)).toBeUndefined()
  d.path.push(new Vector3(4, 4, -1), new Vector3(4, 0, 0))
  expect(drawSolid(base, d)!.shape.effects![0]).toMatchObject({
    kind: 'operation',
    op: 'sweep',
    params: {
      path: [
        [0, -0, 0],
        [0, 1, 4],
        [4, 1, 4],
        [4, -0, 0],
      ],
      scaleEnd: 0.9,
      angle: 10,
      closed: true,
    },
  })
  expect(replay(d)).toBeGreaterThan(0)
})

test.each(['bezierSweep', 'nurbsSweep'] as const)(
  '%s keeps the native implicit origin, knots and weights through a handle edit',
  (tool) => {
    let d = startDrawing(base, tool)
    for (const point of [
      new Vector3(0, 2, 0),
      new Vector3(2, 4, 0),
      new Vector3(2, 6, 0),
    ])
      d = splicePath(d, d.path.length, 0, point)
    if (tool === 'nurbsSweep') {
      d.knots = [0, 0, 0, 0.4, 1, 1, 1]
      d.weights = [1, 1.2, 1, 1]
    }
    const initial = drawSolid(base, d)!
    const restored = startDrawing(initial)
    restored.path[2].x = 1.9
    expect(drawSolid(initial, restored)!.shape.effects![0]).toMatchObject({
      kind: tool,
      path: [0, 2, 0, 1.9, 4, 0, 2, 6, 0],
    })
    if (tool === 'nurbsSweep') {
      expect(restored.knots).toEqual(d.knots)
      expect(restored.weights).toEqual(d.weights)
      expect(splicePath(restored, 1, 1).weights).toEqual([1, 1, 1])
    }
    expect(replay(restored, initial)).toBeGreaterThan(0)
  },
)

test('the stack edit button targets exactly the requested profile operation', () => {
  const first = drawSolid(base, startDrawing(base))!
  const second = {
    ...first,
    shape: appendEffect(first.shape, {
      kind: 'operation',
      op: 'extrude2d',
      params: {
        profile: [
          [0, 0],
          [1, 0],
          [0, 1],
        ],
        holes: [],
        height: 3,
      },
    }),
  }
  const d = startDrawing(second, undefined, 'op1')
  expect(d.height).toBe(1)
  d.height = 2
  const changed = drawSolid(second, d)!
  expect(changed.shape.effects![0]).toMatchObject({
    id: 'op1',
    params: {height: 2},
  })
  expect(changed.shape.effects![1]).toBe(second.shape.effects![1])
  expect(drawSolid(base, d)).toBeUndefined()
})
