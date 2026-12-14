import {referenceSelection} from './references'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {Matrix4, Mesh, Vector3} from 'three'
import {bindKernel, InvalidGeometry, patchStart, type Packet} from './kernel'
import {
  appendEffect,
  box,
  decode,
  encode,
  initialSize,
  modifierStack,
  modifyStack,
  profile,
} from './document'
import {bindMesh} from './mesh'
import {anchorsAt, snapshot} from './topology'
import {snapTargets, snapGeometry} from './snap'
import {faceSelection} from './selection'

const solve = bindKernel(
  new WebAssembly.Instance(
    new WebAssembly.Module(readFileSync(join(__dirname, 'kernel.wasm'))),
  ),
)
const cube = () => {
  const mesh = new Mesh()
  bindMesh(mesh, solve(initialSize))
  return mesh
}
function volume(m: Packet) {
  const point = (i: number) =>
    new Vector3().fromArray(m.positions, 3 * m.indices[i])
  let total = 0
  for (let i = 0; i < m.indices.length; i += 3)
    total += point(i).dot(point(i + 1).cross(point(i + 2))) / 6
  return total
}
test('replay all CSG operations on a mirrored, translated snapshot after source removal', () => {
  const a = cube(),
    b = cube()
  b.position.x = 0.5
  b.scale.x = -1
  const triangles = snapshot(a, b)!
  b.position.x = 100
  for (const [operation, expected] of [
    ['union', 1.5],
    ['difference', 0.5],
    ['intersection', 0.5],
  ] as const) {
    const shape = appendEffect(box, {kind: 'boolean', operation, triangles})
    const restored = decode(encode(shape))!
    expect(restored).toEqual(shape)
    const mesh = solve(initialSize, restored)
    expect(volume(mesh)).toBeCloseTo(expected)
    expect(mesh.triangleToFace.every((r) => r >= patchStart)).toBe(true)
    expect(solve(initialSize, restored)).toEqual(mesh)
    expect(
      volume(solve(initialSize, modifyStack(restored, 'op1', 'toggle'))),
    ).toBeCloseTo(1)
    expect(encode(modifyStack(restored, 'op1', 'delete'))).toBe(encode(box))
  }
})
test('cut a rotated concave extrusion, reorder stages and reject incompatible schemas', () => {
  const base = profile(
    [
      [0, 0],
      [2, 0],
      [2, 1],
      [1, 1],
      [1, 2],
      [0, 2],
    ].map(([x, z], i) => ({id: 'p' + i, x, z})),
    1,
  )
  const b = cube()
  b.scale.set(0.5, 2, 0.5)
  b.rotation.y = 0.3
  b.position.set(0.5, -0.5, 0.5)
  const triangles = snapshot(cube(), b)!
  const shape = appendEffect(base.shape, {
    kind: 'boolean',
    operation: 'difference',
    triangles,
  })
  expect(volume(solve(base.size, shape))).toBeCloseTo(2.75)
  const both = appendEffect(shape, {
    kind: 'boolean',
    operation: 'union',
    triangles,
  })
  expect(volume(solve(base.size, both))).toBeCloseTo(3.25)
  expect(volume(solve(base.size, modifyStack(both, 'op2', -1)))).toBeCloseTo(
    2.75,
  )
  const withBevel = modifyStack({...both, bevel: 0.1}, 'bevel', 'toggle')
  expect(modifierStack(decode(encode(withBevel))!)[0]).toMatchObject({
    enabled: false,
  })
  expect(volume(solve(base.size, withBevel))).toBeCloseTo(3.25)
  for (const bad of ['future', 'split', 'move'])
    expect(
      decode(encode(shape).replace('"boolean"', '"' + bad + '"')),
    ).toBeUndefined()
  expect(decode(encode(both).replace('"op2"', '"op1"'))).toBeUndefined()
  expect(
    decode(encode(shape).replace('"triangles":', '"extra":1,"triangles":')),
  ).toBeUndefined()
})
test('reject empty and open results without poisoning the WASM instance', () => {
  const triangles = snapshot(cube(), cube())!
  for (const t of [triangles, triangles.slice(9)]) {
    const shape = appendEffect(box, {
      kind: 'boolean',
      operation: 'difference',
      triangles: t,
    })
    expect(() => solve(initialSize, shape)).toThrow(InvalidGeometry)
  }
  expect(volume(solve(initialSize))).toBeCloseTo(1)
})
test('pick welded features, bisect a crease and move the midpoint, fail on stale anchors', () => {
  const mesh = cube()
  const hit = new Vector3(0.05, 0.98, 0.5)
  const edge = anchorsAt(mesh, 0, hit, 'edge')!
  expect(edge).toHaveLength(6)
  expect(anchorsAt(mesh, 0, hit, 'vertex')).toEqual([0.5, 1, 0.5])
  const face = anchorsAt(mesh, 0, hit, 'face')!
  expect(face).toHaveLength(12)
  expect(
    volume(
      solve(
        initialSize,
        appendEffect(box, {kind: 'move', anchors: face, delta: [0, 0, 0.3]}),
      ),
    ),
  ).toBeCloseTo(1.3)
  const split = appendEffect(box, {kind: 'split', anchors: edge})
  const result = solve(initialSize, split)
  expect(result.edgeEndpoints.length).toBe(26)
  const moved = appendEffect(split, {
    kind: 'move',
    anchors: [0, 1, 0.5],
    delta: [0, 0.1, 0],
  })
  expect(volume(solve(initialSize, decode(encode(moved))!))).toBeGreaterThan(1)
  expect(() => solve(initialSize, modifyStack(moved, 'op1', 'delete'))).toThrow(
    InvalidGeometry,
  )
  const picker = faceSelection(mesh, () => {})
  picker.toggle('edge')
  picker.hit({object: mesh, faceIndex: 0, point: hit, distance: 1}, true)
  expect(picker.read()?.anchors).toEqual(edge)
  picker.stop()
  expect(mesh.children).toHaveLength(0)
})
test('workplane snap resolves transformed vertices, midpoints, segments and crossings', () => {
  const mesh = cube()
  mesh.scale.set(2, 3, 2)
  mesh.position.x = 1
  const targets = snapTargets(new Matrix4(), new Set([mesh]))
  const project = ({x, z}: {x: number; z: number}) => ({x: x * 100, y: z * 100})
  const check = (x: number, z: number) => snapGeometry(targets, {x, z}, project)
  expect(check(0.05, 0.98)).toEqual({x: 0, z: 1})
  expect(check(1.03, 1.01)).toEqual({x: 1, z: 1})
  expect(check(1.4, 1.02)).toEqual({x: 1.4, z: 1})
  expect(check(1.1, 0.8)).toBeUndefined()
  expect(
    snapTargets(new Matrix4().makeTranslation(0, 2, 0), new Set([mesh])),
  ).toHaveLength(4)
})

