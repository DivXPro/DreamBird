import {
  applyEdits as edit,
  createSolid,
  inputHash,
  inspectBase,
  maxBatch,
  ModelingEditError,
  type ModelingBase,
  type ModelingOp,
} from './edits'
import {modifierStack, type Solid} from './document'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {bindKernel} from './kernel'
const solve = bindKernel(
  new WebAssembly.Instance(
    new WebAssembly.Module(readFileSync(join(__dirname, 'kernel.wasm'))),
  ),
)
function applyEdits(solid: Solid, ops: unknown) {
  return edit(solid, ops, (prefix) => solve(prefix.size, prefix.shape))
}

const base: ModelingBase = {
  id: 'box',
  kind: 'box',
  size: [4, 3, 0.25],
  anchor: 'bottomCenter',
}
const sketch: ModelingBase = {
  id: 'profile',
  kind: 'profileExtrusion',
  plane: 'XZ',
  height: 2,
  points: [
    {id: 'p1', x: 0, z: 0},
    {id: 'p2', x: 2, z: 0},
    {id: 'p3', x: 1, z: 1},
  ],
}
const wall = createSolid(base)
const door: ModelingOp = {
  op: 'append',
  modifier: {
    id: 'opening01',
    kind: 'rectOpening',
    enabled: true,
    face: {owner: 'box', role: 'front', cardinality: 'one'},
    centerX: 0,
    bottom: 0,
    width: 1,
    height: 2.25,
  },
}
const row: ModelingOp = {
  op: 'append',
  modifier: {
    id: 'op1',
    kind: 'linearArray',
    enabled: true,
    axis: 'X',
    count: 3,
    spacing: 6,
  },
}
const split: ModelingOp = {
  op: 'append',
  modifier: {
    id: 'op2',
    kind: 'split',
    enabled: true,
    anchors: [4, 0, 0.125, 8, 0, 0.125],
  },
}

test('create and inspect the persisted base contract and derive sketch extents', () => {
  for (const dto of [base, sketch])
    expect(inspectBase(createSolid(dto))).toEqual(dto)
  const solid = createSolid(sketch)
  const updated = applyEdits(solid, [
    {op: 'setParam', id: 'profile', field: 'height', value: 4},
    {
      op: 'setParam',
      id: 'profile',
      field: 'points',
      value: [sketch.points[2], {id: 'p2', x: 3, z: 0}, sketch.points[0]],
    },
  ])
  expect(updated.size).toEqual({width: 3, height: 4, depth: 1})
  expect(inspectBase(solid)).toEqual(sketch)
  expect(() =>
    applyEdits(solid, [
      {op: 'setParam', id: 'profile', field: 'width', value: 5},
    ]),
  ).toThrow(ModelingEditError)
  expect(() => applyEdits(solid, [door])).toThrow(ModelingEditError)
})

test('reject foreign ids, extra fields, sparse or non-finite coordinates, getters and raw documents', () => {
  const read = jest.fn(() => base.size)
  for (const input of [
    null,
    JSON.stringify(base),
    {...base, id: 'wall'},
    {...base, anchor: 'center'},
    {...base, modelingDocument: '{}'},
    {...base, size: [4, NaN, 2]},
    {...base, size: Array(3)},
    {...base, size: [4, 3, 0]},
    {...sketch, points: [...sketch.points, sketch.points[0]]},
    {...sketch, points: sketch.points.map((p) => ({...p, extra: true}))},
    Object.defineProperty({...base}, 'size', {get: read, enumerable: true}),
  ])
    expect(() => createSolid(input)).toThrow(ModelingEditError)
  expect(read).not.toHaveBeenCalled()
})

test('ordered param, phase, toggle, remove and move operations preserve the source document', () => {
  const insert = applyEdits(wall, [
    door,
    {op: 'setParam', id: 'box', field: 'width', value: 6},
    {op: 'setParam', id: 'opening01', field: 'bottom', value: 0.2},
    {op: 'setEnabled', id: 'opening01', enabled: false},
    {op: 'append', modifier: {id: 'bevel', kind: 'chamfer', width: 0.03}},
    {op: 'setEnabled', id: 'bevel', enabled: false},
    row,
    {
      op: 'append',
      modifier: {
        id: 'op2',
        kind: 'mirror',
        axis: 'Y',
        offset: -2,
        keep: true,
        enabled: true,
      },
    },
    {op: 'move', id: 'op2', direction: -1},
    {op: 'setParam', id: 'op1', field: 'spacing', value: 8},
    {op: 'remove', id: 'op2'},
  ])
  expect(insert.size.width).toBe(6)
  expect(modifierStack(insert.shape)).toEqual([
    {...door.modifier, enabled: false, bottom: 0.2},
    {id: 'bevel', kind: 'chamfer', enabled: false, width: 0.03},
    {...row.modifier, spacing: 8},
  ])
  expect(wall).toEqual(createSolid(base))
  expect(() =>
    applyEdits(insert, [{op: 'move', id: 'op1', direction: -1}]),
  ).toThrow(ModelingEditError)
})

