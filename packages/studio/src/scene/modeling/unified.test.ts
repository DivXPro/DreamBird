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
  const pick = semanticSelection(mesh, cylinder, initialSize, anchors)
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
