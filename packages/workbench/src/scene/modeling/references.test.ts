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
