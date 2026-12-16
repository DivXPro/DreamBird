import type {EditableRecord} from './editable'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {
  DoubleSide,
  Mesh,
  OrthographicCamera,
  Scene,
  type WebGLRenderer,
} from 'three'
import {appendEffect, box, initialSize} from './document'
import {bindKernel} from './kernel'
import {bindMesh} from './mesh'
import {faceSelection} from './selection'

const solve = bindKernel(
  new WebAssembly.Instance(
    new WebAssembly.Module(readFileSync(join(__dirname, 'kernel.wasm'))),
  ),
)
const read = jest.fn()
const gl = {
  getRenderTarget: jest.fn(),
  getActiveCubeFace: jest.fn(),
  getActiveMipmapLevel: jest.fn(),
  getClearColor: jest.fn(),
  getClearAlpha: jest.fn(),
  setRenderTarget: jest.fn(),
  setClearColor: jest.fn(),
  shadowMap: {enabled: true},
  autoClear: true,
  clear: jest.fn(),
  render: jest.fn(),
  readRenderTargetPixels: read,
  domElement: {getBoundingClientRect: () => ({width: 100, height: 100})},
} as unknown as WebGLRenderer
const center = {left: 49, top: 49, width: 2, height: 2}

test('selection IDs restore mode, selected features, and X-ray', () => {
  const {faces} = fixture()
  faces.toggle('edge')
  faces.select('all')
  faces.toggleXray(true)
  const saved = faces.capture()!
  faces.stop()
  faces.resume(saved.mode, saved.ids, saved.xray)
  expect(faces.read()).toMatchObject({mode: 'edge', count: 12, xray: true})
  faces.stop()
})

test('linked selection expands a selected edge to its connected component', () => {
  const {faces, scene, camera} = fixture()
  faces.toggle('edge')
  read.mockImplementation((_target, _x, _y, _width, _height, pixels) => {
    pixels[0] = 1
  })
  faces.pick(gl, scene, camera, center, 'replace', 8)
  expect(faces.linked()).toBe(true)
  expect(faces.read()?.count).toBe(12)
  faces.stop()
})

test('hiding faces filters render triangles and restores geometry on exit', () => {
  const {faces, mesh} = fixture()
  const original = mesh.geometry.index!
  faces.toggle('face')
  const all = faces.capture()!
  faces.resume('face', [all.ids[0] ?? 1], false)
  expect(faces.read()?.count).toBe(1)
  expect(faces.visibility('hide')).toBe(true)
  expect(mesh.geometry.index!.count).toBeLessThan(original.count)
  faces.select('all')
  expect(faces.read()?.count).toBe(5)
  faces.visibility('unhide')
  expect(mesh.geometry.index!.count).toBe(original.count)
  faces.stop()
  expect(mesh.geometry.index).toBe(original)
})

function fixture(packet = solve(initialSize)) {
  const scene = new Scene()
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 20)
  camera.position.set(0, 0.5, 5)
  const mesh = new Mesh()
  scene.add(mesh)
  bindMesh(mesh, packet)
  const faces = faceSelection(mesh, jest.fn())
  return {mesh, faces, scene, camera}
}

test('Alt picks walk across a closed cut, Ctrl+Alt follows a quad ring, Shift adds', () => {
  const packet = solve(
    initialSize,
    appendEffect(box, {
      kind: 'loopCut',
      ratio: 0.5,
      anchors: [-0.5, 0, 0.5, 0.5, 0, 0.5],
    }),
  )
  const {faces, scene, camera} = fixture(packet)
  faces.toggle('edge')
  const offset = packet.edgeEndpoints.findIndex(
    (v, i, edges) =>
      i % 2 === 0 &&
      packet.positions[3 * v] === 0 &&
      packet.positions[3 * edges[i + 1]] === 0,
  )
  expect(offset).toBeGreaterThanOrEqual(0)
  read.mockImplementation((_target, _x, _y, _width, _height, pixels) => {
    pixels[0] = offset / 2 + 1
  })
  expect(faces.pick(gl, scene, camera, center, 'replace', 8, 'loop')).toBe(true)
  expect(faces.read()?.count).toBe(4)
  for (const edge of faces.read()!.parts!) {
    expect(edge[0]).toBe(0)
    expect(edge[3]).toBe(0)
  }
  faces.pick(gl, scene, camera, center, 'add', 8, 'ring')
  // The loop and ring share two edges.
  expect(faces.read()?.count).toBe(8)
  faces.pick(gl, scene, camera, center, 'replace', 8)
  expect(faces.select('loop')).toBe(true)
  expect(faces.read()?.count).toBe(4)
  expect(faces.select('ring')).toBe(true)
  expect(faces.read()?.count).toBe(6)
  faces.stop()
})

