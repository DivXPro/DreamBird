import {mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {Box3, Matrix4, Mesh, Vector3} from 'three'
import {
  appendEffect,
  box,
  decode,
  encode,
  initialSize,
  modifyStack,
  type Dimensions,
  type Shape,
} from './document'
import {bindKernel, bindTopology, InvalidGeometry, type Packet} from './kernel'
import {emptyTopology, topologyShape} from './editable'
import {bindMesh} from './mesh'
import {meshParts} from './meshParts'
import {anchorsAt, snapshot} from './topology'

const scenes = require('../../../../../tests/scenes/modeling/solids.json')
const wasm = new WebAssembly.Module(
  readFileSync(join(__dirname, 'kernel.wasm')),
)
const solve = bindKernel(new WebAssembly.Instance(wasm))
const metrics: {name: string; value: number; unit: string; limit?: number}[] =
  []
afterAll(() => {
  const dir = process.env.SCENE_REPORT_DIR
  if (dir) {
    mkdirSync(dir, {recursive: true})
    writeFileSync(join(dir, 't4.json'), JSON.stringify(metrics, null, 2))
  }
})

function mesh(size = initialSize) {
  const m = new Mesh()
  bindMesh(m, solve(size))
  return m
}

function replay(shape: Shape, size: Dimensions = initialSize) {
  const restored = decode(encode(shape))
  expect(restored).toBeDefined()
  return solve(size, restored)
}

// Inspect the actual triangle stream independently of the kernel's solid flag.
// Split UV/normal corners denote the same geometric vertex in these fixtures.
function checkSolid(
  name: string,
  packet: Packet,
  volume: number,
  area: number,
  euler = 2,
) {
  const {positions, indices, normals, triangleToFace} = packet
  const bounds = new Box3()
  const vertices = new Set<string>()
  const edges = new Map<string, number>()
  let signedVolume = 0,
    surface = 0,
    minDot = 1,
    minArea = Infinity
  const triangles = indices.length / 3
  expect(triangleToFace).toHaveLength(triangles)
  for (let i = 0; i < indices.length; i += 3) {
    const points = [0, 1, 2].map((j) =>
      new Vector3().fromArray(positions, indices[i + j] * 3),
    )
    const [a, b, c] = points
    const normal = b.clone().sub(a).cross(c.clone().sub(a))
    const faceArea = normal.length() / 2
    minArea = Math.min(minArea, faceArea)
    surface += faceArea
    signedVolume += a.dot(normal) / 6
    normal.normalize()
    const keys = points.map((p) => p.toArray().join())
    for (let j = 0; j < 3; j++) {
      bounds.expandByPoint(points[j])
      const vertexNormal = new Vector3().fromArray(normals, indices[i + j] * 3)
      minDot = Math.min(minDot, normal.dot(vertexNormal))
      vertices.add(keys[j])
      const edge = keys[j] + '/' + keys[(j + 1) % 3]
      edges.set(edge, (edges.get(edge) ?? 0) + 1)
    }
  }
  let unpaired = 0
  for (const [edge, count] of edges) {
    const [from, to] = edge.split('/')
    if (count !== 1 || edges.get(to + '/' + from) !== 1) unpaired++
  }
  const characteristic = vertices.size - edges.size / 2 + triangles
  const relativeError = Math.max(
    Math.abs(signedVolume / volume - 1),
    Math.abs(surface / area - 1),
  )
  // Positions and normals cross the WASM boundary as float32.
  const limit = 1e-5
  metrics.push(
    {name: name + '.triangles', value: triangles, unit: 'triangles'},
    {name: name + '.unpaired', value: unpaired, unit: 'edges', limit: 0},
    {
      name: name + '.maxRelativeError',
      value: relativeError,
      unit: 'ratio',
      limit,
    },
  )
  expect(minArea).toBeGreaterThan(0)
  expect(minDot).toBeGreaterThan(0.999)
  expect({unpaired, characteristic}).toEqual({
    unpaired: 0,
    characteristic: euler,
  })
  expect(relativeError).toBeLessThanOrEqual(limit)
  return bounds
}

test('T4 MD01 primitive has six quad faces and twelve modeling edges', () => {
  const size = scenes.MD01
  const packet = solve(size)
  expect(new Set(packet.triangleToFace).size).toBe(6)
  expect(packet.edgeEndpoints).toHaveLength(24)
  expect(packet.indices).toHaveLength(36)
  expect(checkSolid('MD01', packet, 24, 52)).toEqual(
    new Box3(new Vector3(-2, 0, -1), new Vector3(2, 3, 1)),
  )
})

test('T4 MD02 inset and extrusion add only the inner prism and side walls', () => {
  const {inset, depth} = scenes.MD02
  const anchors = anchorsAt(mesh(), 0, new Vector3(0, 0.5, 0.5), 'face')!
  const shape = appendEffect(box, {kind: 'faceDetail', inset, depth, anchors})
  const side = 1 - 2 * inset
  checkSolid('MD02', replay(shape), 1 + side ** 2 * depth, 6 + 4 * side * depth)
})

test('T4 MD03 segmented bevel follows the polygonal quarter-circle profile', () => {
  const {radius, segments} = scenes.MD03
  for (const n of segments) {
    const shape = appendEffect(box, {
      kind: 'fillet',
      anchors: [-0.5, 0, 0.5, 0.5, 0, 0.5],
      radius,
      segments: n,
    })
    const angle = Math.PI / (2 * n)
    const removed = radius ** 2 * (1 - (n * Math.sin(angle)) / 2)
    const arc = 2 * n * radius * Math.sin(angle / 2)
    checkSolid(
      'MD03.' + n,
      replay(shape),
      1 - removed,
      6 - 2 * removed - 2 * radius + arc,
    )
  }
})

test('T4 MD04 coplanar box booleans leave no internal faces', () => {
  const {shiftX} = scenes.MD04
  const tool = mesh()
  tool.position.x = shiftX
  const triangles = snapshot(mesh(), tool)!
  for (const [operation, width] of [
    ['union', 1 + shiftX],
    ['intersection', 1 - shiftX],
    ['difference', shiftX],
  ] as const) {
    const shape = appendEffect(box, {kind: 'boolean', operation, triangles})
    checkSolid('MD04.' + operation, replay(shape), width, 2 + 4 * width)
  }
})

test('T4 MD05 each through-hole adds one handle to the closed solid', () => {
  const {size, cutter, centersX, bottom} = scenes.MD05
  const target = mesh(size),
    tool = mesh(cutter)
  let shape: Shape = box
  for (const x of centersX) {
    tool.position.set(x, bottom, 0)
    shape = appendEffect(shape, {
      kind: 'boolean',
      operation: 'difference',
      triangles: snapshot(target, tool)!,
    })
  }
  const n = centersX.length
  const {width: w, height: h, depth: d} = size
  const face = w * h - n * cutter.width * cutter.height
  const perimeter = 2 * (w + h + n * (cutter.width + cutter.height))
  checkSolid(
    'MD05',
    replay(shape, size),
    face * d,
    2 * face + perimeter * d,
    2 - 2 * n,
  )
})

test('T4 MD06 three faces sharing an edge are editable but cannot be exported as a solid', () => {
  const {positions, faces} = scenes.MD06
  const edit = bindTopology(new WebAssembly.Instance(wasm))
  const {mesh: record, diagnostics} = edit({
    mesh: emptyTopology(),
    expectedGeneration: 0,
    commands: [
      ...positions.map((position: number[]) => ({
        op: 'createVertex' as const,
        position,
      })),
      ...faces.map((vertices: number[]) => ({op: 'fill' as const, vertices})),
    ],
  })
  metrics.push({
    name: 'MD06.nonManifold',
    value: diagnostics.nonManifold.length,
    unit: 'edges',
  })
  expect(diagnostics.solid).toBe(false)
  expect(diagnostics.boundary).toHaveLength(6)
  expect(diagnostics.nonManifold).toEqual([
    record.edges.find((e) => e.vertices.includes(1) && e.vertices.includes(2))!
      .id,
  ])
  expect(() =>
    solve(initialSize, topologyShape(record), {format: 'stl'}),
  ).toThrow(InvalidGeometry)
})

test('T4 MD07 negative scale keeps outward winding through snapshot and mirror', () => {
  const {scaleX, offsetX} = scenes.MD07
  const tool = mesh()
  tool.scale.x = scaleX
  tool.position.x = offsetX
  const clipped = appendEffect(box, {
    kind: 'boolean',
    operation: 'intersection',
    triangles: snapshot(mesh(), tool)!,
  })
  const mirror = appendEffect(clipped, {
    kind: 'mirror',
    axis: 'X',
    offset: 0,
    keep: false,
  })
  const bounds = checkSolid(
    'MD07',
    replay(mirror),
    Math.abs(scaleX),
    2 + 4 * Math.abs(scaleX),
  )
  expect(bounds.getCenter(new Vector3()).x).toBeCloseTo(-offsetX, 6)
})

test('T4 MD08 multi-object join and loose separation preserve individual solids', () => {
  const {offsetX, secondSize} = scenes.MD08
  const world = new Matrix4().makeTranslation(5, 0, 2)
  const first = {world, roles: [], packet: solve(initialSize)}
  const second = {
    world: world.clone().multiply(new Matrix4().makeTranslation(offsetX, 0, 0)),
    roles: [],
    packet: solve(secondSize),
  }
  const joined = replay(meshParts([first, second], 'join')!.shapes[0])
  checkSolid('MD08.join', joined, 3, 16, 4)
  const parts = meshParts([{...first, packet: joined}], 'loose')!.shapes
  expect(parts).toHaveLength(2)
  const centers = parts.map((shape) => {
    const packet = replay(shape)
    const width =
      packet.positions[0] > offsetX / 2 ? secondSize.width : initialSize.width
    return checkSolid(
      'MD08.part' + width,
      packet,
      width,
      2 + 4 * width,
    ).getCenter(new Vector3()).x
  })
  expect(centers.sort((a, b) => a - b)).toEqual([0, offsetX])
})

test('T4 MD09 reordering mirror and array changes the side of the copies', () => {
  const {spacing, count} = scenes.MD09
  const array = appendEffect(box, {
    kind: 'linearArray',
    axis: 'X',
    spacing,
    count,
  })
  const stack = appendEffect(array, {
    kind: 'mirror',
    axis: 'X',
    offset: 0,
    keep: false,
  })
  const reversed = modifyStack(stack, 'op2', -1)
  for (const [name, shape, sign] of [
    ['before', stack, -1],
    ['after', reversed, 1],
  ] as const) {
    const bounds = checkSolid(
      'MD09.' + name,
      replay(shape),
      count,
      6 * count,
      2 * count,
    )
    expect(bounds.getCenter(new Vector3()).x).toBe(
      (sign * spacing * (count - 1)) / 2,
    )
  }
  expect(replay(stack)).toEqual(
    bindKernel(new WebAssembly.Instance(wasm), 0)(initialSize, stack),
  )
})

test('T4 MD10 large mesh retains all triangles and independent shells', () => {
  const {columns, rows, spacing} = scenes.MD10
  const row = appendEffect(box, {
    kind: 'linearArray',
    axis: 'X',
    count: columns,
    spacing,
  })
  const grid = appendEffect(row, {
    kind: 'linearArray',
    axis: 'Z',
    count: rows,
    spacing,
  })
  const packet = replay(grid)
  const count = columns * rows
  expect(packet.indices).toHaveLength(count * 36)
  checkSolid('MD10', packet, count, count * 6, count * 2)
})
