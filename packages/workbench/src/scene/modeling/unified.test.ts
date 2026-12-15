import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {Mesh, Scene, Vector3} from 'three'
import {bindKernel, InvalidGeometry, type Packet} from './kernel'
import {
  box,
  initialSize,
  decode,
  encode,
  appendEffect,
  type Shape,
} from './document'
import {operationFromFields, recipes, recipeCode} from './recipes'
import {bindMesh} from './mesh'
import {applyEdits} from './edits'
import {anchorsAt, relativeBounds, registerBody, resolveLinks} from './topology'
import {semanticSelection} from './semantics'

const wasm = new WebAssembly.Module(
  readFileSync(join(__dirname, 'kernel.wasm')),
)
const solve = bindKernel(new WebAssembly.Instance(wasm))
const report = (p: Packet) => JSON.parse(Buffer.from(p.artifact!).toString())
const load = (s: Shape) => decode(encode(s))!
const cylinder = appendEffect(box, {
  kind: 'operation',
  op: 'cyl',
  params: {radius: 0.5, height: 1},
})
const tinted = appendEffect(box, {
  kind: 'recipe',
  code: 'result = base | unwrap() | vcolor(color=(1,0,0))',
})

test.each(recipes)(
  'structured $name uses the same evaluator and geometry as its Pipe expression',
  (r) => {
    const shape = appendEffect(
      box,
      operationFromFields(recipes.indexOf(r), r.fields),
    )
    const other = appendEffect(box, {
      kind: 'recipe',
      code: recipeCode(r, r.fields),
    })
    const saved = load(shape)
    expect(saved.effects?.[0]).not.toHaveProperty('code')
    const a = solve(initialSize, saved),
      b = solve(initialSize, other)
    expect(a.positions).toEqual(b.positions)
    expect(a.tags).toEqual(b.tags)
    expect(a.colors).toEqual(b.colors)
  },
)