test('construction corner references survive a dimension change and point reordering', () => {
  const mesh = cube()
  const pick = anchorsAt(mesh, 0, new Vector3(0, 0.95, 0.5), 'edge')!
  const shape = appendEffect(box, {
    kind: 'split',
    ...referenceSelection(box, initialSize, pick),
  })
  const restored = decode(encode(shape))!
  expect(
    solve({width: 2, height: 2, depth: 2}, restored).edgeEndpoints.length,
  ).toBe(26)
  const base = profile(
    [
      {id: 'p1', x: 0, z: 0},
      {id: 'p2', x: 1, z: 0},
      {id: 'p3', x: 0, z: 1},
    ],
    1,
  )
  const edit = appendEffect(base.shape, {
    kind: 'move',
    ...referenceSelection(base.shape, base.size, [1, 1, 0]),
    delta: [0, 0.1, 0],
  })
  if (edit.kind === 'profile') {
    const points = [...edit.points]
      .reverse()
      .map((p) => (p.id === 'p2' ? {...p, x: 2} : p))
    expect(
      volume(solve({...base.size, width: 2}, {...edit, points})),
    ).toBeGreaterThan(1)
    expect(() =>
      solve(base.size, {
        ...edit,
        points: points.map((p) => (p.id === 'p2' ? {...p, id: 'p4'} : p)),
      }),
    ).toThrow(InvalidGeometry)
  }
})

test('prefer the nearby crossing over either line', () => {
  const hit = snapGeometry(
    [
      [
        {x: 0, z: 1},
        {x: 3, z: 1},
      ],
      [
        {x: 1, z: 0},
        {x: 1, z: 3},
      ],
    ],
    {x: 1.03, z: 0.98},
    ({x, z}) => ({x: x * 100, y: z * 100}),
  )
  expect(hit).toEqual({x: 1, z: 1})
})

test('CSG preserves the expected wall volume with both opening and chamfer stages', () => {
  const size = {width: 4, height: 3, depth: 0.25}
  const tool = cube()
  tool.position.set(1.25, 1, 0)
  const triangles = snapshot(cube(), tool)!
  for (const bevel of [undefined, 0.05]) {
    for (const bottom of [0, 0.8]) {
      const shape = {
        kind: 'box' as const,
        bevel,
        openings: [
          {
            id: 'opening01',
            enabled: true,
            width: 1,
            bottom,
            height: bottom ? 1 : 2.25,
            centerX: 0,
          },
        ],
      }
      const baseline = volume(solve(size, shape))
      for (const [operation, expected] of [
        ['intersection', 0.25],
        ['difference', baseline - 0.25],
        ['union', baseline + 0.75],
      ] as const) {
        const next = appendEffect(shape, {
          kind: 'boolean',
          operation,
          triangles,
        })
        expect(volume(solve(size, decode(encode(next))!))).toBeCloseTo(
          expected,
          5,
        )
      }
    }
  }
})
