import {applyEdits} from './edits'
import {validReference} from './referenceKey'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {
  appendEffect,
  box,
  decode,
  encode,
  initialSize,
  modifyStack,
  maxEffects,
  uniformKnots,
  type Shape,
  type Axis,
} from './document'
import {bindKernel, InvalidGeometry} from './kernel'
import {referenceSelection as select} from './references'
import type {Dimensions} from './document'

const solve = bindKernel(
  new WebAssembly.Instance(
    new WebAssembly.Module(readFileSync(join(__dirname, 'kernel.wasm'))),
  ),
)

function referenceSelection(shape: Shape, size: Dimensions, anchors: number[]) {
  return select(solve(size, shape), anchors)
}

function constructionVertices(shape: Shape, size: Dimensions, before?: string) {
  const effects = shape.effects ?? []
  const prefix = before
    ? {
        ...shape,
        effects: effects.slice(
          0,
          effects.findIndex((e) => e.id === before),
        ),
      }
    : shape
  const {origins, positions} = solve(size, prefix)
  return new Map(
    Object.entries(origins ?? {}).map(([i, k]) => [
      k,
      Array.from(positions.subarray(+i * 3, +i * 3 + 3)),
    ]),
  )
}

function checkVertices(shape: Shape) {
  const size = {width: 1.03, height: 1.27, depth: 0.89}
  const {positions} = solve(size, shape)
  const exact = new Set<string>()
  for (let i = 0; i < positions.length; i += 3)
    exact.add(positions.subarray(i, i + 3).join())
  const vertices = constructionVertices(shape, size)
  expect(new Set([...vertices.values()].map((p) => p.join()))).toEqual(exact)
  expect([...vertices.keys()].every((k) => validReference(k, maxEffects))).toBe(
    true,
  )
}

test('pattern references match actual kernel vertices after each f32 conversion', () => {
  for (const axis of ['X', 'Y', 'Z'] as Axis[]) {
    const mirrored = appendEffect(box, {
      kind: 'mirror',
      axis,
      keep: false,
      offset: -1.27,
    })
    const row = appendEffect(mirrored, {
      kind: 'linearArray',
      axis,
      spacing: 2.67,
      count: 3,
    })
    checkVertices(
      appendEffect(row, {
        kind: 'radialArray',
        axis,
        step: -70.5,
        radius: 8.125,
        count: 4,
      }),
    )
  }
})

const row = appendEffect(box, {
  kind: 'linearArray',
  axis: 'X',
  spacing: 3,
  count: 3,
})
const copies = appendEffect(row, {
  kind: 'mirror',
  axis: 'Z',
  keep: true,
  offset: 2,
})
const edge = [5.5, 0, 3.5, 6.5, 0, 3.5]

test('a selected copy follows upstream dimensions, spacing and mirror offset through save and replay', () => {
  const selection = referenceSelection(copies, initialSize, edge)
  expect(selection.refs).toHaveLength(2)
  const split = appendEffect(copies, {kind: 'split', ...selection})
  const mid = referenceSelection(split, initialSize, [6, 0, 3.5])
  expect(mid.refs).toHaveLength(1)
  const moved = appendEffect(split, {
    kind: 'move',
    ...mid,
    delta: [0, 0, -0.125],
  })
  const restored = decode(encode(moved))!
  const edited: Shape = {
    ...restored,
    effects: restored.effects!.map((e) =>
      e.kind === 'linearArray'
        ? {...e, spacing: 4}
        : e.kind === 'mirror'
          ? {...e, offset: 3}
          : e,
    ),
  }
  const size = {width: 2, height: 2, depth: 2}
  const vertices = constructionVertices(edited, size, 'op3')
  expect(selection.refs!.flatMap((key) => vertices.get(key)!)).toEqual([
    7, 0, 5, 9, 0, 5,
  ])
  const {positions} = solve(size, edited)
  expect(positions).toContain(4.875)
  expect(referenceSelection(edited, size, [8, 0, 4.875]).refs).toHaveLength(1)
})

test('missing, disabled, reordered and shortened patterns invalidate dependent edits even when coordinates coincide', () => {
  const selection = referenceSelection(copies, initialSize, edge)
  const split = appendEffect(copies, {kind: 'split', ...selection})
  for (const changed of [
    modifyStack(split, 'op1', 'delete'),
    modifyStack(split, 'op1', 'toggle'),
    modifyStack(split, 'op1', 1),
    modifyStack(split, 'op3', -1),
    {
      ...split,
      effects: split.effects!.map((e) =>
        e.kind === 'linearArray' ? {...e, count: 2, spacing: 6} : e,
      ),
    },
  ]) {
    const available = constructionVertices(changed, initialSize, 'op3')
    expect(available.has(selection.refs![0])).toBe(false)
    expect(() => solve(initialSize, changed)).toThrow(InvalidGeometry)
  }
  const original = referenceSelection(copies, initialSize, [-0.5, 0, 0.5])
  const reflected = appendEffect(row, {
    kind: 'mirror',
    axis: 'Z',
    keep: false,
    offset: 2,
  })
  expect(
    constructionVertices(reflected, initialSize).has(original.refs![0]),
  ).toBe(false)
})

