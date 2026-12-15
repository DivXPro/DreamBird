import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {
  type LineSegments,
  Matrix4,
  Mesh,
  OrthographicCamera,
  Points,
  Scene,
  type WebGLRenderer,
  Vector2,
} from 'three'
import {gestureTargets} from './gestureSnap'
import {box, decode, encode, initialSize} from './document'
import {bindKernel, InvalidGeometry} from './kernel'
import {bindMesh, topologyOf} from './mesh'
import {faceSelection} from './selection'
import {duplicateWires, isWires, wireIds, wireIndices} from './wires'

const solve = bindKernel(
  new WebAssembly.Instance(
    new WebAssembly.Module(readFileSync(join(__dirname, 'kernel.wasm'))),
  ),
)
const first = duplicateWires(undefined, 'vertex', [[0, 1, 0]], [0, 1, 0])
const wires = duplicateWires(
  first,
  'edge',
  [
    [0, 0, 0, 1, 0, 0],
    [1, 0, 0, 1, 1, 0],
  ],
  [2, 0, 0],
)

test('copies weld shared endpoints in the new graph, leaving the original untouched', () => {
  expect(first).toEqual({vertices: [[0, 2, 0]], edges: []})
  expect(wires).toEqual({
    vertices: [
      [0, 2, 0],
      [2, 0, 0],
      [3, 0, 0],
      [3, 1, 0],
    ],
    edges: [
      [1, 2],
      [2, 3],
    ],
  })
  expect(isWires(wires)).toBe(true)
  expect(decode(encode({...box, wires}))?.wires).toEqual(wires)
  expect(isWires({...wires, vertices: [[Infinity, 0, 0]]})).toBe(false)
  expect(
    isWires({
      ...first,
      vertices: [
        [0, 1, 0],
        [0, 1 + 1e-10, 0],
      ],
    }),
  ).toBe(false)
  for (const edges of [
    [[0, 0]],
    [[-1, 1]],
    [[0, 1.5]],
    [[0, 4]],
    [
      [0, 1],
      [1, 0],
    ],
  ]) {
    const invalid = {...wires, edges}
    expect(isWires(invalid)).toBe(false)
    expect(decode(encode({...box, wires: invalid}))).toBeUndefined()
    expect(() => solve(initialSize, {...box, wires: invalid})).toThrow(
      InvalidGeometry,
    )
  }
})

test('loose graph travels with the surface in a single buffer without adding triangles', () => {
  const surface = solve(initialSize)
  const packet = solve(initialSize, {...box, wires})
  const base = surface.positions.length / 3
  expect(packet.indices).toEqual(surface.indices)
  expect(packet.triangleToFace).toEqual(surface.triangleToFace)
  expect(packet.positions.slice(surface.positions.length)).toEqual(
    new Float32Array(wires.vertices.flat()),
  )
  expect(packet.normals.slice(surface.normals.length)).toEqual(
    new Float32Array(Array(4).fill([0, 1, 0]).flat()),
  )
  expect(packet.uv.length).toBe(surface.uv.length + 8)
  expect(
    Array.from(packet.edgeEndpoints.slice(surface.edgeEndpoints.length)),
  ).toEqual([base + 1, base + 2, base + 2, base + 3])
  expect(packet.wires?.isolated).toEqual(new Uint32Array([base]))
  expect(packet.wires?.isolated.buffer).toBe(packet.positions.buffer)
  expect(packet.indices.buffer).toBe(packet.positions.buffer)
  expect(solve(initialSize)).toEqual(surface)
})

test('a loose point and a linked chain are selectable independently of the solid', () => {
  const mesh = new Mesh()
  const packet = solve(initialSize, {...box, wires})
  bindMesh(mesh, packet)
  expect(topologyOf(mesh.geometry)?.wires).toEqual(packet.wires)
  const faces = faceSelection(mesh, jest.fn())
  for (const mode of ['vertex', 'edge'] as const) {
    const indices = mode === 'edge' ? [1, 0] : [1, 2, 3, 0]
    const ids = wireIds(packet, mode, indices)
    faces.resume(mode, ids, true)
    expect(faces.capture()?.ids).toEqual(ids)
    expect(wireIndices(packet, mode, [1, ...ids])).toEqual([-1, ...indices])
    faces.resume(mode, [ids[0]], true)
    faces.linked()
    expect(faces.read()?.count).toBe(mode === 'edge' ? 2 : 3)
  }
  const isolatedId = wireIds(packet, 'vertex', [0])
  faces.resume('vertex', isolatedId, false)
  expect(faces.read()?.parts).toEqual([[0, 2, 0]])
  faces.linked()
  expect(faces.capture()?.ids).toEqual(isolatedId)
  faces.visibility('hide')
  faces.select('all')
  expect(faces.read()?.count).toBe(11)
  faces.visibility('unhide')
  faces.select('all')
  expect(faces.read()?.count).toBe(12)
  faces.stop()
})

