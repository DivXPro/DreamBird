import {enableStaticMeshPicking} from '../staticMeshPicking'
import {referenceSelection} from './references'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {
  Matrix4,
  OrthographicCamera,
  type WebGLRenderer,
  Mesh,
  Vector3,
  Raycaster,
  Scene,
  type Points,
  type LineSegments,
} from 'three'
import {bindKernel, InvalidGeometry, patchStart, type Packet} from './kernel'
import {
  appendEffect,
  addOpening,
  uniformKnots,
  box,
  decode,
  encode,
  initialSize,
  modifierStack,
  modifyStack,
  profile,
} from './document'
import {bindMesh} from './mesh'
import {anchorsAt, snapshot, registerBody, resolveLinks} from './topology'
import {snapTargets, snapGeometry} from './snap'
import {faceSelection} from './selection'
import {isEditorOnly, withEditorOnlyHidden} from '../editorOnly'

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
    ...referenceSelection(solve(initialSize), pick),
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
    ...referenceSelection(solve(base.size, base.shape), [1, 1, 0]),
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

test('a flat inset retains its boundary for a later localized extrusion', () => {
  const m = cube(),
    hit = new Vector3(0, 0.5, 0.5)
  const anchors = anchorsAt(m, 0, hit, 'face')!
  const first = appendEffect(box, {
    kind: 'faceDetail',
    inset: 0.1,
    depth: 0,
    ...referenceSelection(solve(initialSize), anchors),
  })
  const flat = solve(initialSize, decode(encode(first))!)
  expect(volume(flat)).toBeCloseTo(1)
  expect(new Set(flat.triangleToFace).size).toBe(7)
  bindMesh(m, flat)
  const centre = new Raycaster(
    new Vector3(0, 0.5, 2),
    new Vector3(0, 0, -1),
  ).intersectObject(m)[0]
  const role = flat.triangleToFace[centre.faceIndex!]
  const inner = anchorsAt(m, role, hit, 'face')!
  expect(inner.length).toBe(12)
  const extruded = appendEffect(first, {
    kind: 'faceDetail',
    inset: 0,
    depth: 0.3,
    anchors: inner,
  })
  expect(volume(solve(initialSize, decode(encode(extruded))!))).toBeCloseTo(
    1 + 0.8 * 0.8 * 0.3,
  )
  const rimHit = new Raycaster(
    new Vector3(0.46, 0.5, 2),
    new Vector3(0, 0, -1),
  ).intersectObject(m)[0]
  const rim = anchorsAt(
    m,
    flat.triangleToFace[rimHit.faceIndex!],
    rimHit.point,
    'face',
  )!
  expect(rim.length).toBe(24)
  const border = appendEffect(first, {
    kind: 'faceDetail',
    inset: 0,
    depth: 0.3,
    anchors: rim,
  })
  expect(volume(solve(initialSize, border))).toBeCloseTo(1 + 0.36 * 0.3)
  const together = appendEffect(box, {
    kind: 'faceDetail',
    inset: 0.1,
    depth: 0.3,
    anchors,
  })
  expect(volume(solve(initialSize, together))).toBeCloseTo(1 + 0.8 * 0.8 * 0.3)
  expect(() =>
    solve(
      initialSize,
      appendEffect(box, {kind: 'faceDetail', inset: 0.6, depth: 0, anchors}),
    ),
  ).toThrow(InvalidGeometry)
})

test('single-edge bevel uses setback along both adjacent faces and refuses oversized cuts', () => {
  const mesh = cube()
  for (const role of [0, 1, 2, 3, 4, 5]) {
    const anchors = anchorsAt(mesh, role, new Vector3(0.3, 0.6, 0.4), 'edge')!
    const shape = appendEffect(box, {kind: 'edgeBevel', anchors, width: 0.15})
    const packet = solve(initialSize, decode(encode(shape))!)
    expect(volume(packet)).toBeCloseTo(1 - (0.15 * 0.15) / 2, 5)
    expect(new Set(packet.triangleToFace).size).toBe(7)
    expect(() =>
      solve(
        initialSize,
        appendEffect(box, {kind: 'edgeBevel', anchors, width: 1}),
      ),
    ).toThrow(InvalidGeometry)
  }
})

test('multi-selection deduplicates shared corners, toggles a face off and clears stale picks', () => {
  const m = cube()
  const select = faceSelection(m, () => {})
  select.toggle('face')
  const pick = (index: number) =>
    select.hit(
      {object: m, faceIndex: index, point: new Vector3(0, 1, 0.5), distance: 1},
      true,
      true,
    )
  pick(0)
  pick(8)
  expect(select.read()?.count).toBe(2)
  expect(select.read()?.anchors?.length).toBe(18)
  pick(1)
  expect(select.read()?.count).toBe(1)
  bindMesh(m, solve(initialSize))
  pick(0)
  expect(select.read()).toBeNull()
  expect(m.children).toHaveLength(0)
})

