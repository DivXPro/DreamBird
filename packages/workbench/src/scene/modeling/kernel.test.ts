import {faceSelection} from './selection'
import {isEditorOnly} from '../editorOnly'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {
  Mesh,
  LineSegments,
  BoxGeometry,
  Triangle,
  Vector3,
  Raycaster,
} from 'three'
import {bindKernel, faceRoles} from './kernel'
import {
  appendEffect,
  box,
  modifyStack,
  boxDocument,
  initialSize,
  decode,
  encode,
  validSize,
} from './document'
import {bindMesh, createSolidGroup, faceAt, topologyOf} from './mesh'

const moduleBytes = readFileSync(join(__dirname, 'kernel.wasm'))
function createKernel() {
  return new WebAssembly.Instance(new WebAssembly.Module(moduleBytes))
}

test('WASM rectangle extrusion matches the wall reference and six oriented semantic faces', () => {
  const evaluate = bindKernel(createKernel())
  const mesh = createSolidGroup().children[0] as Mesh
  const packet = evaluate({width: 4, height: 3, depth: 0.25})
  bindMesh(mesh, packet)
  const geometry = mesh.geometry
  const reference = new BoxGeometry(4, 3, 0.25).translate(0, 1.5, 0)
  reference.computeBoundingBox()
  expect(geometry.boundingBox).toEqual(reference.boundingBox)
  const epoch = topologyOf(geometry)!.epoch
  let area = 0,
    volume = 0
  for (let i = 0; i < 12; i++) {
    const [a, b, c] = Array.from(
      packet.indices.slice(i * 3, i * 3 + 3),
      (index) => new Vector3().fromArray(packet.positions, index * 3),
    )
    const triangle = new Triangle(a, b, c)
    expect(triangle.getArea()).toBeGreaterThan(0)
    area += triangle.getArea()
    volume += a.dot(b.clone().cross(c)) / 6
    expect(
      triangle
        .getNormal(new Vector3())
        .dot(
          new Vector3().fromArray(packet.normals, packet.indices[i * 3] * 3),
        ),
    ).toBe(1)
    expect(faceAt(geometry, epoch, i)).toBe(faceRoles[Math.floor(i / 2)])
    const [u, v] = Array.from(
      packet.edgeEndpoints.slice(2 * i, 2 * i + 2),
      (index) => new Vector3().fromArray(packet.positions, index * 3),
    )
    expect(u.sub(v).toArray().filter(Boolean)).toHaveLength(1)
  }
  expect(area).toBeCloseTo(27.5)
  expect(volume).toBeCloseTo(3)
  const material = mesh.material
  for (let i = 1; i <= 100; i++)
    bindMesh(mesh, evaluate({...initialSize, width: i}))
  expect(geometry.boundingBox!.max.x).toBe(50)
  expect(mesh.geometry).toBe(geometry)
  expect(mesh.material).toBe(material)
  expect(faceAt(geometry, epoch, 0)).toBeUndefined()
  expect(packet.positions[0]).toBe(-2)
})

test('ABI rejects invalid values independently and releases its packet after growth', () => {
  const instance = createKernel()
  const evaluate = bindKernel(instance)
  const {memory, evaluate_box, release} = instance.exports as unknown as {
    memory: WebAssembly.Memory
    evaluate_box: (x: number, y: number, z: number) => number
    release: () => void
  }
  for (const width of [-1, 0, 0.00099, NaN, Infinity, 10000.1]) {
    expect(validSize({...initialSize, width})).toBeFalsy()
    expect(evaluate_box(width, 1, 1)).toBe(0)
    expect(() => evaluate({...initialSize, width})).toThrow()
  }
  memory.grow(1)
  release()
  release()
  expect(
    evaluate({width: 10000, height: 0.001, depth: 10000}).positions[0],
  ).toBe(-5000)
})

test('documents fail closed on unknown semantics, fields or modifiers', () => {
  expect(decode(boxDocument)?.kind).toBe('box')
  for (const patch of [
    {schema: 2},
    {semantics: 'solid-v2'},
    {modifiers: [{}]},
    {extra: true},
    {unit: 'cm'},
  ])
    expect(
      decode(JSON.stringify({...JSON.parse(boxDocument), ...patch})),
    ).toBeFalsy()
  expect(decode('{')).toBeFalsy()
})

