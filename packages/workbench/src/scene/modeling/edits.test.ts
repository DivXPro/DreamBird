import {
  applyEdits as edit,
  createSolid,
  copyInput,
  editSteps,
  inputHash,
  inspectBase,
  maxBatch,
  ModelingEditError,
  type ModelingBase,
  type ModelingOp,
} from './edits'
import {decode, encode, modifierStack, type Solid} from './document'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {bindKernel} from './kernel'
import {bindingReferences} from './expressions'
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

const bindDoor = (field: string, expression: string | null): ModelingOp => ({
  op: 'bindParam',
  id: 'opening01',
  field,
  expression,
})

test('wall parameters persist and replay through the kernel at the current frame size', () => {
  const solid = applyEdits(wall, [
    door,
    {op: 'append', modifier: {id: 'bevel', kind: 'chamfer', width: 0.02}},
    {
      op: 'bindParam',
      id: 'bevel',
      field: 'width',
      expression: 'opening01.width / 50',
    },
    bindDoor('centerX', '-(box.width / 2) + opening01.width * 2'),
    bindDoor('height', 'opening01.width + box.height / 3'),
    bindDoor('width', 'box.width * .25'),
  ])
  const restored = decode(encode(solid.shape))!
  expect(restored).toEqual(solid.shape)
  expect(restored).toMatchObject({
    bevel: 0.02,
    openings: [{width: 1, height: 2, centerX: 0}],
  })
  const wider = applyEdits(solid, [
    {op: 'setParam', id: 'box', field: 'width', value: 5},
  ])
  expect(wider.shape).toMatchObject({
    bevel: 0.025,
    openings: [{width: 1.25, height: 2.25, centerX: 0}],
  })
  const expected = solve(wider.size, {...wider.shape, bindings: undefined})
  const replay = solve(wider.size, restored)
  expect(replay.positions).toEqual(expected.positions)
  expect(replay.origins).toEqual(expected.origins)
  expect(solve(solid.size, restored).positions).not.toEqual(expected.positions)
  expect(restored).toEqual(solid.shape)
})

test('literal overrides and explicit detach freeze values without losing downstream links', () => {
  const original = applyEdits(wall, [
    door,
    bindDoor('width', 'box.width / 4'),
    bindDoor('height', 'opening01.width + 1'),
  ])
  const detached = applyEdits(original, [bindDoor('width', null)])
  expect(inputHash(detached)).not.toEqual(inputHash(original))
  expect(detached.shape).toMatchObject({openings: [{width: 1, height: 2}]})
  const wider = applyEdits(original, [
    {op: 'setParam', id: 'opening01', field: 'width', value: 1.4},
  ])
  expect(wider.shape).toMatchObject({openings: [{width: 1.4, height: 2.4}]})
  expect(wider.shape.bindings).toEqual(detached.shape.bindings)
  expect(applyEdits(wider, [{op: 'remove', id: 'opening01'}]).shape).toEqual(
    wall.shape,
  )
})

test('invalid bindings identify the operation, target and cycle and reject the whole edit', () => {
  const before = applyEdits(wall, [
    door,
    bindDoor('width', 'opening01.height / 2'),
  ])
  const hash = inputHash(before)
  try {
    applyEdits(before, [
      bindDoor('bottom', '0'),
      bindDoor('height', 'opening01.width * 2'),
    ])
    throw new Error('expected cycle to fail')
  } catch (error) {
    expect(error).toMatchObject({
      details: {
        index: 1,
        nodeId: 'opening01',
        field: 'width',
        reason: expect.stringContaining(
          'opening01.width -> opening01.height -> opening01.width',
        ),
      },
    })
  }
  for (const expression of [
    '',
    '(1 + 1',
    '2 3',
    'opening02.width',
    'opening01.enabled',
    '1 / (box.width - 4)',
    '1 / 0',
    '1e4',
    'NaN',
    '10001',
    '-1',
    'box.constructor',
    'Math.random()',
    'globalThis.alert(1)',
    '1'.repeat(129),
  ])
    expect(() => applyEdits(before, [bindDoor('width', expression)])).toThrow(
      ModelingEditError,
    )
  for (const field of ['__proto__', 'enabled', 'missing'])
    expect(() => applyEdits(before, [bindDoor(field, '1')])).toThrow(
      ModelingEditError,
    )
  expect(inputHash(before)).toBe(hash)
})

test('reject dangling, cyclic and malformed links in stored documents', () => {
  const solid = applyEdits(wall, [
    door,
    {op: 'append', modifier: {id: 'bevel', kind: 'chamfer', width: 0.01}},
    bindDoor('width', 'bevel.width * 100'),
  ])
  expect(() => applyEdits(solid, [{op: 'remove', id: 'bevel'}])).toThrow(
    /unknown parameter bevel.width/,
  )
  const doc = JSON.parse(encode(solid.shape))
  const binding = doc.bindings[0]
  for (const bindings of [
    null,
    [],
    [binding, binding],
    [{...binding, expression: 'box.nonexistent'}],
    [{...binding, extra: true}],
    [{...binding, expression: 'opening01.width'}],
    [
      binding,
      {id: 'bevel', field: 'width', expression: 'opening01.width / 100'},
    ],
  ])
    expect(decode(JSON.stringify({...doc, bindings}))).toBeUndefined()
})

test('preflight reads the same parameter tokens and only bindParam accepts explicit null', () => {
  const original = applyEdits(wall, [
    door,
    bindDoor('width', 'box.width * .25'),
    bindDoor('height', 'opening01.width + box.height / 3'),
  ])
  expect(bindingReferences(original.shape.bindings![1])).toEqual([
    'opening01.width',
    'box.height',
  ])
  const rebound = applyEdits(original, [bindDoor('width', 'box.width * .25')])
  expect(inputHash(rebound)).toEqual(inputHash(original))
  const detach = bindDoor('width', null)
  const replayed = {...original, size: {...original.size, width: 6}}
  const after = applyEdits(replayed, copyInput([detach]))
  expect(after.shape).toMatchObject({openings: [{width: 1.5, height: 2.5}]})
  expect(() => copyInput([{op: 'setParam', expression: null}])).toThrow(
    ModelingEditError,
  )
})

test('preflight sees a temporary link even if a later literal replaces it', () => {
  const reads = new Set<string>()
  const generator = editSteps(
    wall,
    [
      door,
      bindDoor('height', 'box.height * .7'),
      {op: 'setParam', id: 'opening01', field: 'height', value: 2},
    ],
    undefined,
    (shape) => {
      for (const binding of shape.bindings ?? [])
        for (const name of bindingReferences(binding)) reads.add(name)
    },
  )
  const final = generator.next()
  expect(final.done).toBe(true)
  expect(final.value.shape.bindings).toBeUndefined()
  expect([...reads]).toEqual(['box.height'])
})
