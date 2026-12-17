import {boxDocument, encode} from '../modeling/document'
import {
  moveStaticTarget,
  staticTargets,
  type StaticPosition,
} from './staticMove'

const box = {
  key: 'Box',
  position: {x: 1, y: 2, z: 3},
  procedural: {schema: 1, uid: 'box-id'},
}

function scene(
  entries: unknown[] = [box],
  props: Record<string, unknown> = {},
) {
  const Box = {
    modelingDocument: boxDocument,
    modelingParams: {width: 2},
    ...props,
  }
  const byObject = {
    Placements: {list: JSON.stringify(entries)},
    Box,
    Other: {modelingDocument: boxDocument},
    Camera: {aimTarget: 'anchor:Center'},
  }
  const sequence = {type: 'PositionalSequence', tracksByObject: {Camera: {}}}
  return {
    definitionVersion: '0.4.0',
    revisionHistory: ['baseline'],
    sheetsById: {Scene: {staticOverrides: {byObject}, sequence}, Other: {}},
  }
}

test('reads per-axis overrides and changes only the absolute position', () => {
  expect(staticTargets(scene())).toEqual([{uid: 'box-id', position: [1, 2, 3]}])
  const props = {
    position: {z: 7},
    rotation: {x: 0.5},
    materialOverrides: {body: {color: '#123456'}},
  }
  const original = scene([box], props)
  expect(staticTargets(original)).toEqual([
    {uid: 'box-id', position: [1, 2, 7]},
  ])
  const next = moveStaticTarget(original, 'box-id', [0, -3, 9])
  expect(next).toEqual(scene([box], {...props, position: {x: 0, y: -3, z: 9}}))
  expect(original).toEqual(scene([box], props))
  expect(() => moveStaticTarget(original, 'Box', [0, 0, 0])).toThrow()
})

test.each([
  {animationTracks: '[]'},
  {characterPathClips: '{}'},
  {characterPathKey: 'Path'},
  {locked: true},
  {future: true},
  {position: {x: null}},
  {modelingParams: {depth: 0}},
  {modelingDocument: '{}'},
  {modelingDocument: ''},
])('excludes unsupported properties %j', (props) => {
  const state = scene([box], props)
  expect(staticTargets(state)).toEqual([])
  expect(() => moveStaticTarget(state, 'box-id', [0, 0, 0])).toThrow()
})

test('rejects malformed, ambiguous and unverified placements', () => {
  const damaged = scene()
  damaged.sheetsById.Scene.staticOverrides.byObject.Placements.list = '['
  expect(staticTargets(damaged)).toEqual([])
  for (const entries of [
    [box, {...box, key: 'Other'}],
    [box, {key: 'Box', assetId: 'file'}],
    [{...box, key: '__proto__'}],
    [{...box, position: {x: 1}}],
    [{...box, locked: true}],
    [{...box, assetId: 'file'}],
    [{...box, procedural: {schema: 1}}],
    [{...box, procedural: {...box.procedural, resourceId: 'shared'}}],
    [{...box, procedural: {...box.procedural, sourceId: 'original'}}],
  ])
    expect(staticTargets(scene(entries))).toEqual([])
})

test('excludes keyed placements and incoming camera and modeling links', () => {
  const keyed = scene()
  Object.assign(keyed.sheetsById.Scene.sequence.tracksByObject, {Box: {}})
  expect(staticTargets(keyed)).toEqual([])
  const followed = scene()
  followed.sheetsById.Scene.staticOverrides.byObject.Camera.aimTarget =
    'model:Box'
  expect(staticTargets(followed)).toEqual([])
  const dependent = {
    ...box,
    key: 'Other',
    procedural: {schema: 1, uid: 'other'},
  }
  const linked = scene([box, dependent])
  linked.sheetsById.Scene.staticOverrides.byObject.Other.modelingDocument =
    encode({
      kind: 'box',
      effects: [
        {
          kind: 'constraint',
          id: 'op1',
          enabled: true,
          source: JSON.stringify(['Box', 'box-id']),
          mode: 'above',
          axis: 'Y',
          bounds: [0, 0, 0, 1, 1, 1],
          gap: 0,
        },
      ],
    })
  expect(staticTargets(linked)).toEqual([])
})

test('rejects malformed absolute positions before changing the project', () => {
  for (const value of [
    [NaN, 0, 1],
    [1, Infinity, 0],
    [1, 2],
    [1, 2, 3, 4],
    Array(3),
  ]) {
    expect(() =>
      moveStaticTarget(scene(), 'box-id', value as StaticPosition),
    ).toThrow()
  }
})
