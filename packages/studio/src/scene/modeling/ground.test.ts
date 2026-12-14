import {PerspectiveCamera} from 'three'
import {groundPlacement, groundProjection} from './ground'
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