test('mixed Pipe, topology and structured prefix is restored with all attributes and no render readback', () => {
  const {exports} = new WebAssembly.Instance(wasm)
  const modify = jest.fn(exports.modify as (op: number) => number)
  const frame = jest.fn(exports.frame_packet as () => number)
  const evaluate = bindKernel({
    exports: {...exports, modify, frame_packet: frame},
  } as WebAssembly.Instance)
  const copies = appendEffect(tinted, {
    kind: 'linearArray',
    axis: 'X',
    count: 2,
    spacing: 3,
  })
  const shape = appendEffect(copies, {
    kind: 'operation',
    op: 'smooth',
    params: {angle: 35, weighted: true},
  })
  const first = evaluate(initialSize, shape, {format: 'json'})
  expect(modify).toHaveBeenCalledTimes(3)
  expect(frame).toHaveBeenCalledTimes(1)
  expect(report(first).metrics.volume).toBeCloseTo(2)
  expect(first.colors!.every((c, i) => c === (i % 3 === 0 ? 1 : 0))).toBe(true)
  const original = solve(initialSize, tinted)
  expect([...first.uv].sort()).toEqual([...original.uv, ...original.uv].sort())
  structuredClone(first, {transfer: [first.positions.buffer]})
  const next = evaluate(initialSize, load(shape))
  expect(modify).toHaveBeenCalledTimes(4)
  expect(next).toEqual(
    bindKernel(new WebAssembly.Instance(wasm), 0)(initialSize, shape),
  )
  const failed = appendEffect(copies, {
    kind: 'recipe',
    code: 'result = invalid()',
  })
  expect(() => evaluate(initialSize, failed)).toThrow(InvalidGeometry)
  expect(evaluate(initialSize, shape)).toEqual(next)
  expect(evaluate(initialSize, box).colors).toBeUndefined()
})
test('moving a painted cap preserves UVs and colors on the deformed side walls', () => {
  const mesh = new Mesh()
  const before = solve(initialSize, tinted)
  bindMesh(mesh, before)
  const top =
    before.triangleToFace[
      before.triangleToFace.findIndex((_, i) =>
        [0, 1, 2].every(
          (j) => before.positions[before.indices[3 * i + j] * 3 + 1] === 1,
        ),
      )
    ]
  const anchors = anchorsAt(mesh, top, new Vector3(0, 1, 0), 'face')!
  const rim = appendEffect(tinted, {
    kind: 'faceDetail',
    anchors,
    depth: 0,
    inset: 0.1,
  })
  for (const shape of [
    rim,
    appendEffect(rim, {
      kind: 'operation',
      op: 'smooth',
      params: {angle: 35, weighted: true},
    }),
  ]) {
    const inset = solve(initialSize, shape)
    expect(new Set(inset.triangleToFace).size).toBe(7)
    expect(inset.edgeEndpoints.length / 2).toBe(16)
    expect(inset.colors!.every((c, i) => c === (i % 3 === 0 ? 1 : 0))).toBe(
      true,
    )
  }
  const moved = solve(
    initialSize,
    appendEffect(tinted, {kind: 'move', anchors, delta: [0, 0.25, 0]}),
    {format: 'json'},
  )
  expect(report(moved).metrics.size[2]).toBeCloseTo(1.25)
  expect(moved.colors).toEqual(before.colors)
  expect([...moved.uv].sort()).toEqual([...before.uv].sort())
})
test('single selected cylinder cap follows a radius edit, ambiguous tags fail closed', () => {
  const mesh = new Mesh()
  const before = solve(initialSize, cylinder)
  bindMesh(mesh, before)
  const top = Number(
    Object.keys(before.tags!).find((id) =>
      before.tags![Number(id)].includes('top'),
    ),
  )
  const anchors = anchorsAt(mesh, top, new Vector3(0, 0.5, 0), 'face')!
  const pick = semanticSelection(mesh, anchors, top)
  expect(pick.selector).toBe('top')
  const shape = appendEffect(cylinder, {
    kind: 'faceDetail',
    ...pick,
    inset: 0,
    depth: 0.25,
  })
  const resized = applyEdits({shape: load(shape), size: initialSize}, [
    {op: 'setParam', id: 'op1', field: 'radius', value: 0.7},
  ])
  const result = solve(initialSize, resized.shape, {format: 'json'})
  expect(report(result).metrics.size[2]).toBeCloseTo(1.25)
  const byTag = applyEdits({size: initialSize, shape: cylinder}, [
    {
      op: 'append',
      modifier: {
        id: 'op2',
        enabled: true,
        kind: 'faceDetail',
        anchors: [],
        selector: 'top',
        inset: 0,
        depth: 0.25,
      },
    },
  ])
  expect(solve(initialSize, load(byTag.shape))).toEqual(
    solve(initialSize, shape),
  )
  const rebound = applyEdits(byTag, [
    {op: 'reselect', id: 'op2', selector: 'bottom', anchors: []},
  ])
  const lowest = (packet: Packet) =>
    Math.min(...packet.positions.filter((_, i) => i % 3 === 1))
  expect(lowest(solve(initialSize, load(rebound.shape)))).toBeCloseTo(
    lowest(before) - 0.25,
  )
  const repeated = appendEffect(cylinder, {
    kind: 'linearArray',
    count: 2,
    axis: 'X',
    spacing: 3,
  })
  expect(() =>
    solve(
      initialSize,
      appendEffect(repeated, {
        kind: 'faceDetail',
        ...pick,
        inset: 0,
        depth: 0.25,
      }),
    ),
  ).toThrow(expect.objectContaining({effectId: 'op3'}))
})
test('spatial constraints follow transformed sources, detect mixed cycles and retain the saved fallback', () => {
  const scene = new Scene(),
    a = new Mesh(),
    b = new Mesh()
  scene.add(a, b)
  bindMesh(a, solve(initialSize))
  bindMesh(b, solve(initialSize))
  b.position.y = 2
  const shape = appendEffect(box, {
    kind: 'constraint',
    source: 'B',
    axis: 'Y',
    mode: 'above',
    gap: 0.1,
    bounds: relativeBounds(a, b),
  })
  let source: Shape = box
  registerBody(scene, {
    id: 'A',
    key: 'a',
    mesh: a,
    ready: () => true,
    shape: () => shape,
  })
  const remove = registerBody(scene, {
    id: 'B',
    key: 'b',
    mesh: b,
    ready: () => true,
    shape: () => source,
  })
  const current = () => resolveLinks(scene, a, shape, true)
  const low = () =>
    Math.min(
      ...solve(initialSize, current().shape).positions.filter(
        (_, i) => i % 3 === 1,
      ),
    )
  expect(low()).toBeCloseTo(3.1)
  const stamp = current().stamp
  b.position.y = 4
  expect(current().stamp).not.toBe(stamp)
  expect(low()).toBeCloseTo(5.1)
  source = appendEffect(box, {
    kind: 'boolean',
    operation: 'union',
    source: 'A',
    triangles: [],
  })
  expect(current).toThrow(InvalidGeometry)
  remove()
  expect(current().missing).toBe(true)
  expect(low()).toBeCloseTo(3.1)
})