test('reselection uses its exact input prefix, rejects spoofed refs and repairs removed dependencies atomically', () => {
  const solid = applyEdits(wall, [row, split])
  expect(solid.shape.effects![1]).toMatchObject({
    refs: ['box:4/op1:linearArray:1', 'box:5/op1:linearArray:1'],
  })
  const remove = {op: 'remove', id: 'op1'}
  expect(() => applyEdits(solid, [remove])).toThrow(ModelingEditError)
  const pick = {op: 'reselect', id: 'op2', anchors: [-2, 3, 0.125, 2, 3, 0.125]}
  const fixed = applyEdits(solid, [remove, pick])
  expect(fixed.shape.effects![0]).toMatchObject({refs: ['box:6', 'box:7']})
  expect(() =>
    applyEdits(solid, [{...pick, refs: ['box:6', 'box:7']}]),
  ).toThrow(ModelingEditError)
  expect(() => applyEdits(solid, [{...pick, parts: [2]}])).toThrow(
    ModelingEditError,
  )
  const dormant = applyEdits(solid, [
    {op: 'setEnabled', id: 'op2', enabled: false},
    remove,
  ])
  expect(() => applyEdits(dormant, [row])).toThrow(ModelingEditError)
  expect(() => applyEdits(solid, [remove, row])).toThrow(ModelingEditError)
})

test('reject untyped writes, hidden geometry, duplicate ids and invalid values without partial application', () => {
  const original = inputHash(wall)
  for (const op of [
    row,
    {
      ...door,
      modifier: {
        ...door.modifier,
        face: {owner: 'wall', role: 'front', cardinality: 'one'},
      },
    },
    {...row, modifier: {...row.modifier, id: 'op3', count: 1}},
    {
      op: 'append',
      modifier: {
        id: 'op3',
        kind: 'boolean',
        enabled: true,
        triangles: Array(36).fill(0),
        operation: 'union',
      },
    },
    {op: 'setParam', id: 'op1', field: 'kind', value: 'mirror'},
    {op: 'setParam', id: 'op1', field: 'id', value: 'op2'},
    {op: 'setParam', id: 'op1', field: 'count', value: 0},
    {op: 'setParam', id: 'op1', field: '__proto__.x', value: 0},
    {op: 'setEnabled', id: 'op1', enabled: 1},
    {op: 'setEnabled', id: 'op1', enabled: true, json: '{}'},
    {op: 'move', id: 'op1', direction: 0},
    {op: 'remove', id: 'unknown'},
    {op: 'reselect', id: 'op1', anchors: [1, 2, 3]},
    {op: 'replace', id: 'op1', document: '{}'},
  ]) {
    expect(() => applyEdits(wall, [row, op])).toThrow(ModelingEditError)
    expect(inputHash(wall)).toBe(original)
  }
  const change = {op: 'setParam', id: 'box', field: 'width', value: 8}
  expect(applyEdits(wall, Array(maxBatch).fill(change)).size.width).toBe(8)
  for (const ops of [[], Array(maxBatch + 1).fill(change), '[]'])
    expect(() => applyEdits(wall, ops)).toThrow(ModelingEditError)
})

test('input hashes normalize object key order and negative zero but include size and stack order', () => {
  const mirror = {
    op: 'append',
    modifier: {
      id: 'op2',
      kind: 'mirror',
      axis: 'Y',
      offset: 0,
      keep: false,
      enabled: true,
    },
  }
  const solid = applyEdits(wall, [row, mirror])
  const equivalent = applyEdits(wall, [
    row,
    {
      op: 'append',
      modifier: {
        offset: -0,
        kind: 'mirror',
        enabled: true,
        id: 'op2',
        axis: 'Y',
        keep: false,
      },
    },
  ])
  expect(inputHash(solid)).toBe(inputHash(equivalent))
  expect(inputHash(solid)).not.toBe(
    inputHash(applyEdits(solid, [{op: 'move', id: 'op1', direction: 1}])),
  )
  expect(inputHash(solid)).not.toBe(
    inputHash({...solid, size: {...solid.size, height: 4}}),
  )
})

test('old patterns accept their first tilt through the same edit commands as new ones', () => {
  const plain = applyEdits(wall, [row])
  const rotate = {op: 'setParam', id: 'op1', field: 'tilt', value: [10, -15]}
  const tilted = applyEdits(plain, [rotate])
  expect(tilted.shape.effects![0]).toMatchObject({
    ...row.modifier,
    tilt: rotate.value,
  })
  expect(plain.shape.effects![0]).not.toHaveProperty('tilt')
  expect(() => applyEdits(plain, [{...rotate, value: [361, 0]}])).toThrow(
    ModelingEditError,
  )
})

test('reselects face paint, preserving color and refreshing face references', () => {
  const front = [-2, 0, 0.125, 2, 0, 0.125, 2, 3, 0.125, -2, 3, 0.125]
  const back = front.map((n, i) => (i % 3 === 2 ? -n : n))
  const paint = {
    op: 'append',
    modifier: {
      id: 'op1',
      enabled: true,
      kind: 'facePaint',
      anchors: front,
      parts: [4],
      color: [0.2, 0.6, 1],
      material: true,
    },
  }
  const first = applyEdits(wall, [paint])
  const pick = {op: 'reselect', id: 'op1', anchors: back}
  expect(() => applyEdits(first, [pick])).toThrow(ModelingEditError)
  const second = applyEdits(first, [
    {...pick, parts: [4]},
    {op: 'setParam', id: 'op1', field: 'material', value: false},
  ])
  const old = first.shape.effects![0]
  expect(second.shape.effects![0]).toMatchObject({
    ...paint.modifier,
    anchors: back,
    material: false,
  })
  expect(second.shape.effects![0]).not.toMatchObject({
    refs: 'refs' in old ? old.refs : undefined,
  })
  expect(solve(second.size, second.shape).colors).toBeDefined()
})