function measure(mesh: Mesh) {
  const {position} = mesh.geometry.attributes
  const indices = mesh.geometry.index!
  const edges = new Map<string, number>()
  let area = 0,
    volume = 0
  for (let i = 0; i < indices.count; i += 3) {
    const tri = [0, 1, 2].map((j) =>
      new Vector3().fromBufferAttribute(position, indices.getX(i + j)),
    )
    const [a, b, c] = tri
    const face = new Triangle(a, b, c)
    expect(face.getArea()).toBeGreaterThan(0)
    area += face.getArea()
    volume += a.dot(b.clone().cross(c)) / 6
    expect(
      face
        .getNormal(new Vector3())
        .dot(
          new Vector3().fromBufferAttribute(
            mesh.geometry.attributes.normal,
            indices.getX(i),
          ),
        ),
    ).toBeCloseTo(1)
    for (let j = 0; j < 3; j++) {
      const edge = [tri[j].toArray(), tri[(j + 1) % 3].toArray()].join('/')
      edges.set(edge, (edges.get(edge) ?? 0) + 1)
    }
  }
  for (const [edge, n] of edges) {
    expect(n).toBe(1)
    expect(edges.get(edge.split('/').reverse().join('/'))).toBe(1)
  }
  return {area, volume}
}

test('door and window are watertight and pass rays only inside the cut', () => {
  const evaluate = bindKernel(createKernel())
  const mesh = createSolidGroup().children[0] as Mesh
  const size = {width: 4, height: 3, depth: 0.25}
  const hit = (x: number, y: number) =>
    new Raycaster(new Vector3(x, y, 2), new Vector3(0, 0, -1)).intersectObject(
      mesh,
    ).length > 0
  const body = mesh.material
  for (const width of [1, 1.2, 1, 1.2]) {
    bindMesh(
      mesh,
      evaluate(size, {
        kind: 'box',
        openings: [
          {
            id: 'opening01',
            width,
            height: 2.25,
            centerX: 0,
            bottom: 0,
            enabled: true,
          },
        ],
      }),
    )
    const {area, volume} = measure(mesh)
    expect(area).toBeCloseTo(28.625 - 4.5 * width, 5)
    expect(volume).toBeCloseTo(3 - 0.5625 * width, 6)
    expect(hit(0, 1)).toBe(false)
    expect(hit(0, 2.5)).toBe(true)
    expect(hit(0.55, 1)).toBe(width === 1)
  }
  bindMesh(
    mesh,
    evaluate(size, {
      kind: 'box',
      openings: [
        {
          id: 'opening01',
          width: 1,
          height: 1,
          centerX: 1,
          bottom: 1,
          enabled: true,
        },
      ],
    }),
  )
  expect(measure(mesh).volume).toBeCloseTo(2.75, 6)
  expect(hit(1, 1.5)).toBe(false)
  expect(hit(1, 0.5)).toBe(true)
  expect(mesh.material).toBe(body)
  bindMesh(mesh, evaluate(size))
  expect(hit(1, 1.5)).toBe(true)
  expect(measure(mesh).volume).toBeCloseTo(3)
})

test('L profile reverses, edits, rejects crossings and preserves winding', () => {
  const evaluate = bindKernel(createKernel())
  const mesh = createSolidGroup().children[0] as Mesh
  const points = [
    [0, 0],
    [2, 0],
    [2, 1],
    [1, 1],
    [1, 2],
    [0, 2],
  ].map(([x, z], i) => ({x, z, id: 'p' + i}))
  for (const ring of [points, [...points].reverse()]) {
    bindMesh(
      mesh,
      evaluate({...initialSize, height: 3}, {kind: 'profile', points: ring}),
    )
    expect(measure(mesh).volume).toBeCloseTo(9)
  }
  expect(() =>
    evaluate(initialSize, {
      kind: 'profile',
      points: [points[0], points[2], points[1], points[5]],
    }),
  ).toThrow()
})

