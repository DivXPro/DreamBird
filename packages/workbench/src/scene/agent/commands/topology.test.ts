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
  ])
    expect(() => topologyBatch(ops)).toThrow()
  expect(read).toBe(false)
})