test('object layers are reused, hidden during edit, and disposed on rebind or unmount', () => {
  const mesh = new Mesh()
  const packet = solve(initialSize, {...box, wires})
  bindMesh(mesh, packet)
  const [line, point] = mesh.children as [LineSegments, Points]
  expect(line.geometry.getAttribute('position').count).toBe(4)
  expect(point.geometry.getAttribute('position').count).toBe(1)
  bindMesh(mesh, packet)
  expect(mesh.children).toEqual([line, point])
  const faces = faceSelection(mesh, jest.fn())
  faces.toggle('vertex')
  expect(point.visible).toBe(false)
  expect(line.visible).toBe(false)
  faces.stop()
  expect(point.visible).toBe(true)
  expect(line.visible).toBe(true)
  const release = jest.fn()
  line.geometry.addEventListener('dispose', release)
  point.geometry.addEventListener('dispose', release)
  bindMesh(mesh, solve(initialSize))
  expect(release).toHaveBeenCalledTimes(2)
  expect(mesh.children).toHaveLength(0)
  bindMesh(mesh, solve(initialSize, {...box, wires: first}))
  expect(mesh.children).toHaveLength(1)
  expect(mesh.children[0]).toBeInstanceOf(Points)
  mesh.geometry.dispose()
  expect(mesh.children).toHaveLength(0)
})

test('the evaluated surface cannot share a float32 anchor with a wire', () => {
  const corner = Array.from(solve(initialSize).positions.slice(0, 3))
  corner[0] += 1e-10
  const overlap = {vertices: [corner], edges: []}
  expect(isWires(overlap)).toBe(true)
  expect(() => solve(initialSize, {...box, wires: overlap})).toThrow(
    InvalidGeometry,
  )
})

test('isolated dots are vertex snap targets unless selected', () => {
  const packet = solve(initialSize, {...box, wires})
  const targets = (anchors: number[]) =>
    gestureTargets(
      'vertex',
      new Mesh(),
      new Matrix4(),
      packet,
      anchors,
      ({x, y}) => new Vector2(x, y),
      new OrthographicCamera(),
      {} as HTMLCanvasElement,
    ).targets
  expect(targets([]).size).toBe(12)
  expect(targets([]).get('0,2,0')?.point.toArray()).toEqual([0, 2, 0])
  expect(targets([0, 2, 0]).has('0,2,0')).toBe(false)
})

test('hidden polygons leave wire-only components visible and selectable', () => {
  const mesh = new Mesh()
  const packet = solve(initialSize, {...box, wires})
  bindMesh(mesh, packet)
  const faces = faceSelection(mesh, jest.fn())
  faces.toggle('face')
  faces.select('all')
  faces.visibility('hide')
  faces.toggle('vertex')
  faces.select('all')
  expect(faces.read()?.count).toBe(4)
  const dots = mesh.children.find(
    (child) => child instanceof Points && child.visible,
  ) as Points
  expect(dots.geometry.getAttribute('position').count).toBe(4)
  faces.visibility('hide')
  faces.select('all')
  expect(faces.read()?.count).toBe(0)
  faces.stop()
})

test('X-ray box selection hits an isolated point and a loose edge off the surface', () => {
  const scene = new Scene()
  const mesh = new Mesh()
  scene.add(mesh)
  const packet = solve(initialSize, {...box, wires})
  bindMesh(mesh, packet)
  const faces = faceSelection(mesh, jest.fn())
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 20)
  const gl = {
    domElement: {getBoundingClientRect: () => ({width: 100, height: 100})},
  } as unknown as WebGLRenderer
  const rect = {left: 48, top: 48, width: 4, height: 4}
  for (const mode of ['vertex', 'edge'] as const) {
    if (mode === 'vertex') camera.position.set(0, 2, 5)
    else camera.position.set(2.5, 0, 5)
    faces.resume(mode, [], true)
    faces.pick(gl, scene, camera, rect, 'replace')
    expect(faces.capture()?.ids).toEqual(wireIds(packet, mode, [0]))
  }
  faces.stop()
})

test('solid export never silently drops legacy loose geometry', () => {
  expect(() => solve(initialSize, {...box, wires}, {format: 'stl'})).toThrow(
    /loose/i,
  )
})
