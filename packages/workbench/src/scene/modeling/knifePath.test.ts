import {
  Matrix4,
  OrthographicCamera,
  PerspectiveCamera,
  Vector2,
  Vector3,
} from 'three'
import {knifePaths, knifeScene, knifeSurface} from './knifePath'

const rect = {width: 400, height: 400}
const packet = {
  positions: new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]),
  indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
  edgeEndpoints: new Uint32Array([0, 1, 1, 2, 2, 3, 3, 0]),
}
function ortho() {
  const camera = new OrthographicCamera(-2, 2, 2, -2, 0.1, 100)
  camera.position.z = 5
  camera.updateMatrixWorld()
  return camera
}

test('snaps to authored boundaries and vertices, never to a hidden diagonal', () => {
  const {pick, segment} = knifeSurface(packet, ortho(), new Matrix4(), rect)
  const a = pick(new Vector2(95, 200))!,
    b = pick(new Vector2(303, 200))!
  expect(a.local.toArray()).toEqual([-1, 0, 0])
  expect(pick(new Vector2(102, 101))!.local.toArray()).toEqual([-1, 1, 0])
  expect(pick(new Vector2(200, 201))!.local.y).toBeCloseTo(-0.01)
  expect(segment(a, b)!.map((p) => p.toArray())).toEqual([
    [0, 0, 0],
    [1, 0, 0],
  ])
  expect(segment(a, a)).toBeUndefined()
})

test('perspective stroke follows a transformed crease in object coordinates', () => {
  const camera = new PerspectiveCamera(58, 1, 0.1, 100)
  camera.position.set(0.3, 0.5, 5)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  const world = new Matrix4().makeRotationY(0.3)
  const project = (p: Vector3) => {
    const v = p.applyMatrix4(world).project(camera)
    return new Vector2((1 + v.x) * 200, (1 - v.y) * 200)
  }
  const positions = new Float32Array([-1, 0, 0, 0, -1, 1, 0, 1, 1, 1, 0, 0])
  const {pick, segment} = knifeSurface(
    {
      ...packet,
      positions,
      indices: new Uint32Array([0, 1, 2, 1, 3, 2]),
      edgeEndpoints: new Uint32Array(),
    },
    camera,
    world,
    rect,
  )
  const a = pick(project(new Vector3(-0.5, 0, 0.5)))!,
    b = pick(project(new Vector3(0.5, 0, 0.5)))!
  const path = segment(a, b)!
  expect(path).toHaveLength(2)
  expect(a.local.x).toBeCloseTo(-0.5)
  expect(path[0].x).toBeCloseTo(0)
  expect(path[0].z).toBeCloseTo(1)
  expect(path[1].x).toBeCloseTo(0.5)
})

test('refuses to bridge a depth discontinuity or empty space', () => {
  const positions = new Float32Array([
    ...packet.positions,
    -0.3,
    -1,
    1,
    0.3,
    -1,
    1,
    0,
    1,
    1,
  ])
  const {pick, segment} = knifeSurface(
    {
      ...packet,
      positions,
      indices: new Uint32Array([...packet.indices, 4, 5, 6]),
    },
    ortho(),
    new Matrix4(),
    rect,
  )
  expect(pick(new Vector2(200, 200))!.local.z).toBeCloseTo(1)
  expect(
    segment(pick(new Vector2(125, 200))!, pick(new Vector2(275, 200))!),
  ).toBeUndefined()
  const split = knifeSurface(
    {
      ...packet,
      positions: new Float32Array([
        -1, -1, 0, -0.4, -1, 0, -0.7, 1, 0, 0.4, -1, 0, 1, -1, 0, 0.7, 1, 0,
      ]),
      indices: new Uint32Array([0, 1, 2, 3, 4, 5]),
      edgeEndpoints: new Uint32Array(),
    },
    ortho(),
    new Matrix4(),
    rect,
  )
  expect(
    split.segment(
      split.pick(new Vector2(130, 200))!,
      split.pick(new Vector2(270, 200))!,
    ),
  ).toBeUndefined()
})

test('occlusion splits the background path without joining through a front mesh', () => {
  const camera = ortho()
  const surface = knifeScene([
    knifeSurface(packet, camera, new Matrix4(), rect, 0),
    knifeSurface(
      packet,
      camera,
      new Matrix4().makeScale(0.2, 1, 1).setPosition(0, 0, 1),
      rect,
      1,
    ),
    knifeSurface(
      packet,
      camera,
      new Matrix4().makeTranslation(0, 0, -1),
      rect,
      2,
    ),
  ])
  const spans = surface.segment(new Vector2(60, 200), new Vector2(340, 200))!
  expect(spans.map((s) => s.owner)).toEqual([0, 1, 0])
  expect(spans[0].points.at(-1)!.x).toBeCloseTo(-0.2)
  expect(spans[2].points[0].x).toBeCloseTo(0.2)
  expect(surface.segment(new Vector2(0, 0), new Vector2(400, 0))).toEqual([])
})

test('intersecting solids exchange visibility inside a projected triangle', () => {
  const camera = ortho()
  const surface = knifeScene([
    knifeSurface(packet, camera, new Matrix4(), rect, 0),
    knifeSurface(
      packet,
      camera,
      new Matrix4().makeRotationY(Math.PI / 4).setPosition(0, 0, 0.25),
      rect,
      1,
    ),
  ])
  const spans = surface.segment(new Vector2(145, 200), new Vector2(255, 200))!
  expect(spans.map((s) => s.owner)).toEqual([1, 0])
  expect(spans[0].points.at(-1)!.x).toBeCloseTo(Math.SQRT2 * 0.25)
  expect(spans[1].points[0].x).toBeCloseTo(0.25)
})

test('through joins a polyline on both sides and on fully occluded solids', () => {
  const camera = ortho()
  const shell = {
    ...packet,
    positions: new Float32Array([
      ...packet.positions,
      ...packet.positions.map((v, i) => (i % 3 === 2 ? -1 : v)),
    ]),
    indices: new Uint32Array([...packet.indices, 6, 5, 4, 7, 6, 4]),
  }
  const scene = knifeScene([
    knifeSurface(shell, camera, new Matrix4(), rect, 0),
    knifeSurface(
      packet,
      camera,
      new Matrix4().makeTranslation(0, 0, -2),
      rect,
      1,
    ),
  ])
  const a = new Vector2(50, 200),
    b = new Vector2(175, 175),
    c = new Vector2(360, 200)
  const paths = knifePaths([
    scene.segment(a, b, true)!,
    scene.segment(b, c, true)!,
  ])
  expect(paths.map((p) => p.owner)).toEqual([0, 0, 1])
  for (const {points} of paths) {
    expect(points[0].x).toBeCloseTo(-1)
    expect(points[1].y).toBeCloseTo(0.25)
    expect(points.at(-1)!.x).toBeCloseTo(1)
    expect(points.every((p) => p.z === points[0].z)).toBe(true)
  }
  expect(paths[0].points[0].z).not.toBe(paths[1].points[0].z)
})

test('through accepts endpoints off the solid and deduplicates diagonal spans', () => {
  const scene = knifeScene([knifeSurface(packet, ortho(), new Matrix4(), rect)])
  const a = new Vector2(10, 390)
  expect(scene.pick(a)).toBeUndefined()
  expect(scene.pick(a, true)).toBe(a)
  expect(scene.segment(a, new Vector2(390, 10), true)).toHaveLength(1)
})