test('linked tools use current geometry, avoid cycles and never bind a reused name', () => {
  const scene = new Scene(),
    target = cube(),
    tool = cube()
  scene.add(target, tool)
  tool.position.x = 0.5
  const live = appendEffect(box, {
    kind: 'boolean',
    operation: 'difference',
    source: 'tool',
    triangles: snapshot(target, tool)!,
  })
  const doc = encode(live)
  const toolDoc = appendEffect(box, {
    kind: 'boolean',
    operation: 'difference',
    source: 'target',
    triangles: snapshot(tool, target)!,
  })
  const body = {
    key: 'B',
    id: 'tool',
    mesh: tool,
    ready: () => true,
    shape: () => box,
  }
  registerBody(scene, {
    key: 'A',
    id: 'target',
    mesh: target,
    ready: () => true,
    shape: () => live,
  })
  const detach = registerBody(scene, body)
  const current = () => resolveLinks(scene, target, decode(doc)!, true)
  const stamp = current().stamp
  expect(volume(solve(initialSize, current().shape))).toBeCloseTo(0.5)
  tool.position.x = 0.75
  expect(current().stamp).not.toBe(stamp)
  expect(volume(solve(initialSize, current().shape))).toBeCloseTo(0.75)
  bindMesh(tool, solve({...initialSize, width: 1.5}))
  tool.position.x = 0.75
  expect(volume(solve(initialSize, current().shape))).toBeCloseTo(0.5)
  expect(encode(live)).toBe(doc)
  detach()
  const next = registerBody(scene, {...body, id: 'new-tool'})
  expect(current().missing).toBe(true)
  expect(current().shape).toEqual(live)
  next()
  registerBody(scene, {...body, shape: () => toolDoc})
  expect(current).toThrow(InvalidGeometry)
})

const bottom = [-0.5, 0, 0.5, 0.5, 0, 0.5]
const right = [0.5, 0, 0.5, 0.5, 1, 0.5]
test('adjacent bevels intersect once and are independent of edge pick order', () => {
  const bevel = (anchors: number[], width = 0.1) =>
    appendEffect(box, {
      kind: 'bevelEdges',
      width,
      ...referenceSelection(solve(initialSize), anchors),
    })
  const doc = bevel([...bottom, ...right])
  const result = solve(initialSize, decode(encode(doc))!)
  expect(new Set(result.triangleToFace).size).toBe(8)
  expect(volume(result)).toBeCloseTo(1 - 0.01 + 0.001 / 3, 5)
  expect(solve(initialSize, bevel([...right, ...bottom]))).toEqual(result)
  expect(
    volume(solve(initialSize, modifyStack(doc, 'op1', 'toggle'))),
  ).toBeCloseTo(1)
  expect(() => solve(initialSize, bevel([...bottom, ...bottom]))).toThrow(
    InvalidGeometry,
  )
  expect(() => solve(initialSize, bevel([...bottom, ...right], 1))).toThrow(
    InvalidGeometry,
  )
  expect(decode(encode(bevel(bottom)))).toBeUndefined()
})
test('loop cut retains coplanar face groups, supports another cut and follows dimensions', () => {
  const doc = appendEffect(box, {
    kind: 'loopCut',
    ratio: 0.25,
    ...referenceSelection(solve(initialSize), bottom),
  })
  const cut = solve(initialSize, decode(encode(doc))!)
  expect(volume(cut)).toBeCloseTo(1)
  expect(new Set(cut.triangleToFace).size).toBe(10)
  expect(cut.edgeEndpoints.length).toBe(40)
  expect(cut.positions).toContain(-0.25)
  const mesh = new Mesh()
  bindMesh(mesh, cut)
  const selection = faceSelection(mesh, () => {})
  selection.toggle('edge')
  const lines = mesh.children[0]
  expect(isEditorOnly(lines)).toBe(true)
  withEditorOnlyHidden(() => expect(lines.visible).toBe(false))
  expect(lines.visible).toBe(true)
  selection.stop()
  expect(isEditorOnly(lines)).toBe(false)
  expect(mesh.children).toHaveLength(0)
  const next = appendEffect(doc, {
    kind: 'loopCut',
    ratio: 0.5,
    anchors: [-0.25, 0, 0.5, 0.5, 0, 0.5],
  })
  const twice = solve(initialSize, next)
  expect(new Set(twice.triangleToFace).size).toBe(14)
  expect(volume(solve({...initialSize, width: 2}, doc))).toBeCloseTo(2)
  const mid = appendEffect(doc, {
    kind: 'split',
    anchors: [-0.25, 0, 0.5, -0.25, 1, 0.5],
  })
  expect(new Set(solve(initialSize, mid).triangleToFace).size).toBe(10)
  expect(
    decode(
      encode(appendEffect(box, {kind: 'loopCut', anchors: bottom, ratio: 0})),
    ),
  ).toBeUndefined()
  expect(() =>
    solve(
      initialSize,
      appendEffect(box, {
        kind: 'loopCut',
        ratio: 0.5,
        anchors: [-0.5, 0, 0.5, 0.5, 1, 0.5],
      }),
    ),
  ).toThrow(InvalidGeometry)
})
test('collapse a real edge to its midpoint, reject unrelated corners and triangulation diagonals', () => {
  const weld = (anchors: number[]) => appendEffect(box, {kind: 'weld', anchors})
  const result = solve(initialSize, decode(encode(weld(bottom)))!)
  expect(result.triangleToFace.length).toBe(10)
  const vertices = new Set<string>()
  for (let i = 0; i < result.positions.length; i += 3)
    vertices.add(result.positions.subarray(i, i + 3).join())
  expect(vertices.size).toBe(7)
  expect(vertices.has('0,0,0.5')).toBe(true)
  expect(vertices.has('-0.5,0,0.5')).toBe(false)
  expect(vertices.has('0.5,0,0.5')).toBe(false)
  expect(volume(result)).toBeGreaterThan(0)
  for (const x of [-0.5, 0.5])
    expect(() => solve(initialSize, weld([x, 0, 0.5, -x, 1, 0.5]))).toThrow(
      InvalidGeometry,
    )
  expect(() => solve(initialSize, weld([-0.5, 0, 0.5, 0.5, 1, -0.5]))).toThrow(
    InvalidGeometry,
  )
})
test('bridge matching inset caps as a through hole and reject full opposite faces', () => {
  const front = anchorsAt(cube(), 0, new Vector3(), 'face')!
  const back = anchorsAt(cube(), 1, new Vector3(), 'face')!
  const both = appendEffect(
    appendEffect(box, {
      kind: 'faceDetail',
      inset: 0.2,
      depth: 0,
      anchors: front,
    }),
    {kind: 'faceDetail', inset: 0.2, depth: 0, anchors: back},
  )
  const inset = solve(initialSize, both)
  const mesh = new Mesh()
  bindMesh(mesh, inset)
  const caps = [1, -1].map((z) => {
    const ray = new Raycaster(new Vector3(0, 0.5, z * 2), new Vector3(0, 0, -z))
    const hit = ray.intersectObject(mesh)[0]
    return anchorsAt(
      mesh,
      inset.triangleToFace[hit.faceIndex!],
      hit.point,
      'face',
    )!
  })
  expect(caps.map((c) => c.length)).toEqual([12, 12])
  const bridge = appendEffect(both, {
    kind: 'bridge',
    anchors: caps.flat(),
    firstSize: 4,
  })
  const result = solve(initialSize, decode(encode(bridge))!)
  expect(volume(result)).toBeCloseTo(1 - 0.36, 5)
  expect(
    volume(solve(initialSize, modifyStack(bridge, 'op3', 'toggle'))),
  ).toBeCloseTo(1)
  expect(() =>
    solve(
      initialSize,
      appendEffect(box, {
        kind: 'bridge',
        anchors: [...front, ...back],
        firstSize: 4,
      }),
    ),
  ).toThrow(InvalidGeometry)
})