test('picking a wall patch highlights only the whole front and expires on a rebuild', () => {
  const evaluate = bindKernel(createKernel())
  const mesh = createSolidGroup().children[0] as Mesh
  const size = {width: 4, height: 3, depth: 0.25}
  const wall = evaluate(size, {
    kind: 'box',
    openings: [
      {
        id: 'opening01',
        width: 1,
        height: 2,
        centerX: 0,
        bottom: 0,
        enabled: true,
      },
    ],
  })
  bindMesh(mesh, wall)
  const pick = faceSelection(mesh, jest.fn())
  pick.toggle()
  const [hit] = new Raycaster(
    new Vector3(-1, 1, 2),
    new Vector3(0, 0, -1),
  ).intersectObject(mesh)
  pick.hit(hit, true)
  pick.hit()
  expect(pick.read()).toMatchObject({role: 0, pinned: true})
  const wire = mesh.children.find((child) => child instanceof LineSegments)!
  expect(wire.geometry.attributes.position.count).toBe(
    wall.edgeEndpoints.length,
  )
  expect(isEditorOnly(wire)).toBe(true)
  const overlay = mesh.children.find((child) => child instanceof Mesh)!
  expect(overlay.geometry.attributes.position.count).toBe(
    3 * wall.triangleToFace.filter((role) => role === 0).length,
  )
  expect(isEditorOnly(overlay)).toBe(true)
  bindMesh(mesh, evaluate(size))
  pick.hit(hit, true)
  expect(pick.read()).toBeNull()
  expect(mesh.children).toHaveLength(0)
  expect(isEditorOnly(overlay)).toBe(false)
  expect(isEditorOnly(wire)).toBe(false)
})

test('stacked and adjacent openings are watertight, keep their IDs and reject conflicts', () => {
  const size = {width: 6, height: 3, depth: 0.25}
  const evaluate = bindKernel(createKernel())
  const mesh = createSolidGroup().children[0] as Mesh
  const door = {
    id: 'opening01',
    enabled: true,
    width: 1,
    height: 2,
    centerX: 0,
    bottom: 0,
  }
  const side = {...door, id: 'opening02', height: 1, centerX: 1.5, bottom: 0.75}
  const over = {...side, id: 'opening03', bottom: 2.25, height: 0.5, centerX: 0}
  const single = encode({kind: 'box', openings: [door]})
  expect(encode(decode(single)!)).toEqual(single)
  expect(
    decode(encode({kind: 'box', openings: [door, {...side, id: door.id}]})),
  ).toBeUndefined()
  const hit = (x: number, y: number) =>
    new Raycaster(new Vector3(x, y, 2), new Vector3(0, 0, -1)).intersectObject(
      mesh,
    ).length > 0
  for (const openings of [
    [door, side, over],
    [over, door, side],
  ]) {
    const shape = decode(encode({kind: 'box', openings}))!
    expect(shape).toEqual({kind: 'box', openings})
    bindMesh(mesh, evaluate(size, shape))
    expect(measure(mesh).volume).toBeCloseTo((18 - 3.5) * 0.25, 6)
    expect(hit(0, 1)).toBe(false)
    expect(hit(0, 2.125)).toBe(true)
    expect(hit(0, 2.5)).toBe(false)
    expect(hit(1.5, 1)).toBe(false)
    expect(hit(1.5, 2)).toBe(true)
  }
  const overlapping = {...side, centerX: 0.95}
  expect(() =>
    evaluate(size, {kind: 'box', openings: [door, overlapping]}),
  ).toThrow()
  bindMesh(
    mesh,
    evaluate(size, {
      kind: 'box',
      openings: [door, {...overlapping, enabled: false}, over],
    }),
  )
  expect(measure(mesh).volume).toBeCloseTo((18 - 2.5) * 0.25, 6)
})

test('64 staggered windows keep a closed shell without a wall-wide grid for every sill', () => {
  const evaluate = bindKernel(createKernel())
  const openings = Array.from({length: 64}, (_, i) => ({
    id: 'opening' + String(i + 1).padStart(2, '0'),
    enabled: true,
    width: 1,
    height: 1.4,
    centerX: (i - 31.5) * 1.25,
    bottom: 0.2 + i * 0.01,
  }))
  const size = {width: 81, height: 3, depth: 0.25}
  const mesh = createSolidGroup().children[0] as Mesh
  const packet = evaluate(size, {kind: 'box', openings})
  expect(packet.triangleToFace.length).toBeLessThan(2500)
  bindMesh(mesh, packet)
  expect(measure(mesh).volume).toBeCloseTo((81 * 3 - 64 * 1.4) * 0.25, 5)
  expect(() =>
    evaluate(size, {
      kind: 'box',
      openings: [
        ...openings,
        {...openings[0], id: 'opening65', enabled: false},
      ],
    }),
  ).toThrow()
})