test('loops stop at poles and rings ignore diagonals and split normals', () => {
  const {faces, scene, camera} = fixture()
  faces.toggle('edge')
  expect(faces.select('loop')).toBe(false)
  read.mockImplementation((_target, _x, _y, _width, _height, pixels) => {
    pixels[0] = 1
  })
  faces.pick(gl, scene, camera, center, 'replace', 8, 'loop')
  expect(faces.read()?.count).toBe(1)
  faces.select('ring')
  expect(faces.read()?.count).toBe(4)
  faces.select('invert')
  expect(faces.read()?.count).toBe(8)
  faces.stop()
})

test('select commands use unique logical features and reject stale revisions', () => {
  const {faces, mesh} = fixture()
  for (const [mode, count] of [
    ['vertex', 8],
    ['edge', 12],
    ['face', 6],
  ] as const) {
    faces.toggle(mode)
    expect(faces.select('all')).toBe(true)
    expect(faces.read()).toMatchObject({count, pinned: true})
    expect(faces.read()?.anchors).toHaveLength(24)
    faces.select('none')
    expect(faces.read()).toMatchObject({mode, count: 0, pinned: false})
    faces.select('invert')
    expect(faces.read()?.count).toBe(count)
  }
  bindMesh(mesh, solve(initialSize))
  expect(faces.select('invert')).toBe(false)
  expect(faces.read()).toBeNull()
  expect(mesh.children).toHaveLength(0)
})

test('X-ray box selects occluded features while respecting visibility, transforms and clipping', () => {
  const {faces, mesh, scene, camera} = fixture()
  const material = mesh.material
  const corner = {...center, left: 24, top: 24}
  const select = (rect = center) =>
    faces.pick(gl, scene, camera, rect, 'replace')
  faces.toggle('vertex')
  expect(faces.toggleXray()).toBe(true)
  select(corner)
  expect(faces.read()).toMatchObject({xray: true, count: 2})
  for (const child of mesh.children)
    expect(child).toMatchObject({material: {depthTest: false}})
  faces.toggle('edge')
  select({...center, top: 24})
  expect(faces.read()?.count).toBe(2)
  faces.toggle('face')
  select()
  expect(faces.read()?.count).toBe(2)
  expect(mesh.children.at(-1)).toMatchObject({
    material: {side: DoubleSide, depthTest: false},
  })
  mesh.position.x = 1
  select()
  expect(faces.read()?.count).toBe(0)
  mesh.position.x = 0
  camera.far = 5
  camera.updateProjectionMatrix()
  select()
  expect(faces.read()?.count).toBe(1)
  mesh.visible = false
  select()
  expect(faces.read()?.count).toBe(0)
  mesh.visible = true
  faces.toggleXray()
  expect(faces.read()?.xray).toBe(false)
  expect(mesh.children[0]).toMatchObject({material: {depthTest: true}})
  expect(mesh.material).toBe(material)
  faces.stop()
})

test('a single-pixel face click keeps the GPU depth test even in X-ray mode', () => {
  const {faces, scene, camera} = fixture()
  faces.toggle('face')
  faces.toggleXray()
  const pixel = {...center, width: 1, height: 1}
  read.mockImplementationOnce((_target, _x, _y, _width, _height, pixels) => {
    pixels[0] = 1
  })
  expect(faces.pick(gl, scene, camera, pixel, 'replace', 0.5)).toBe(true)
  expect(faces.read()?.count).toBe(1)
  read.mockImplementationOnce(() => {})
  expect(faces.pick(gl, scene, camera, pixel, 'replace', 0.5)).toBe(false)
  expect(faces.read()?.count).toBe(1)
  faces.stop()
})