test('a disabled dependent keeps a deleted pattern id reserved after reopening', () => {
  const split = appendEffect(copies, {
    kind: 'split',
    ...referenceSelection(copies, initialSize, edge),
  })
  const removed = modifyStack(
    modifyStack(split, 'op3', 'toggle'),
    'op1',
    'delete',
  )
  const replacement = appendEffect(decode(encode(removed))!, {
    kind: 'linearArray',
    axis: 'X',
    spacing: 3,
    count: 3,
  })
  expect(replacement.effects!.at(-1)!.id).toBe('op4')
  const reordered = modifyStack(modifyStack(replacement, 'op4', -1), 'op4', -1)
  expect(() =>
    solve(initialSize, modifyStack(reordered, 'op3', 'toggle')),
  ).toThrow(InvalidGeometry)
})

test('loft rings retain source corners and reject a changed ring count', () => {
  const first = {x: 0.1, y: 2, z: 0.3, sx: 0.73, sz: 0.93}
  const second = {...first, y: 3, points: [-1, -1, 1, -1, 1, 1, -1, 1]}
  const shape = appendEffect(box, {kind: 'loft', levels: [first, second]})
  checkVertices(shape)
  const key = referenceSelection(
    shape,
    initialSize,
    [-0.265, 2, -0.165].map(Math.fround),
  ).refs![0]
  const changed = appendEffect(box, {
    kind: 'loft',
    levels: [{...first, y: 1}, second],
  })
  expect(
    constructionVertices(changed, {...initialSize, width: 2}).get(key),
  ).toEqual([-0.63, 1, -0.165].map(Math.fround))
  expect(
    constructionVertices(
      appendEffect(box, {kind: 'loft', levels: [second]}),
      initialSize,
    ).has(key),
  ).toBe(false)
})

test('ambiguous, unsupported and imprecise selections keep only their original anchors', () => {
  const collision = appendEffect(box, {
    kind: 'mirror',
    axis: 'X',
    offset: 0,
    keep: true,
  })
  const cut = appendEffect(box, {
    kind: 'loopCut',
    ratio: 0.5,
    anchors: [-0.5, 0, 0.5, 0.5, 0, 0.5],
  })
  expect(() => solve(initialSize, collision)).toThrow(InvalidGeometry)
  expect(
    referenceSelection(cut, initialSize, [0.5, 0, 0.5]).refs,
  ).toBeUndefined()
  expect(constructionVertices(cut, initialSize).size).toBe(0)
  expect(
    referenceSelection(row, initialSize, [3.50000001, 0, 0.5]).refs,
  ).toBeUndefined()
  for (const part of [
    'op1:mirror:2',
    'op1:linearArray:128',
    'op1:radialArray:-1',
    'op1:move/op1:split',
    'op2:loft:3:2',
    'op0:split',
    'op1:mid:0',
  ])
    expect(validReference('box:0/' + part, maxEffects)).toBe(false)
})

test('base and selected bevels follow dimensions and profile sample counts invalidate stale corners', () => {
  checkVertices({...box, bevel: 0.125})
  checkVertices({
    kind: 'profile',
    bevel: 0.1,
    points: [
      {id: 'p1', x: 0, z: 0},
      {id: 'p2', x: 2, z: 0},
      {id: 'p3', x: 2, z: 2},
      {id: 'p4', x: 0, z: 2},
    ],
  })
  const pick = referenceSelection(box, initialSize, [-0.5, 0, 0.5, 0.5, 0, 0.5])
  checkVertices(appendEffect(box, {kind: 'edgeBevel', ...pick, width: 0.125}))
  const pair = referenceSelection(box, initialSize, [
    ...pick.anchors,
    0.5,
    0,
    0.5,
    0.5,
    1,
    0.5,
  ])
  checkVertices(appendEffect(box, {kind: 'bevelEdges', ...pair, width: 0.1}))
  const fillet = (segments: number) =>
    appendEffect(box, {kind: 'fillet', ...pick, radius: 0.125, segments})
  checkVertices(fillet(4))
  const original = fillet(4)
  const selection = referenceSelection(
    original,
    initialSize,
    [-0.5, 0, 0.375, 0.5, 0, 0.375],
  )
  expect(selection.refs).toHaveLength(2)
  const split = decode(
    encode(appendEffect(original, {kind: 'split', ...selection})),
  )!
  const size = {width: 2, height: 1, depth: 2}
  expect(referenceSelection(split, size, [0, 0, 0.875]).refs).toHaveLength(1)
  const changed = {
    ...split,
    effects: [...fillet(3).effects!, split.effects![1]],
  }
  expect(() => solve(initialSize, changed)).toThrow(
    expect.objectContaining({
      effectId: 'op2',
      detail: expect.stringMatching(
        /missing or ambiguous reference at anchor 1/i,
      ),
    }),
  )
  const repaired = applyEdits(
    {shape: changed, size: initialSize},
    [{op: 'reselect', id: 'op2', anchors: selection.anchors}],
    ({size, shape}) => solve(size, shape),
  )
  expect(
    referenceSelection(repaired.shape, size, [0, 0, 0.875]).refs,
  ).toHaveLength(1)
})