test('partial horizontal overlaps at different elevations preserve each jamb and sill', () => {
  const openings = [
    [2, 1, 0, 0],
    [1, 0.75, 0.5, 1.3],
    [1.25, 0.5, -1, 1.75],
    [1.5, 0.25, 0, 2.5],
  ].map(([width, height, centerX, bottom], i) => ({
    id: 'opening0' + i,
    width,
    height,
    centerX,
    bottom,
    enabled: true,
  }))
  const mesh = createSolidGroup().children[0] as Mesh
  bindMesh(
    mesh,
    bindKernel(createKernel())(
      {width: 4, height: 3, depth: 0.25},
      {kind: 'box', openings},
    ),
  )
  expect(measure(mesh).volume).toBeCloseTo(
    (12 - 2 - 0.75 - 0.625 - 0.375) * 0.25,
    6,
  )
})

test('flat chamfers close all twelve box edges, including door jambs at the floor', () => {
  const solve = bindKernel(createKernel())
  const mesh = createSolidGroup().children[0] as Mesh
  const size = {width: 5, height: 3, depth: 0.6}
  const b = 0.1
  const expected = 5 * 3 * 0.6 - 2 * (5 + 3 + 0.6) * b * b + (16 / 3) * b ** 3
  const box = solve(size, {kind: 'box', bevel: b})
  bindMesh(mesh, box)
  expect(measure(mesh).volume).toBeCloseTo(expected, 5)
  expect(box.triangleToFace).toHaveLength(44)
  expect(box.edgeEndpoints).toHaveLength(96)
  const openings = [
    {
      id: 'opening01',
      width: 1,
      height: 2,
      centerX: -1,
      bottom: 0,
      enabled: true,
    },
    {
      id: 'opening02',
      width: 1,
      height: 1,
      centerX: 1,
      bottom: 0.6,
      enabled: true,
    },
  ]
  const shape = {
    kind: 'box' as const,
    bevel: b,
    openings,
    offset: {x: 0.5, y: -0.5, z: 1},
  }
  expect(decode(encode(shape))).toEqual(shape)
  bindMesh(mesh, solve(size, shape))
  expect(mesh.position.toArray()).toEqual([0.5, -0.5, 1])
  expect(measure(mesh).volume).toBeCloseTo(
    expected - (2 * 0.6 - b * b) - 0.6,
    5,
  )
  expect(() => solve(size, {...shape, bevel: 0.3})).toThrow()
  expect(() =>
    solve(size, {...shape, openings: [{...openings[0], centerX: 1.95}]}),
  ).toThrow()
  bindMesh(mesh, solve(size))
  expect(mesh.position.toArray()).toEqual([0, 0, 0])
})
test('profile bevel preserves source edge roles and rejects collapsed corners', () => {
  const solve = bindKernel(createKernel())
  const mesh = createSolidGroup().children[0] as Mesh
  const points = [
    [0, 0],
    [2, 0],
    [2, 1],
    [0, 1],
  ].map(([x, z], i) => ({x, z, id: 'p' + i}))
  for (const ring of [points, [...points].reverse()]) {
    const result = solve(initialSize, {
      kind: 'profile',
      points: ring,
      bevel: 0.2,
    })
    bindMesh(mesh, result)
    expect(measure(mesh).volume).toBeCloseTo(2 - 2 * 0.2 ** 2, 6)
    for (let i = 0; i < 4; i++) {
      expect(result.triangleToFace).toContain(512 + i)
      expect(result.triangleToFace).toContain(8192 + i)
    }
  }
  expect(() =>
    solve(initialSize, {kind: 'profile', points, bevel: 0.5}),
  ).toThrow()
})

