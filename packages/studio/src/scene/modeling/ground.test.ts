import {PerspectiveCamera, Euler, Vector3, Matrix4} from 'three'
import {
  groundPlacement,
  groundProjection,
  workplane,
  localProjection,
} from './ground'
import {profile} from './document'

test('perspective drawing projects back to the same XZ position and rejects the sky', () => {
  const camera = new PerspectiveCamera(75, 16 / 9, 0.1, 100)
  camera.position.set(2, 2, 4)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  const plane = groundProjection(camera, 1280, 720)
  for (const p of [
    {x: 0, z: 0},
    {x: 1.5, z: -1.25},
  ]) {
    const pixel = plane.project(p)
    expect(pixel.visible).toBe(true)
    const point = plane.locate(pixel.x, pixel.y)!
    expect(point.x).toBeCloseTo(p.x)
    expect(point.z).toBeCloseTo(p.z)
  }
  expect(plane.locate(640, 0)).toBeUndefined()
})
test('world-space drawing keeps local vertex IDs and translates the base only once', () => {
  const points = [
    {id: 'p1', x: 3, z: 5},
    {id: 'p2', x: 6, z: 7},
    {id: 'p3', x: 3, z: 7},
  ]
  const {solid, origin} = groundPlacement(points, profile(points, 3))
  expect(origin).toEqual({x: 4.5, y: 0, z: 6})
  expect(
    solid.shape.kind === 'profile' &&
      solid.shape.points.map((p) => ({
        ...p,
        x: p.x + origin.x,
        z: p.z + origin.z,
      })),
  ).toEqual(points)
})

test('arbitrarily oriented plane projects and persists its +Y extrusion frame', () => {
  const camera = new PerspectiveCamera(60, 1, 0.01, 500)
  camera.position.set(4, 5, 7)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  for (const n of [
    new Vector3(0, 0, 1),
    new Vector3(1, 0, 0),
    new Vector3(-1, 2, 3).normalize(),
  ]) {
    const frame = workplane(n.clone().multiplyScalar(0.25), n)
    const plane = groundProjection(camera, 600, 600, frame)
    const pos = plane.project({x: 1, z: -0.25})
    const hit = plane.locate(pos.x, pos.y)!
    expect(hit.x).toBeCloseTo(1, 6)
    expect(hit.z).toBeCloseTo(-0.25, 6)
    const {origin} = groundPlacement(
      [
        {id: 'p0', x: -1, z: -1},
        {id: 'p1', x: 1, z: 1},
      ],
      {shape: {kind: 'box'}, size: {width: 2, height: 1, depth: 2}},
      frame,
    )
    expect(
      new Vector3(origin.x, origin.y, origin.z).distanceTo(
        n.clone().multiplyScalar(0.25),
      ),
    ).toBeLessThan(1e-6)
    const r = origin.rotation!
    expect(
      new Vector3(0, 1, 0).applyEuler(new Euler(r.x, r.y, r.z)).distanceTo(n),
    ).toBeLessThan(1e-6)
  }
})
test('opening controls invert a scaled and rotated wall transform on either side', () => {
  const camera = new PerspectiveCamera(60, 1, 0.01, 500)
  camera.position.set(4, 5, 7)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  const matrix = new Matrix4()
    .makeRotationY(-0.3)
    .scale(new Vector3(2, 0.8, 1.4))
    .setPosition(-1, 0.25, 2)
  const view = localProjection(camera, matrix, {
    width: 900,
    height: 900,
  } as DOMRect)
  for (const z of [-0.125, 0.125]) {
    const p = new Vector3(1.1, 1.6, z)
    expect(view.intersect(view.project(p), z)!.distanceTo(p)).toBeLessThan(1e-6)
  }
})

test('axis drags invert perspective on rotated nonuniformly scaled objects and have an end-on fallback', () => {
  const camera = new PerspectiveCamera(50, 1, 0.01, 500)
  camera.position.set(4, 5, 7)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  const matrix = new Matrix4()
    .makeRotationY(-0.6)
    .scale(new Vector3(2, 1, 0.45))
  const projection = localProjection(camera, matrix, {
    width: 800,
    height: 800,
  } as DOMRect)
  const point = new Vector3(0.5, 0.5, 0)
  for (const direction of [
    new Vector3(1, 0, 0),
    new Vector3(0, 1, 0),
    new Vector3(0, 0, 1),
  ]) {
    const drag = projection.axisDrag(point, direction)
    for (const d of [-1.7, 0.3, 2.15]) {
      const target = point.clone().addScaledVector(direction, d)
      expect(
        drag.distance(
          projection.project(target).sub(projection.project(point)),
        ),
      ).toBeCloseTo(d, 6)
    }
  }
  const endOn = projection.axisDrag(
    point,
    projection.eye.clone().sub(point).normalize(),
  )
  expect(endOn.distance(endOn.tangent)).toBeCloseTo(1)
})
