import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {bindKernel, InvalidGeometry} from './kernel'
import {
  appendEffect,
  box,
  decode,
  encode,
  initialSize,
  validEffect,
  type MeshEditEffect,
  type Shape,
} from './document'
import {referenceSelection} from './references'
import {applyEdits} from './edits'

const solve = bindKernel(
  new WebAssembly.Instance(
    new WebAssembly.Module(readFileSync(join(__dirname, 'kernel.wasm'))),
  ),
)
const a = [-0.5, 0, 0.5],
  b = [0.5, 0, 0.5],
  c = [0.5, 1, 0.5],
  d = [-0.5, 1, 0.5]
const front = [...a, ...b, ...c, ...d]
const cube = solve(initialSize)
function edit(effect: Omit<MeshEditEffect, 'kind'>, base: Shape = box) {
  const shape = appendEffect(base, {kind: 'meshEdit', ...effect})
  const restored = decode(encode(shape))!
  expect(restored).toEqual(shape)
  const packet = solve(initialSize, restored)
  expect(solve(initialSize, restored)).toEqual(packet)
  return {shape, packet}
}
test('delete face by reference, edit its rim and fill a painted open surface', () => {
  const picked = {...referenceSelection(cube, front), parts: [4]}
  const paint = appendEffect(box, {
    kind: 'facePaint',
    ...picked,
    color: [1, 0, 0],
    material: false,
  })
  for (const base of [box, paint]) {
    const {shape, packet} = edit({op: 'deleteFaces', ...picked}, base)
    expect(packet.indices.length).toBe(30)
    expect(packet.edgeEndpoints.length).toBe(24)
    const moved = appendEffect(shape, {
      kind: 'move',
      anchors: front,
      delta: [0, 0, 0.25],
    })
    expect(solve(initialSize, moved).indices.length).toBe(30)
    for (const op of ['fill', 'gridFill'] as const) {
      const full = edit({op, anchors: [-0.5, 0, 0.75]}, moved).packet
      expect(full.indices.length).toBe(36)
      expect(new Set(full.triangleToFace).size).toBe(6)
    }
    const cutter = Array.from(cube.indices).flatMap((i) =>
      Array.from(cube.positions.subarray(i * 3, i * 3 + 3)),
    )
    expect(() =>
      solve(
        initialSize,
        appendEffect(shape, {
          kind: 'boolean',
          operation: 'union',
          triangles: cutter,
        }),
      ),
    ).toThrow(InvalidGeometry)
  }
})
test('local editing opcodes preserve a replayable mesh and support numeric edits', () => {
  for (const [op, anchors] of [
    ['deleteVertices', a],
    ['deleteEdges', [...a, ...b]],
    ['dissolveVertices', a],
    ['dissolveEdges', [...a, ...b]],
  ] as const)
    edit({op, anchors: [...anchors]})
  edit({
    op: 'dissolveFaces',
    anchors: [...front, ...a, ...b, -0.5, 0, -0.5, 0.5, 0, -0.5],
    parts: [4, 4],
  })
  edit({op: 'vertexSlide', anchors: a, amount: -0.25})
  edit({op: 'edgeSlide', anchors: [...a, ...b], amount: 0.25})
  edit({op: 'knife', anchors: [-0.5, 0.25, 0.5, 0.1, 0.6, 0.5, 0.5, 0.65, 0.5]})
  const {shape, packet} = edit({
    op: 'subdivideEdges',
    anchors: [...a, ...b],
    amount: 1,
  })
  expect(packet.indices.length).toBe(42)
  const changed = applyEdits(
    {shape, size: initialSize},
    [{op: 'setParam', id: 'op1', field: 'amount', value: 2}],
    () => undefined,
  )
  expect(solve(initialSize, changed.shape).indices.length).toBe(48)
  edit({op: 'mergeDistance', anchors: [...a, 0, 0, 0.5], amount: 0.51}, shape)
  const step = shape.effects![0]
  if (step.kind !== 'meshEdit') throw new Error('Missing subdivision')
  expect(validEffect({...step, amount: 9})).toBe(false)
})
test('proportional transforms preserve selected weight and replay a smooth distance falloff', () => {
  const m = appendEffect(box, {
    kind: 'move',
    anchors: a,
    delta: [0, 0.1, 0],
    radius: 2,
  })
  const result = solve(initialSize, decode(encode(m))!)
  expect(Array.from(result.positions)).toContain(Math.fround(0.05))
  expect(Array.from(result.positions)).toContain(Math.fround(0.1))
  for (const transform of [
    {kind: 'rotate', angle: 5, axis: 'Z'},
    {kind: 'scale', axis: 'X', factor: 1.1},
  ] as const) {
    const base = appendEffect(box, {...transform, anchors: front})
    const soft = appendEffect(box, {...transform, anchors: front, radius: 2})
    expect(solve(initialSize, base).positions).not.toEqual(
      solve(initialSize, soft).positions,
    )
    const effect = soft.effects![0]
    if (effect.kind !== 'rotate' && effect.kind !== 'scale')
      throw new Error('Missing transform')
    expect(validEffect({...effect, radius: 0})).toBe(false)
  }
})

test('a bound delete, slide and soft transform follow upstream dimension changes', () => {
  const pick = referenceSelection(cube, front)
  const open = appendEffect(box, {
    kind: 'meshEdit',
    op: 'deleteFaces',
    parts: [4],
    ...pick,
  })
  const point = referenceSelection(solve(initialSize, open), a)
  expect(point.refs?.[0]).toMatch(/op1:mesh:32$/)
  const slide = appendEffect(open, {
    kind: 'meshEdit',
    op: 'vertexSlide',
    amount: 0.1,
    ...point,
  })
  const packet = solve(initialSize, slide)
  const second = referenceSelection(packet, b)
  expect(second.refs?.[0]).toMatch(/op2:vertexSlide$/)
  const soft = appendEffect(slide, {
    kind: 'move',
    radius: 1.5,
    delta: [0, 0.025, 0],
    ...second,
  })
  const resized = solve({...initialSize, width: 1.4}, decode(encode(soft))!)
  expect(
    Object.values(resized.origins ?? {}).some((ref) =>
      ref.endsWith('op3:move'),
    ),
  ).toBe(true)
})
test('midpoint and local subdivision share geometry and midpoint references', () => {
  const selection = referenceSelection(cube, [...a, ...b])
  const before = solve(
    initialSize,
    appendEffect(box, {kind: 'split', ...selection}),
  )
  const after = solve(
    initialSize,
    appendEffect(box, {
      kind: 'meshEdit',
      op: 'subdivideEdges',
      ...selection,
      amount: 1,
    }),
  )
  expect(after).toEqual(before)
  expect(
    Object.values(after.origins ?? {}).some((ref) => ref.endsWith('op1:mid')),
  ).toBe(true)
})