test('a native through-cut and Pipe cut expose the same solid, including after pattern replay', () => {
  const tool = solve({width: 0.5, height: 2, depth: 0.5})
  const triangles = Array.from(tool.indices).flatMap((i) => [
    tool.positions[3 * i],
    tool.positions[3 * i + 1] - 0.5,
    tool.positions[3 * i + 2],
  ])
  const cut = appendEffect(tinted, {
    kind: 'boolean',
    operation: 'difference',
    triangles,
  })
  const native = solve(initialSize, load(cut), {format: 'json'})
  expect(new Set(native.triangleToFace).size).toBe(10)
  expect(report(native).metrics.volume).toBeCloseTo(0.75)
  const copies = appendEffect(cut, {
    kind: 'linearArray',
    axis: 'X',
    count: 2,
    spacing: 3,
  })
  const result = solve(initialSize, load(copies), {format: 'json'})
  const script = solve(
    initialSize,
    appendEffect(tinted, {
      kind: 'recipe',
      code: 'result = base | cut(box(0.5,0.5,2,z0=-0.5)) | array(2,(3,0,0),union=false)',
    }),
    {format: 'json'},
  )
  expect(new Set(result.triangleToFace).size).toBe(20)
  const metrics = report(result).metrics
  expect(metrics.volume).toBeCloseTo(1.5, 5)
  expect(metrics).toMatchObject({
    watertight: true,
    size: report(script).metrics.size,
  })
  expect(metrics.volume).toBeCloseTo(report(script).metrics.volume, 5)
  expect(result).toEqual(
    bindKernel(new WebAssembly.Instance(wasm), 0)(initialSize, copies, {
      format: 'json',
    }),
  )
})

test('native reflection and array keep Pipe polygon order, shading and UVs', () => {
  const mirrored = appendEffect(tinted, {
    kind: 'mirror',
    axis: 'Z',
    offset: 0,
    keep: false,
  })
  const row = appendEffect(mirrored, {
    kind: 'linearArray',
    axis: 'Y',
    count: 3,
    spacing: 1.5,
  })
  const actual = solve(initialSize, load(row))
  const script = appendEffect(tinted, {
    kind: 'recipe',
    code: 'result = base | mirror(y,union=false) | array(3,(0,0,1.5),union=false)',
  })
  const expected = solve(initialSize, script)
  expect(actual.positions).toEqual(expected.positions)
  expect(actual.indices).toEqual(expected.indices)
  expect(actual.colors).toEqual(expected.colors)
  expect(actual.uv).toEqual(expected.uv)
  expect(actual.tags).toEqual(expected.tags)
})