test.each(['vertex', 'edge'] as const)(
  'M20 isolate %s, cancel a draft and unhide without mutating source indices',
  (mode) => {
    const {mesh, faces} = fixture()
    const original = mesh.geometry.index!
    const indices = Array.from(original.array)
    faces.resume(mode, [1], false)
    expect(faces.visibility('isolate')).toBe(true)
    const restore = faces.snapshot()
    faces.stop()
    restore()
    faces.select('all')
    expect(faces.read()?.count).toBe(1)
    faces.visibility('unhide')
    faces.select('all')
    expect(faces.read()?.count).toBe(mode === 'edge' ? 12 : 8)
    faces.stop()
    expect(mesh.geometry.index).toBe(original)
    expect(Array.from(original.array)).toEqual(indices)
  },
)
test('M20 switch element modes with hidden faces and keep the same raycast topology', () => {
  const {mesh, faces} = fixture()
  faces.resume('face', [1], false)
  faces.visibility('hide')
  faces.toggle('edge')
  faces.toggle('face')
  faces.select('all')
  expect(faces.read()?.count).toBe(5)
  expect(mesh.geometry.index?.count).toBe(30)
  faces.stop()
  expect(mesh.geometry.index?.count).toBe(36)
})

test('M18 capture keeps the pick order and only one representative per face', () => {
  const {faces} = fixture()
  faces.resume('face', [5, 1], false)
  expect(faces.capture()?.ids).toEqual([5, 1])
  expect(faces.selectedRoles()).toEqual([2, 0])
  faces.stop()
})

test('editable clicks cycle coincident points, linked selection and hiding stay inside one component', () => {
  const {faces, mesh, scene, camera} = fixture()
  const editable: EditableRecord = {
    version: 1,
    generation: 0,
    nextId: 7,
    vertices: [
      [0, 0, 0],
      [1, 0, 0],
      [0, 0, 0],
      [0, 1, 0],
    ].map((position, i) => ({id: i + 1, position})),
    edges: [
      {id: 5, vertices: [1, 2]},
      {id: 6, vertices: [3, 4]},
    ],
    faces: [],
  }
  bindMesh(
    mesh,
    solve(initialSize, {kind: 'mesh', data: [[], [], []], editable}),
  )
  faces.toggle('vertex')
  read.mockImplementation((_target, _x, _y, _width, _height, pixels) => {
    pixels[0] = 1
  })
  faces.pick(gl, scene, camera, center, 'replace', 8)
  expect(faces.selectedElementIds()).toEqual([1])
  faces.pick(gl, scene, camera, center, 'replace', 8)
  expect(faces.selectedElementIds()).toEqual([3])
  faces.linked()
  expect(faces.selectedElementIds()).toEqual([3, 4])
  faces.visibility('hide')
  faces.select('all')
  expect(faces.selectedElementIds()).toEqual([1, 2])
  faces.visibility('unhide')
  faces.select('all')
  expect(faces.selectedElementIds()).toEqual([1, 2, 3, 4])
  faces.stop()
})

test('M25 modes convert only complete editable boundaries and retain coincident IDs', () => {
  const editable: EditableRecord = {
    version: 1,
    generation: 0,
    nextId: 12,
    vertices: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 1, 0],
      [0, 1, 0],
      [0, 0, 0],
    ].map((position, i) => ({id: i + 1, position})),
    edges: [
      [1, 2],
      [2, 3],
      [3, 4],
      [4, 1],
      [5, 2],
    ].map((vertices, i) => ({id: i + 6, vertices})),
    faces: [{id: 11, vertices: [1, 2, 3, 4]}],
  }
  const {faces} = fixture(
    solve(initialSize, {kind: 'mesh', data: [[], [], []], editable}),
  )
  faces.toggle('face')
  faces.select('all')
  faces.toggle('edge')
  expect(faces.selectedElementIds()).toEqual([6, 7, 8, 9])
  faces.toggle('vertex')
  expect(faces.selectedElementIds()).toEqual([1, 2, 3, 4])
  faces.toggle('face')
  expect(faces.selectedElementIds()).toEqual([11])
  faces.toggle('edge')
  faces.selectElementIds('edge', [6, 8])
  faces.toggle('face')
  expect(faces.selectedElementIds()).toEqual([])
  faces.stop()
})

test('M25 point picks compare squared distances to CSS pixel centers', () => {
  const {faces, scene, camera} = fixture()
  faces.toggle('vertex')
  read.mockImplementationOnce((_target, _x, _y, _width, _height, pixels) => {
    pixels[0] = 1
    pixels[4 * (1 + 4)] = 2
  })
  const hit = faces.probe(
    gl,
    scene,
    camera,
    {...center, left: 48, top: 48, width: 4, height: 4},
    8,
  )
  expect(hit?.distanceSq).toBe(0.5)
  expect(faces.read()?.pinned).toBe(false)
  faces.toggle('edge')
  expect(hit?.select('replace')).toBe(false)
  expect(faces.read()?.pinned).toBe(false)
  faces.stop()
})
