import {topologyBatch} from './topology'
import {initialSolid} from './modeling'
import {decode, encode} from '../../modeling/document'
import {inspectBase, maxBatch} from '../../modeling/edits'

test('creating an empty editable base is reversible before any vertices exist', () => {
  const solid = initialSolid({kind: 'mesh'})
  expect(inspectBase(solid)).toEqual({kind: 'mesh', id: 'mesh', triangles: 0})
  expect(decode(encode(solid.shape))).toEqual(solid.shape)
  expect(solid.shape.editable).toMatchObject({
    vertices: [],
    edges: [],
    faces: [],
    generation: 0,
  })
  expect(() => initialSolid({kind: 'mesh', vertices: []})).toThrow()
  expect(() => initialSolid({kind: 'mesh'}, 'result = base')).toThrow()
})

test('topology batches use closed DTOs and snapshot all ID arrays', () => {
  const vertices = [1, 2]
  const operations = topologyBatch([
    {op: 'connect', vertices},
    {op: 'merge', vertices, distance: 0.1},
  ])
  vertices[0] = 4
  expect(operations).toEqual([
    {op: 'connect', vertices: [1, 2]},
    {op: 'merge', vertices: [1, 2], distance: 0.1},
  ])
  expect(topologyBatch([{op: 'separate', mode: 'loose'}])).toHaveLength(1)
  expect(
    topologyBatch([{op: 'separate', selection: {faces: [1]}}]),
  ).toHaveLength(1)
})

test('invalid batches fail before dispatch and never read accessors', () => {
  let read = false
  for (const ops of [
    [],
    Array(maxBatch + 1).fill({op: 'createVertex', position: [0, 0, 0]}),
    [{op: 'createVertex', position: [NaN, 0, 0]}],
    [
      {
        op: 'createVertex',
        get position() {
          read = true
          return [0, 0, 0]
        },
      },
    ],
    [{op: 'merge', vertices: [1, 2], distance: -1}],
    [{op: 'delete', selection: {faces: [1], unknown: 2}, mode: 'onlyFaces'}],
    [{op: 'connect', vertices: [0, 2]}],
    [{op: 'fill', vertices: [1, 2, 3], edges: [4, 5, 6]}],
    [{op: 'transform', matrix: [1, 2, 3], selection: {vertices: [4]}}],
    [
      {op: 'duplicate', selection: {vertices: [1]}},
      {op: 'separate', mode: 'loose'},
    ],
    [{op: 'setParam', id: 'box', field: 'width', value: 2}],
    [{op: 'validate'}],
    [{op: 'slide', selection: {vertices: [1], edges: [2]}, factor: 0.5}],
    [{op: 'slide', selection: {vertices: [1]}, factor: 1}],
    [{op: 'slide', selection: {vertices: [1]}, factor: 0}],
    [{op: 'polyline', points: [[0, 0, 0]]}],
    [{op: 'polyline', points: Array(33).fill([0, 0, 0])}],
    [
      {
        op: 'polyline',
        points: [
          [0, 0, 0],
          [1, 0, 0],
        ],
        closed: true,
      },
    ],
    [
      {
        op: 'polyline',
        points: [
          [0, 0, 0],
          [1, 0, 0],
        ],
      },
      {op: 'createVertex', position: [0, 0, 0]},
    ],
    [
      {
        op: 'transform',
        selection: {vertices: [1]},
        matrix: Array(16).fill(0),
        proportional: {radius: 0},
      },
    ],
  ])
    expect(() => topologyBatch(ops)).toThrow()
  expect(read).toBe(false)
})

test('accepts proportional transforms and signed slides', () => {
  expect(
    topologyBatch([
      {
        op: 'transform',
        selection: {vertices: [1]},
        matrix: Array(16).fill(0),
        proportional: {radius: 2, falloff: 'linear', connected: true},
      },
      {op: 'slide', selection: {edges: [2]}, factor: -0.5},
    ]),
  ).toHaveLength(2)
})

test('accepts a standalone point chain', () => {
  expect(
    topologyBatch([
      {
        op: 'polyline',
        points: [
          [0, 0, 0],
          [1, 0, 0],
          [1, 1, 0],
        ],
        closed: true,
      },
    ]),
  ).toHaveLength(1)
})

test('advanced edge operations require persistent IDs and positive bevel width', () => {
  const ops = [
    {op: 'bridge', edges: [1, 2, 3, 4, 5, 6]},
    {op: 'gridFill', edges: [9, 10, 11, 12]},
    {op: 'dissolve', edges: [13]},
    {op: 'bevel', edges: [14], amount: 0.01},
  ]
  expect(topologyBatch(ops)).toEqual(ops)
  for (const op of [
    {op: 'bridge', edges: [1, 2]},
    {op: 'gridFill', edges: [1, 2, 3]},
    {op: 'dissolve', edges: [0]},
    {op: 'bevel', edges: [1], amount: 0},
    {op: 'bevel', edges: [1], amount: 0.1, segments: 33},
  ])
    expect(() => topologyBatch([op])).toThrow()
})

test('M27 advanced operations are closed and mode-specific', () => {
  const edges = [1, 2, 3, 4, 5, 6]
  const faces = [1, 2]
  const valid = [
    {op: 'bevel', edges, amount: 0.1, segments: 2, profile: 0.35},
    {op: 'bridge', edges, twist: -1, cuts: 2},
    {op: 'gridFill', edges, span: 2, offset: 1},
    {op: 'extrude', faces, mode: 'region', delta: [0, 0, 1]},
    {op: 'extrude', faces, mode: 'individual', distance: -0.1},
    {op: 'extrude', faces, mode: 'normal', distance: 0.1},
  ]
  expect(topologyBatch(valid)).toEqual(valid)
  for (const op of [
    {...valid[0], profile: 1.1},
    {...valid[1], cuts: 2.5},
    {...valid[2], span: 0},
    {...valid[3], distance: 1},
    {...valid[4], distance: 0},
    {...valid[5], faces: []},
  ])
    expect(() => topologyBatch([op])).toThrow()
})

test('join and exact source separation require standalone, closed, guarded operations', () => {
  const target = {
    objectId: 'model:door',
    expectedInputHash: 'hash',
    expectedGeneration: 0,
  }
  const join = {op: 'join', targets: [target]}
  const split = {op: 'separate', mode: 'sources'}
  expect(topologyBatch([join])).toEqual([join])
  expect(topologyBatch([split])).toEqual([split])
  for (const ops of [
    [join, split],
    [{op: 'join', targets: []}],
    [{op: 'join', targets: [{...target, expectedInputHash: ''}]}],
    [{op: 'join', targets: [{...target, expectedGeneration: -1}]}],
    [{...split, selection: {faces: [1]}}],
  ])
    expect(() => topologyBatch(ops)).toThrow()
})