test('extrude two coplanar patches together without an interior wall and keep their seam', () => {
  const cut = appendEffect(box, {kind: 'loopCut', anchors: bottom, ratio: 0.5})
  const parts = [
    [-0.5, 0, 0.5, 0, 0, 0.5, 0, 1, 0.5, -0.5, 1, 0.5],
    [0, 0, 0.5, 0.5, 0, 0.5, 0.5, 1, 0.5, 0, 1, 0.5],
  ]
  const edit = appendEffect(cut, {
    kind: 'faceDetail',
    anchors: parts.flat(),
    parts: [4, 4],
    inset: 0,
    depth: 0.25,
  })
  const raised = solve(initialSize, decode(encode(edit))!)
  expect(volume(raised)).toBeCloseTo(1.25, 5)
  expect(raised.triangleToFace.length).toBe(32)
  const mesh = new Mesh()
  bindMesh(mesh, raised)
  const roles = [-0.25, 0.25].map((x) => {
    const hit = new Raycaster(
      new Vector3(x, 0.5, 2),
      new Vector3(0, 0, -1),
    ).intersectObject(mesh)[0]
    return raised.triangleToFace[hit.faceIndex!]
  })
  expect(new Set(roles).size).toBe(2)
  const top = anchorsAt(cube(), 4, new Vector3(), 'face')!
  const front = anchorsAt(cube(), 0, new Vector3(), 'face')!
  expect(() =>
    solve(
      initialSize,
      appendEffect(box, {
        kind: 'faceDetail',
        anchors: [...front, ...top],
        parts: [4, 4],
        inset: 0,
        depth: 0.1,
      }),
    ),
  ).toThrow(InvalidGeometry)
  expect(
    decode(
      encode(
        appendEffect(cut, {
          kind: 'faceDetail',
          anchors: parts.flat(),
          parts: [3, 4],
          inset: 0,
          depth: 0.25,
        }),
      ),
    ),
  ).toBeUndefined()
})

test('closed bevel around the four corners of a face and a three-way corner', () => {
  const around = [
    ...bottom,
    ...right,
    0.5,
    1,
    0.5,
    -0.5,
    1,
    0.5,
    -0.5,
    1,
    0.5,
    -0.5,
    0,
    0.5,
  ]
  const corner = [...bottom, ...right, 0.5, 0, 0.5, 0.5, 0, -0.5]
  for (const anchors of [around, corner]) {
    const result = solve(
      initialSize,
      appendEffect(box, {kind: 'bevelEdges', width: 0.1, anchors}),
    )
    expect(new Set(result.triangleToFace).size).toBe(6 + anchors.length / 6)
    expect(volume(result)).toBeLessThan(1)
    expect(volume(result)).toBeGreaterThan(0.95)
  }
})