test('intermediate packets replay only an identical prefix, and final packets always have their own buffer', () => {
  const {exports} = createKernel()
  const modify = jest.fn(
    exports.modify as (op: number, count: number) => number,
  )
  const base = jest.fn(
    exports.evaluate_box as (w: number, h: number, d: number) => number,
  )
  const evaluate = bindKernel({
    exports: {...exports, modify, evaluate_box: base},
  } as WebAssembly.Instance)
  const uncached = bindKernel(createKernel(), 0)
  const chain = (spacing: number, offset: number) =>
    appendEffect(
      appendEffect(box, {kind: 'linearArray', axis: 'X', spacing, count: 3}),
      {kind: 'mirror', axis: 'Z', offset, keep: true},
    )
  const start = chain(2, 1)
  const first = evaluate(initialSize, start)
  expect(modify).toHaveBeenCalledTimes(2)
  first.positions.fill(NaN)
  const next = chain(2, 1.1)
  expect(evaluate({...initialSize}, next)).toEqual(uncached(initialSize, next))
  expect(modify).toHaveBeenCalledTimes(3)
  expect(base).toHaveBeenCalledTimes(1)
  expect(() => evaluate(initialSize, chain(2, 0.1))).toThrow(
    expect.objectContaining({effectId: 'op2'}),
  )
  expect(evaluate(initialSize, start)).toEqual(uncached(initialSize, start))
  expect(modify).toHaveBeenCalledTimes(5)
  const changed = chain(3, 1)
  expect(evaluate(initialSize, changed)).toEqual(uncached(initialSize, changed))
  expect(modify).toHaveBeenCalledTimes(7)
  const size = {...initialSize, width: 1.2}
  expect(evaluate(size, changed)).toEqual(uncached(size, changed))
  expect(base).toHaveBeenCalledTimes(2)
  expect(modify).toHaveBeenCalledTimes(9)
  const shorter = modifyStack(changed, 'op2', 'toggle')
  const result = evaluate(size, shorter)
  expect(result).toEqual(uncached(size, shorter))
  expect(modify).toHaveBeenCalledTimes(10)
  result.positions.fill(NaN)
  expect(evaluate(size, changed)).toEqual(uncached(size, changed))
  expect(modify).toHaveBeenCalledTimes(12)
})

test('changing a linked tool snapshot invalidates a cached boolean even with the same source ID', () => {
  const evaluate = bindKernel(createKernel())
  const tiny = bindKernel(createKernel(), 1)
  const reference = bindKernel(createKernel(), 0)
  const tool = evaluate({width: 0.3, height: 0.6, depth: 2})
  const make = (x: number) => {
    const triangles = Array.from(tool.indices).flatMap((i) =>
      Array.from(tool.positions.slice(i * 3, i * 3 + 3), (p, j) =>
        Math.fround(p + [x, 0.2, 0][j]),
      ),
    )
    const cut = appendEffect(box, {
      kind: 'boolean',
      source: 'frame',
      operation: 'difference',
      triangles,
    })
    const second = appendEffect(cut, {
      kind: 'boolean',
      source: 'frame',
      operation: 'union',
      triangles,
    })
    return appendEffect(second, {
      kind: 'linearArray',
      axis: 'X',
      spacing: 2,
      count: 2,
    })
  }
  for (const x of [0, 0.1, 0.1, 0]) {
    const shape = make(x)
    expect(evaluate(initialSize, shape)).toEqual(reference(initialSize, shape))
    expect(tiny(initialSize, shape)).toEqual(reference(initialSize, shape))
  }
})

test.each(['positions', 'normals', 'uv', 'index', 'face', 'edge'])(
  'rejects a corrupt last %s value in a WASM frame',
  (field) => {
    const {exports} = createKernel()
    const frame_packet = () => {
      const ptr = (exports.frame_packet as () => number)()
      const buffer = (exports.memory as WebAssembly.Memory).buffer
      const [v, t, e] = new Uint32Array(buffer, ptr, 3)
      const payload = ptr + 12
      const ends: Record<string, number> = {
        positions: 3 * v,
        normals: 6 * v,
        uv: 8 * v,
        index: 8 * v + 3 * t,
        face: 8 * v + 4 * t,
        edge: 8 * v + 4 * t + 2 * e,
      }
      const offset = payload + 4 * (ends[field] - 1)
      new Uint32Array(buffer, offset, 1)[0] = 0xffffffff
      return ptr
    }
    const evaluate = bindKernel({
      exports: {...exports, frame_packet},
    } as WebAssembly.Instance)
    expect(() => evaluate(initialSize)).toThrow('Invalid modeling buffers')
  },
)