test.each<[number, number, string]>([
  [0, 0.25, 'extrude("top",0.25)'],
  [0.1, 0, 'inset("top",0.1)'],
  [0.1, 0.25, 'inset("top",0.1) | extrude("tag:inner",0.25)'],
])(
  'native cap geometry matches Pipe with inset %s and extrusion %s',
  (inset, depth, code) => {
    const native = solve(
      initialSize,
      appendEffect(box, {
        kind: 'faceDetail',
        inset,
        depth,
        anchors: [],
        selector: 'top',
      }),
    )
    const pipe = solve(
      initialSize,
      appendEffect(box, {kind: 'recipe', code: 'result = base | ' + code}),
    )
    expect(native.positions).toEqual(pipe.positions)
    expect(native.indices).toEqual(pipe.indices)
    expect(native.normals).toEqual(pipe.normals)
    expect(native.uv).toEqual(pipe.uv)
    // In Workbench all coplanar quads of an inset rim form a single pickable patch.
    expect(new Set(native.triangleToFace).size).toEqual(
      6 + (inset ? 1 : 0) + (depth ? 4 : 0),
    )
  },
)

test.each([
  {kind: 'planeCut' as const, axis: 'X' as const, offset: 0},
  {kind: 'loopCut' as const, anchors: [-0.5, 0, 0.5, 0.5, 0, 0.5], ratio: 0.5},
])(
  'connected inset and extrusion after $kind keep both caps without a seam wall',
  (cut) => {
    const base = appendEffect(box, cut)
    const original = solve(initialSize, base)
    const object = new Mesh()
    bindMesh(object, original)
    const faces = new Set(
      original.triangleToFace.filter((_, i) =>
        original.indices
          .subarray(3 * i, 3 * i + 3)
          .every((v) => original.positions[v * 3 + 2] === 0.5),
      ),
    )
    expect(faces.size).toBe(2)
    const parts = [...faces].map(
      (id) => anchorsAt(object, id, new Vector3(), 'face')!,
    )
    const shape = appendEffect(base, {
      kind: 'faceDetail',
      anchors: parts.flat(),
      parts: parts.map((p) => p.length / 3),
      inset: 0.1,
      depth: 0.25,
    })
    const mesh = solve(initialSize, load(shape), {format: 'json'})
    expect(report(mesh).metrics.watertight).toBe(true)
    expect(report(mesh).metrics.volume).toBeCloseTo(1.16)
    const caps = mesh.triangleToFace.filter((_, i) =>
      mesh.indices
        .subarray(3 * i, 3 * i + 3)
        .every((v) => mesh.positions[v * 3 + 2] === 0.75),
    )
    expect(new Set(caps).size).toBe(2)
  },
)

test('WASM resolves face references on cached prefixes without reading back intermediate packets', () => {
  const {exports} = new WebAssembly.Instance(wasm)
  const frame = jest.fn(exports.frame_packet as () => number)
  const run = bindKernel({
    exports: {...exports, frame_packet: frame},
  } as WebAssembly.Instance)
  const shape = appendEffect(box, {
    kind: 'linearArray',
    axis: 'X',
    count: 2,
    spacing: 3,
  })
  const face = appendEffect(shape, {
    kind: 'faceDetail',
    inset: 0.1,
    depth: 0.2,
    anchors: [2.5, 0, 0.5, 3.5, 0, 0.5, 3.5, 1, 0.5, 2.5, 1, 0.5],
    refs: [4, 5, 7, 6].map((i) => 'box:' + i + '/op1:linearArray:1'),
  })
  const resized = {...initialSize, width: 2}
  const result = run(resized, load(face))
  expect(frame).toHaveBeenCalledTimes(1)
  expect(result).toEqual(
    bindKernel(new WebAssembly.Instance(wasm), 0)(resized, face),
  )
  expect(run(resized, face)).toEqual(result)
  expect(frame).toHaveBeenCalledTimes(2)
  const bad = load(face)
  const step = bad.effects![1]
  if (step.kind !== 'faceDetail') throw Error()
  step.refs![0] = 'box:4/op1:linearArray:2'
  expect(() => run(resized, bad)).toThrow(
    expect.objectContaining({effectId: 'op2'}),
  )
  expect(frame).toHaveBeenCalledTimes(2)
  expect(run(resized, face)).toEqual(result)
})