test('reject a broken quad strip and do not reinterpret a hidden diagonal as a loop', () => {
  const split = appendEffect(box, {kind: 'split', anchors: right})
  expect(() =>
    solve(
      initialSize,
      appendEffect(split, {kind: 'loopCut', ratio: 0.5, anchors: bottom}),
    ),
  ).toThrow(InvalidGeometry)
  expect(volume(solve(initialSize, split))).toBeCloseTo(1)
})

test('bridge across an empty gap but reject an intervening solid', () => {
  const target = cube()
  const translated = (x: number) => {
    const tool = cube()
    tool.position.x = x
    return snapshot(target, tool)!
  }
  const shells = appendEffect(box, {
    kind: 'boolean',
    operation: 'union',
    triangles: translated(4),
  })
  const points = (x: number) => [x, 0, -0.5, x, 1, -0.5, x, 0, 0.5, x, 1, 0.5]
  const bridge = {
    kind: 'bridge' as const,
    anchors: [...points(0.5), ...points(3.5)],
    firstSize: 4,
  }
  const result = solve(initialSize, appendEffect(shells, bridge))
  expect(volume(result)).toBeCloseTo(5)
  const blocked = appendEffect(shells, {
    kind: 'boolean',
    operation: 'union',
    triangles: translated(2),
  })
  expect(volume(solve(initialSize, blocked))).toBeCloseTo(3)
  expect(() => solve(initialSize, appendEffect(blocked, bridge))).toThrow(
    InvalidGeometry,
  )
})

test('mirror preserves winding, and copies get independent selectable faces', () => {
  const mirror = {kind: 'mirror', axis: 'X', offset: 1, keep: false} as const
  const reflected = solve(initialSize, appendEffect(box, mirror))
  expect(volume(reflected)).toBeCloseTo(1)
  expect(Math.min(...reflected.positions.filter((_, i) => i % 3 === 0))).toBe(
    1.5,
  )
  const both = appendEffect(box, {...mirror, keep: true})
  const mesh = solve(initialSize, decode(encode(both))!)
  expect(volume(mesh)).toBeCloseTo(2)
  expect(new Set(mesh.triangleToFace).size).toBe(12)
  expect(() =>
    solve(initialSize, appendEffect(box, {...mirror, keep: true, offset: 0.5})),
  ).toThrow(InvalidGeometry)
})

test('array steps replay after reload and report the downstream selection that broke', () => {
  const linear = {
    kind: 'linearArray',
    axis: 'Z',
    spacing: -2,
    count: 3,
  } as const
  const repeated = appendEffect(box, linear)
  const moved = appendEffect(repeated, {
    kind: 'move',
    anchors: [0.5, 1, -4.5],
    delta: [0, 0.1, 0],
  })
  const restored = decode(encode(moved))!
  expect(restored).toEqual(moved)
  expect(volume(solve(initialSize, restored))).toBeGreaterThan(3)
  expect(() =>
    solve(initialSize, modifyStack(restored, 'op1', 'toggle')),
  ).toThrow(expect.objectContaining({effectId: 'op2'}))
  const changed = appendEffect(box, {...linear, spacing: -3})
  expect(() =>
    solve(initialSize, {
      ...changed,
      effects: [...changed.effects!, restored.effects![1]],
    }),
  ).toThrow(expect.objectContaining({effectId: 'op2'}))
  expect(volume(solve(initialSize, repeated))).toBeCloseTo(3)
  const ring = {
    kind: 'radialArray',
    axis: 'Y',
    radius: 2,
    step: -60,
    count: 6,
  } as const
  expect(volume(solve(initialSize, appendEffect(box, ring)))).toBeCloseTo(6)
  expect(() =>
    solve(initialSize, appendEffect(box, {...ring, radius: 0.4})),
  ).toThrow(InvalidGeometry)
  expect(decode(encode(appendEffect(box, {...ring, step: 72})))).toBeUndefined()
  expect(
    decode(encode(appendEffect(box, {...linear, count: 129}))),
  ).toBeUndefined()
})

test('transport a section around a right angle and reject collapsed, reversing or intersecting paths', () => {
  const sweep = (path: number[]) => appendEffect(box, {kind: 'sweep', path})
  expect(volume(solve(initialSize, sweep([0, 0, 3])))).toBeCloseTo(3)
  const bent = sweep([0, 1, 0, 2, 1, 0])
  expect(volume(solve(initialSize, decode(encode(bent))!))).toBeCloseTo(3)
  for (const path of [
    [0, 0, 0],
    [0, 2, 0, 0, 1, 0],
    [0, 2, 0, 2, 2, 0, 2, 0, 0, 0, 0, 0],
  ])
    expect(() => solve(initialSize, sweep(path))).toThrow(InvalidGeometry)
  expect(decode(encode(sweep([0, 1])))).toBeUndefined()
  const array = appendEffect(bent, {
    kind: 'linearArray',
    axis: 'Z',
    spacing: 2,
    count: 2,
  })
  expect(volume(solve(initialSize, array))).toBeCloseTo(6)
  expect(() => solve(initialSize, modifyStack(array, 'op2', -1))).toThrow(
    expect.objectContaining({effectId: 'op1'}),
  )
  expect(() => solve(initialSize, {...bent, bevel: 0.1})).toThrow(
    InvalidGeometry,
  )
  expect(
    volume(solve(initialSize, modifyStack(bent, 'op1', 'toggle'))),
  ).toBeCloseTo(1)
})

