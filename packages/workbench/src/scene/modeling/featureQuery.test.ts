import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {appendEffect, box, decode, encode, type Shape} from './document'
import {bindKernel} from './kernel'
import {
  queryFeatures,
  validFeatureQuery,
  type FeatureQuery,
} from './featureQuery'

const solve = bindKernel(
  new WebAssembly.Instance(
    new WebAssembly.Module(readFileSync(join(__dirname, 'kernel.wasm'))),
  ),
)
const size = {width: 6, height: 3, depth: 0.35}
const door = {
  id: 'opening01',
  width: 1,
  height: 2,
  bottom: 0,
  centerX: 0,
  enabled: true,
}
const wall: Shape = {kind: 'box', openings: [door]}
const jamb: FeatureQuery = {
  kind: 'edge',
  owner: door.id,
  role: 'jambLeft',
  adjacent: 'front',
}

test('weld UV seams and match adjacent roles in either order without triangle diagonals', () => {
  const packet = solve(size, box)
  const all = queryFeatures(packet, box, {kind: 'edge', cardinality: 'many'})
  expect(all.matches).toHaveLength(12)
  expect(all.diagnostic).toBeUndefined()
  const q: FeatureQuery = {kind: 'edge', role: 'front', axis: 'Y'}
  const sides = queryFeatures(packet, box, q)
  expect(sides.matches).toHaveLength(2)
  expect(sides.diagnostic).toMatchObject({
    code: 'ambiguous',
    message: expect.stringContaining('front'),
  })
  const left = queryFeatures(packet, box, {...q, adjacent: 'left'})
  expect(left).toEqual(
    queryFeatures(packet, box, {...q, role: 'left', adjacent: 'front'}),
  )
  expect(left.matches).toMatchObject([
    {id: 4, owner: 'box', axis: 'Y', refs: ['box:6', 'box:4']},
  ])
  expect(
    queryFeatures(packet, box, {...q, adjacent: 'back'}).diagnostic,
  ).toMatchObject({code: 'noMatch', message: expect.stringContaining('back')})
})

test('opening identity survives disabled predecessors, changing dimensions and reordering', () => {
  const other = {...door, id: 'opening02', centerX: 1.8}
  const shape: Shape = {
    kind: 'box',
    openings: [{...other, enabled: false}, door],
  }
  const packet = solve(size, shape)
  const match = queryFeatures(packet, shape, jamb)
  expect(match.matches).toMatchObject([
    {axis: 'Y', refs: ['opening01:6', 'opening01:4']},
  ])
  expect(
    queryFeatures(packet, shape, {kind: 'feature', role: 'rectOpening'})
      .matches,
  ).toEqual([
    {kind: 'feature', id: door.id, owner: door.id, role: 'rectOpening'},
  ])
  expect(
    queryFeatures(packet, shape, {kind: 'face', role: 'jambLeft'}).matches,
  ).toMatchObject([{id: 6, owner: door.id}])
  const wider: Shape = {...shape, openings: [other, {...door, width: 1.5}]}
  const updated = solve(size, wider)
  expect(queryFeatures(updated, wider, jamb).matches).toMatchObject([
    {
      refs: match.matches[0].refs,
      anchors: [-0.75, 2, Math.fround(0.175), -0.75, 0, Math.fround(0.175)],
    },
  ])
  expect(
    queryFeatures(updated, wider, {...jamb, owner: undefined}).diagnostic?.code,
  ).toBe('ambiguous')
})

test('selected wall edge replays its construction paths after resizing the door, wall and reopening', () => {
  const packet = solve(size, wall)
  const {anchors, refs} = queryFeatures(packet, wall, {
    kind: 'edge',
    role: 'left',
    adjacent: 'front',
  }).matches[0]
  expect(refs).toEqual(['box:4', 'box:6'])
  const shape = appendEffect(wall, {
    kind: 'edgeBevel',
    width: 0.04,
    anchors: anchors!,
    refs,
  })
  const before = solve(size, shape)
  const edited = decode(
    encode({
      ...wall,
      openings: [{...door, width: 1.5}],
      effects: shape.effects,
    }),
  )!
  const after = solve({...size, width: 7}, edited)
  const edge = queryFeatures(after, edited, jamb).matches[0]
  expect(edge.refs).toEqual(queryFeatures(before, shape, jamb).matches[0].refs)
  expect(edge.anchors![0]).toEqual(-0.75)
  expect(edge.anchors![3]).toEqual(-0.75)
  expect(
    queryFeatures(after, edited, {kind: 'face', tag: 'front'}).matches,
  ).toMatchObject([{owner: 'result', selector: 'front'}])
  expect(
    queryFeatures(after, edited, {kind: 'feature', role: 'edgeBevel'}).matches,
  ).toMatchObject([{id: 'op1'}])
})

test('generated instances expose separate construction paths and require disambiguation', () => {
  const pattern = appendEffect(wall, {
    kind: 'linearArray',
    count: 2,
    axis: 'X',
    spacing: 7,
  })
  const packet = solve(size, pattern)
  const results = queryFeatures(packet, pattern, jamb)
  expect(results.diagnostic?.code).toBe('ambiguous')
  expect(results.matches).toHaveLength(2)
  expect(results.matches[0].refs).not.toEqual(results.matches[1].refs)
  expect(results.matches.every((m) => m.refs?.length === 2)).toBe(true)
  expect(
    queryFeatures(packet, pattern, {
      kind: 'face',
      tag: 'front',
      cardinality: 'many',
    }).matches.every((m) => !m.selector),
  ).toBe(true)
})

test('a base chamfer defaults to enabled and preserves opening references', () => {
  const shape = {...wall, bevel: 0.04}
  const query: FeatureQuery = {kind: 'feature', role: 'chamfer'}
  const packet = solve(size, shape)
  expect(queryFeatures(packet, shape, query).matches).toMatchObject([
    {id: 'bevel'},
  ])
  const disabled = {...shape, bevelDisabled: true}
  expect(
    queryFeatures(solve(size, disabled), disabled, query).diagnostic?.code,
  ).toBe('noMatch')
  const edited: Shape = {...shape, openings: [{...door, width: 1.25}]}
  const edge = queryFeatures(packet, shape, jamb).matches[0]
  expect(edge.refs).toHaveLength(2)
  expect(
    queryFeatures(solve(size, edited), edited, jamb).matches[0].refs,
  ).toEqual(edge.refs)
})

test('a missing kernel path never produces a partial binding', () => {
  const packet = solve(size, box)
  delete packet.origins![0]
  const match = queryFeatures(packet, box, {
    kind: 'edge',
    role: 'front',
    adjacent: 'bottom',
  }).matches[0]
  expect(match.anchors).toHaveLength(6)
  expect(match.refs).toBeUndefined()
})

test('invalid filters never fall back to unfiltered geometry', () => {
  for (const input of [
    null,
    [],
    {kind: 'edge', index: 0},
    {kind: 'edge', role: ''},
    {kind: 'face', axis: 'Y'},
    {kind: 'feature', tag: 'front'},
    {kind: 'edge', cardinality: 'any'},
  ])
    expect(validFeatureQuery(input)).toBe(false)
  expect(
    queryFeatures(solve(size), box, {kind: 'face', adjacent: 'left'}),
  ).toMatchObject({matches: [], diagnostic: {code: 'invalidQuery'}})
})
