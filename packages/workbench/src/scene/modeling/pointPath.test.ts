import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {Vector2, Vector3} from 'three'
import {bindTopology} from './kernel'
import {emptyTopology} from './editable'
import {faceWorkplane, pointPath, snapPointTarget} from './pointPath'

const edit = bindTopology(
  new WebAssembly.Instance(
    new WebAssembly.Module(readFileSync(join(__dirname, 'kernel.wasm'))),
  ),
)

test('one transaction closes a chain, reusing existing vertices and undirected edges', () => {
  const a = {id: 1, point: new Vector3(0, 0, 0)}
  const b = {id: 2, point: new Vector3(1, 0, 0)}
  const c = {point: new Vector3(1, 1, 0)}
  const d = {point: new Vector3(0, 1, 0)}
  const mesh = edit({
    mesh: emptyTopology(),
    expectedGeneration: 0,
    commands: [
      {op: 'createVertex', position: a.point.toArray()},
      {op: 'createVertex', position: b.point.toArray()},
      {op: 'connect', vertices: [2, 1]},
    ],
  }).mesh
  const {commands, vertices} = pointPath(mesh, [a, b, c, d, a, d], true)
  expect(vertices).toEqual([1, 2, 4, 5])
  const result = edit({mesh, expectedGeneration: mesh.generation, commands})
  expect(result.mesh.vertices.map((v) => v.id)).toEqual(vertices)
  expect(result.mesh.edges).toHaveLength(4)
  expect(result.mesh.generation).toBe(mesh.generation + 1)
  expect(mesh.vertices).toHaveLength(2)
  expect(pointPath(mesh, [a, b, c, d, a], false).commands).toEqual(
    commands.slice(0, 2),
  )
})

test.each(['x', 'y', 'z'] as const)(
  'snapping respects the %s work plane offset',
  (axis) => {
    const position = new Vector3(0.1234, 0.5678, 0.9012)
    const target = {point: position.clone()}
    const other = {point: position.clone()}
    other.point[axis] += 0.5
    const hit = (targets: {point: Vector3}[]) =>
      snapPointTarget(
        position,
        new Vector2(0, 0),
        axis,
        () => new Vector2(2, 1),
        targets,
      )
    expect(hit([other, target])).toBe(target)
    const rounded = new Vector3(0.12, 0.57, 0.9)
    rounded[axis] = position[axis]
    expect(hit([other]).point).toEqual(rounded)
  },
)

test('a sloped face with collinear corners supports offset grids and vertex reuse', () => {
  const mesh = emptyTopology()
  mesh.vertices = [
    [1, 2, 3],
    [2, 2, 4],
    [3, 2, 5],
    [3, 4, 5],
    [1, 4, 3],
  ].map((position, i) => ({id: i + 1, position}))
  mesh.faces.push({id: 6, vertices: [1, 2, 3, 4, 5]})
  const frame = faceWorkplane(mesh, 6)!
  const normal = new Vector3(-1, 0, 1).normalize()
  expect(
    new Vector3().setFromMatrixColumn(frame, 1).distanceTo(normal),
  ).toBeLessThan(1e-10)
  const origin = new Vector3(1, 2, 3)
  const offset = new Vector3(0.173, 0.4, -0.612)
  const target = {id: 1, point: origin}
  const snap = (hit: Vector3) =>
    snapPointTarget(
      hit,
      new Vector2(),
      'y',
      () => new Vector2(),
      [target],
      frame,
    )
  expect(snap(new Vector3())).toBe(target)
  const result = snap(offset)
  expect(result.point.clone().sub(origin).dot(normal)).toBeCloseTo(0.4)
  expect(result.point).toEqual(
    new Vector3(0.17, 0.4, -0.61).applyMatrix4(frame),
  )
  expect(faceWorkplane(mesh, 99)).toBeUndefined()
  mesh.vertices[3].position[2]++
  expect(faceWorkplane(mesh, 6)).toBeUndefined()
})