test('loft connects corresponding vertices, follows the base and requires increasing levels', () => {
  const top = {x: 0, y: 1, z: 0, sx: 0.5, sz: 0.5}
  const shape = appendEffect(box, {kind: 'loft', levels: [top]})
  expect(volume(solve(initialSize, shape))).toBeCloseTo(1.75 / 3)
  expect(volume(solve({...initialSize, width: 2}, shape))).toBeCloseTo(3.5 / 3)
  const custom = {
    ...top,
    y: 2,
    x: 0.2,
    points: [-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5],
  }
  const stacked = appendEffect(box, {kind: 'loft', levels: [top, custom]})
  expect(volume(solve(initialSize, decode(encode(stacked))!))).toBeCloseTo(
    1.75 / 3 + 0.25,
  )
  expect(
    decode(encode(appendEffect(box, {kind: 'loft', levels: [custom, top]}))),
  ).toBeUndefined()
  expect(() =>
    solve(
      initialSize,
      appendEffect(box, {
        kind: 'loft',
        levels: [{...custom, points: [0, 0, 1, 0, 0, 1]}],
      }),
    ),
  ).toThrow(InvalidGeometry)
  const concave = profile(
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
  expect(
    volume(
      solve(
        concave.size,
        appendEffect(concave.shape, {kind: 'loft', levels: [top]}),
      ),
    ),
  ).toBeCloseTo(1.75)
})

test('a boolean can cut a single mirrored shell without removing the original', () => {
  const shells = appendEffect(box, {
    kind: 'mirror',
    axis: 'X',
    offset: 1,
    keep: true,
  })
  const tool = cube()
  tool.position.set(2, -0.5, 0)
  tool.scale.set(0.5, 2, 0.5)
  const cut = appendEffect(shells, {
    kind: 'boolean',
    operation: 'difference',
    triangles: snapshot(cube(), tool)!,
  })
  const result = solve(initialSize, decode(encode(cut))!)
  expect(volume(result)).toBeCloseTo(1.75)
  expect(
    volume(solve(initialSize, modifyStack(cut, 'op2', 'toggle'))),
  ).toBeCloseTo(2)
})

test('sweep supports a downward first leg and a second turn out of plane', () => {
  const swept = appendEffect(box, {
    kind: 'sweep',
    path: [0, -2, 0, 3, -2, 0, 3, -2, 4],
  })
  expect(volume(solve(initialSize, swept))).toBeCloseTo(9)
  const opening = {
    id: 'opening01',
    enabled: true,
    bottom: 0,
    width: 0.3,
    height: 0.5,
    centerX: 0,
  }
  const wall = appendEffect(
    {...box, kind: 'box', openings: [opening]},
    {kind: 'sweep', path: [0, 2, 0]},
  )
  expect(() => solve(initialSize, wall)).toThrow(
    expect.objectContaining({effectId: 'op1'}),
  )
  expect(
    volume(solve(initialSize, modifyStack(wall, 'opening01', 'toggle'))),
  ).toBeCloseTo(2)
})

test('cubic and circular paths serialize only their controls and remain editable through downstream steps', () => {
  const cubic = {
    kind: 'bezierSweep',
    path: [0, 2, 0, 2, 2, 0, 2, 4, 0],
    segments: 32,
  } as const
  const curve = appendEffect(box, {...cubic, path: [...cubic.path]})
  const restored = decode(encode(curve))!
  expect(restored).toEqual(curve)
  const packet = solve(initialSize, restored)
  expect(packet.indices.length / 3).toBe(4 + 8 * 32)
  expect(volume(packet)).toBeCloseTo(4.622, 1)
  const straight = appendEffect(box, {
    ...cubic,
    path: [0, 1, 0, 0, 2, 0, 0, 3, 0],
  })
  expect(volume(solve(initialSize, straight))).toBeCloseTo(3, 5)
  const arc = appendEffect(box, {
    kind: 'arcSweep',
    path: [2 - Math.SQRT2, Math.SQRT2, 0, 2, 2, 0],
    segments: 16,
  })
  const expected = 32 * Math.sin(Math.PI / 32)
  expect(volume(solve(initialSize, decode(encode(arc))!))).toBeCloseTo(
    expected,
    5,
  )
  const paired = appendEffect(arc, {
    kind: 'linearArray',
    axis: 'Z',
    spacing: 2,
    count: 2,
  })
  expect(volume(solve(initialSize, paired))).toBeCloseTo(2 * expected, 5)
  expect(() => solve(initialSize, modifyStack(paired, 'op1', 1))).toThrow(
    expect.objectContaining({effectId: 'op1'}),
  )
  expect(
    volume(solve(initialSize, modifyStack(paired, 'op1', 'toggle'))),
  ).toBeCloseTo(2)
})

test('revolve welds the closing seam, caps partial turns and resolves on-axis picks', () => {
  const spin = {kind: 'revolve', radius: 1, segments: 32, angle: 360} as const
  const ring = appendEffect(box, spin)
  expect(decode(encode(ring))).toEqual(ring)
  const mesh = solve(initialSize, ring)
  expect(volume(mesh)).toBeCloseTo(32 * Math.sin(Math.PI / 16), 5)
  expect(new Set(mesh.triangleToFace).size).toBe(66)
  const half = appendEffect(box, {...spin, angle: 180, segments: 16})
  expect(volume(solve(initialSize, half))).toBeCloseTo(volume(mesh) / 2, 5)
  const cylinder = appendEffect(box, {...spin, radius: 0.5})
  expect(volume(solve(initialSize, cylinder))).toBeCloseTo(volume(mesh) / 2, 5)
  const cone = profile(
    [
      [0, 0],
      [1, 0],
      [0, 1],
    ].map(([x, z], i) => ({id: 'p' + i, x, z})),
    1,
  )
  const coneMesh = solve(
    cone.size,
    appendEffect(cone.shape, {...spin, radius: 0}),
  )
  expect(volume(coneMesh)).toBeCloseTo(volume(mesh) / 6, 5)
  expect(new Set(coneMesh.triangleToFace).size).toBe(33)
  expect(() =>
    solve(initialSize, appendEffect(box, {...spin, radius: 0.4})),
  ).toThrow(expect.objectContaining({effectId: 'op1'}))
})

test('reject malformed curve and spin inputs without poisoning later evaluations', () => {
  const arc = {
    kind: 'arcSweep' as const,
    segments: 16,
    path: [1, 1, 0, 2, 2, 0],
  }
  const spin = {kind: 'revolve' as const, segments: 32, radius: 1, angle: 360}
  for (const invalid of [
    {...arc, path: [1, 0, 0]},
    {...arc, segments: 65},
    {...arc, kind: 'bezierSweep' as const},
    {...spin, angle: 0},
    {...spin, radius: -1},
    {...spin, angle: 361},
    {...spin, segments: 2},
    {...spin, segments: 4.5},
    {...spin, segments: 129},
  ]) {
    expect(decode(encode(appendEffect(box, invalid)))).toBeUndefined()
  }
  for (const invalid of [
    arc,
    {...arc, kind: 'bezierSweep' as const, path: [0, 0, 0, 0, 1, 0, 2, 2, 0]},
  ]) {
    expect(() => solve(initialSize, appendEffect(box, invalid))).toThrow(
      expect.objectContaining({effectId: 'op1'}),
    )
  }
  expect(() =>
    solve(initialSize, appendEffect({...box, bevel: 0.05}, spin)),
  ).toThrow(InvalidGeometry)
  expect(volume(solve(initialSize))).toBeCloseTo(1)
})

test('a hollow wall keeps its outside dimensions and one open face after resize', () => {
  const face = anchorsAt(cube(), 0, new Vector3(), 'face')!
  const make = (thickness: number) =>
    appendEffect(box, {
      kind: 'shell',
      thickness,
      ...referenceSelection(solve(initialSize), face),
    })
  const shape = decode(encode(make(0.1)))!
  expect(volume(solve(initialSize, shape))).toBeCloseTo(1 - 0.8 * 0.8 * 0.9, 6)
  expect(volume(solve({...initialSize, width: 2}, shape))).toBeCloseTo(
    2 - 1.8 * 0.8 * 0.9,
    6,
  )
  expect(() => solve(initialSize, make(0.51))).toThrow(
    expect.objectContaining({effectId: 'op1'}),
  )
  expect(
    volume(solve(initialSize, modifyStack(shape, 'op1', 'toggle'))),
  ).toBeCloseTo(1)
  expect(solve(initialSize, shape)).toEqual(solve(initialSize, make(0.1)))
})

test('edge profile converges to the circular fillet and a single segment cuts a chamfer', () => {
  const round = (segments: number, anchors = bottom) =>
    appendEffect(box, {
      kind: 'fillet',
      ...referenceSelection(solve(initialSize), anchors),
      segments,
      radius: 0.1,
    })
  const evaluate = (segments: number) =>
    volume(solve(initialSize, decode(encode(round(segments)))!))
  expect(evaluate(1)).toBeCloseTo(0.995, 6)
  expect(evaluate(8)).toBeGreaterThan(evaluate(4))
  expect(evaluate(16)).toBeCloseTo(1 - (1 - Math.PI / 4) * 0.01, 4)
  expect(
    volume(solve(initialSize, round(8, [...bottom, ...right]))),
  ).toBeLessThan(evaluate(8))
  expect(() => solve(initialSize, round(17))).toThrow(
    expect.objectContaining({effectId: 'op1'}),
  )
  const array = appendEffect(round(8), {
    kind: 'linearArray',
    axis: 'Z',
    count: 64,
    spacing: 1.5,
  })
  const first = solve(initialSize, array)
  expect(volume(first)).toBeCloseTo(evaluate(8) * 64, 3)
  expect(() =>
    solve(
      initialSize,
      appendEffect(array, {
        kind: 'linearArray',
        axis: 'X',
        count: 128,
        spacing: 2,
      }),
    ),
  ).toThrow(expect.objectContaining({effectId: 'op3'}))
  expect(solve(initialSize, array).indices).toEqual(first.indices)
})

test('rational and composite sweeps agree with the reference cubic and validate the full stream', () => {
  const path = [0, 2, 0, 2, 2, 0, 2, 4, 0]
  const cubic = volume(
    solve(
      initialSize,
      appendEffect(box, {kind: 'bezierSweep', path, segments: 32}),
    ),
  )
  const nurbs = {
    kind: 'nurbsSweep' as const,
    path,
    segments: 32,
    degree: 3,
    weights: [1, 1, 1, 1],
    knots: uniformKnots(4, 3),
  }
  const composite = {
    kind: 'compositeSweep' as const,
    path: [...path, 2, 6, 0, 0, 6, 0, 0, 8, 0],
    segments: 64,
  }
  for (const [step, expected] of [
    [nurbs, cubic],
    [composite, 2 * cubic],
  ] as const) {
    const shape = appendEffect(box, step)
    const restored = decode(encode(shape))!
    expect(restored).toEqual(shape)
    expect(volume(solve(initialSize, restored))).toBeCloseTo(expected, 5)
  }
  expect(
    volume(
      solve(
        initialSize,
        appendEffect(box, {...nurbs, weights: [1, 1.1, 1, 1]}),
      ),
    ),
  ).not.toBeCloseTo(cubic, 4)
  for (const step of [
    {...nurbs, knots: [0, 0, 0, 0, 0.7, 1, 1, 1]},
    {...nurbs, weights: [0, 1, 1, 1]},
    {...composite, segments: 5},
    {...composite, path},
  ]) {
    const bad = appendEffect(box, step)
    expect(decode(encode(bad))).toBeUndefined()
    expect(() => solve(initialSize, bad)).toThrow(
      expect.objectContaining({effectId: 'op1'}),
    )
  }
})

test('a deleted source id stays reserved while a disabled step references it', () => {
  const shape = appendEffect(box, {
    kind: 'move',
    anchors: [0, 0, 0],
    delta: [0, 0.1, 0],
    refs: ['opening01:0/op2:mirror:0'],
  })
  const disabled = modifyStack(shape, 'op1', 'toggle')
  expect(
    addOpening(initialSize, [], true, undefined, disabled.effects).id,
  ).toBe('opening02')
  expect(
    appendEffect(disabled, {kind: 'mirror', keep: true, axis: 'Z', offset: 2})
      .effects?.[1].id,
  ).toBe('op3')
})

test('face picks agree through indirect BVH, same-sized regeneration and multi-material fallback', () => {
  const mesh = new Mesh()
  const ray = new Raycaster(new Vector3(0.13, 0.27, 4), new Vector3(0, 0, -1))
  const pick = () => ray.intersectObject(mesh, false)[0]
  const shape = appendEffect(box, {
    kind: 'linearArray',
    axis: 'X',
    spacing: 2,
    count: 32,
  })
  const packet = solve(initialSize, shape)
  bindMesh(mesh, packet)
  const index = pick().faceIndex!
  enableStaticMeshPicking(mesh)
  expect(mesh.raycast).not.toBe(Mesh.prototype.raycast)
  const selection = faceSelection(mesh, () => {})
  selection.toggle('face')
  selection.hit(pick(), true)
  expect(selection.read()?.role).toBe(packet.triangleToFace[index])
  expect(mesh.geometry.index!.array).toEqual(packet.indices)
  bindMesh(mesh, solve({...initialSize, depth: 2}, shape))
  const next = pick()
  selection.hit(next, true)
  expect(selection.read()).toBeNull()
  expect(next.point.z).toBeCloseTo(1)
  const material = Array.isArray(mesh.material)
    ? mesh.material[0]
    : mesh.material
  mesh.material = [material, material]
  mesh.geometry.addGroup(0, 3, 0)
  mesh.geometry.addGroup(3, packet.indices.length - 3, 1)
  selection.toggle('face')
  selection.hit(pick(), true)
  expect(selection.read()?.role).toBe(packet.triangleToFace[index])
  selection.stop()
})

test('vertex dots share the authored edges, stay out of exports and release on mode change', () => {
  const mesh = cube()
  const picker = faceSelection(mesh, jest.fn())
  picker.toggle('vertex')
  const lines = mesh.children[0] as LineSegments
  const dots = mesh.children[1] as Points
  expect(dots.isPoints).toBe(true)
  expect(dots.geometry).toBe(lines.geometry)
  expect(isEditorOnly(dots)).toBe(true)
  withEditorOnlyHidden(() => expect(dots.visible).toBe(false))
  expect(dots.visible).toBe(true)
  const dispose = jest.spyOn(dots.geometry, 'dispose')
  picker.toggle('edge')
  expect(dispose).toHaveBeenCalledTimes(1)
  expect(isEditorOnly(dots)).toBe(false)
  expect(mesh.children).toHaveLength(1)
  picker.stop()
  expect(mesh.children).toHaveLength(0)
})

test('GPU selections merge face triangles, support mixed picks and restore render state on failure', () => {
  const mesh = cube()
  const scene = new Scene()
  scene.add(mesh)
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 20)
  camera.position.z = 5
  const select = faceSelection(mesh, () => {})
  const source = mesh.material
  const read = jest.fn(
    (_target, _x, _y, _width, _height, pixels: Uint8Array) => {
      // Two triangles of the same logical face.
      pixels[0] = 1
      pixels[4] = 2
    },
  )
  const target = {}
  const gl = {
    domElement: {getBoundingClientRect: () => ({width: 100, height: 100})},
    getRenderTarget: () => target,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    getClearColor: jest.fn(),
    getClearAlpha: () => 1,
    setRenderTarget: jest.fn(),
    setClearColor: jest.fn(),
    shadowMap: {enabled: true},
    autoClear: true,
    clear: jest.fn(),
    render: jest.fn(),
    readRenderTargetPixels: read,
  }
  const pick = () =>
    select.pick(
      gl as unknown as WebGLRenderer,
      scene,
      camera,
      {left: 2, top: 3, width: 4, height: 5},
      'replace',
    )
  select.toggle('face')
  try {
    expect(pick()).toBe(true)
    expect(select.read()).toMatchObject({count: 1, role: 0})
    expect(select.read()?.normal?.[2]).toBeCloseTo(1)
    expect(select.read()?.anchors).toHaveLength(12)
    const existing = mesh.children.slice()
    read.mockImplementationOnce(() => {
      throw new Error('readback failed')
    })
    expect(pick).toThrow('readback failed')
    expect(gl.setRenderTarget).toHaveBeenLastCalledWith(target, 0, 0)
    expect(gl.autoClear).toBe(true)
    expect(gl.shadowMap.enabled).toBe(true)
    expect(mesh.material).toBe(source)
    expect(mesh.children).toEqual(existing)
    expect(select.read()?.count).toBe(1)
    select.hit(
      {
        object: mesh,
        faceIndex: 1,
        point: new Vector3(0, 0.5, 0.5),
        distance: 1,
      },
      true,
      true,
    )
    expect(select.read()?.count).toBe(0)
    bindMesh(mesh, solve(initialSize))
    expect(pick()).toBe(false)
    expect(select.read()).toBeNull()
    expect(read).toHaveBeenCalledTimes(2)
  } finally {
    select.stop()
  }
})