test('sweep side patches follow the entire ring and reject missing or subdivided sections', () => {
  const sweep = appendEffect(box, {kind: 'sweep', path: [0, 2, 0]})
  checkVertices(sweep)
  const selection = referenceSelection(
    sweep,
    initialSize,
    [-0.5, 0, 0.5, 0.5, 0, 0.5, 0.5, 2, 0.5, -0.5, 2, 0.5],
  )
  expect(selection.refs).toHaveLength(4)
  const painted = decode(
    encode(
      appendEffect(sweep, {
        kind: 'facePaint',
        ...selection,
        parts: [4],
        color: [1, 0, 0],
        material: false,
      }),
    ),
  )!
  const size = {width: 2, height: 1, depth: 2}
  const packet = solve(size, painted)
  const red = new Set<number>()
  packet.colors!.forEach((c, i) => {
    if (i % 3 === 1 && c === 0) red.add(packet.positions[i + 1])
  })
  expect([...red]).toEqual([1])
  const withSplit = applyEdits(
    {shape: painted, size},
    [
      {
        op: 'append',
        modifier: {
          kind: 'split',
          id: 'op3',
          enabled: true,
          anchors: [-1, 0, 1, 1, 0, 1],
        },
      },
    ],
    ({shape, size}) => solve(size, shape),
  )
  expect(
    referenceSelection(withSplit.shape, size, [0, 0, 1]).refs,
  ).toHaveLength(1)
  const changed = {
    ...painted,
    effects: painted.effects!.map((e) =>
      e.kind === 'sweep' ? {...e, path: [0, 1, 0, 0, 2, 0]} : e,
    ),
  }
  expect(() => solve(size, changed)).toThrow(/missing or ambiguous reference/i)
})

test('CSG corners use the actual operand patches and never reuse a removed intersection', () => {
  const cutter = solve({width: 0.5, height: 0.5, depth: 4}, box)
  const triangles = Array.from(cutter.indices).flatMap((i) => {
    const [x, y, z] = cutter.positions.subarray(3 * i, 3 * i + 3)
    return [x, y + 0.25, z]
  })
  const cut = appendEffect(box, {
    kind: 'boolean',
    operation: 'difference',
    triangles,
  })
  const pick = referenceSelection(cut, initialSize, [0.25, 0.25, 0.5])
  expect(pick.refs).toHaveLength(1)
  const moved = decode(
    encode(appendEffect(cut, {kind: 'move', ...pick, delta: [0, 0.125, 0]})),
  )!
  const size = {width: 2, height: 1, depth: 2}
  expect(referenceSelection(moved, size, [0.25, 0.375, 1]).refs).toHaveLength(1)
  const changed = {
    ...moved,
    effects: moved.effects!.map((e) =>
      e.kind === 'boolean'
        ? {
            ...e,
            triangles: e.triangles.map((v, i) => (i % 3 === 0 ? v + 0.125 : v)),
          }
        : e,
    ),
  }
  expect(() => solve(size, changed)).toThrow(/missing or ambiguous reference/i)
})

test('curved sweeps bind the actual profile samples on every generated ring', () => {
  const path = [0, 2, 0, 2, 2, 0, 2, 4, 0]
  const segments = 16
  checkVertices(appendEffect(box, {kind: 'bezierSweep', path, segments}))
  checkVertices(
    appendEffect(box, {
      kind: 'arcSweep',
      path: [2 - Math.SQRT2, Math.SQRT2, 0, 2, 2, 0],
      segments,
    }),
  )
  checkVertices(
    appendEffect(box, {
      kind: 'nurbsSweep',
      path,
      segments,
      degree: 3,
      weights: [1, 1, 1, 1],
      knots: uniformKnots(4, 3),
    }),
  )
  checkVertices(
    appendEffect(box, {
      kind: 'compositeSweep',
      path: [...path, 2, 6, 0, 0, 6, 0, 0, 8, 0],
      segments: 32,
    }),
  )
})