test('M5 transform and cutting modifiers survive reload, dimension changes and downstream anchor references', () => {
  const front = [-0.5, 0, 0.5, 0.5, 0, 0.5, 0.5, 1, 0.5, -0.5, 1, 0.5]
  const base = referenceSelection(solve(initialSize), front)
  const rotated = appendEffect(box, {
    kind: 'rotate',
    ...base,
    axis: 'Z',
    angle: 15,
  })
  const turn = solve(initialSize, rotated)
  const movedCorner = Array.from(turn.positions.slice(0, 3))
  const binding = referenceSelection(turn, movedCorner)
  expect(binding.refs).toHaveLength(1)
  const stack = appendEffect(rotated, {
    kind: 'move',
    ...binding,
    delta: [0, 0.05, 0],
  })
  expect(solve(initialSize, decode(encode(stack))!)).toEqual(
    solve(initialSize, stack),
  )
  expect(volume(solve({...initialSize, width: 2}, stack))).toBeGreaterThan(1)
  const scaled = appendEffect(box, {
    kind: 'scale',
    ...base,
    axis: 'X',
    factor: 0.8,
  })
  expect(volume(solve(initialSize, scaled))).toBeCloseTo(0.9)
  const cut = appendEffect(scaled, {kind: 'planeCut', axis: 'Y', offset: 0.4})
  const result = solve(initialSize, decode(encode(cut))!)
  expect(volume(result)).toBeCloseTo(0.9)
  expect(new Set(result.triangleToFace).size).toBe(10)
  for (const effect of [
    {kind: 'planeCut', axis: 'Y', offset: 2},
    {kind: 'scale', ...base, axis: 'XYZ', factor: 0},
    {kind: 'rotate', ...base, axis: 'Z', angle: 0},
  ] as const)
    expect(() => solve(initialSize, appendEffect(box, effect))).toThrow(
      InvalidGeometry,
    )
})

test('preview wires stay out of rendering and picking and release on replacement', () => {
  const mesh = cube()
  const faces = faceSelection(mesh, jest.fn())
  faces.toggle('vertex')
  const previous = mesh.children.slice()
  faces.showPreviewEdges()
  expect(faces.read()).toBeNull()
  expect(previous.every((item) => !isEditorOnly(item))).toBe(true)
  expect(mesh.children).toHaveLength(1)
  const wire = mesh.children[0]
  expect(isEditorOnly(wire)).toBe(true)
  withEditorOnlyHidden(() => expect(wire.visible).toBe(false))
  expect(wire.visible).toBe(true)
  faces.showPreviewEdges()
  expect(mesh.children).toHaveLength(1)
  expect(isEditorOnly(wire)).toBe(false)
  faces.stop()
  expect(mesh.children).toHaveLength(0)
})
