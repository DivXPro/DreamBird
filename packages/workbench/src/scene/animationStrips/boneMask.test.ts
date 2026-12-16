import {Bone, Group} from 'three'
import {boneMaskPresets, boneMaskWeight, isBoneMask} from './boneMask'
import {
  type AnimationTracks,
  evaluateStrips,
  isAnimationStripBlend,
  parseAnimationTracks,
} from './model'

const strip = {
  id: 'a',
  assetId: 'walk',
  startMs: 0,
  sourceInMs: 0,
  sourceOutMs: 1000,
}

test('only skeletal strips accept known presets, booleans and bounded custom weights', () => {
  for (const mask of boneMaskPresets)
    expect(isAnimationStripBlend({mask, autoCrossfade: true})).toBe(true)
  expect(isAnimationStripBlend({autoCrossfade: 1})).toBe(false)
  for (const mask of [
    'unknown',
    null,
    {weights: []},
    {weights: {}},
    {weights: {' ': 1}},
    {weights: {constructor: 1}},
    {weights: {prototype: 1}},
    JSON.parse('{"weights":{"__proto__":1}}'),
    {weights: {Head: 1}, foo: 1},
    {weights: {Head: NaN}},
    {weights: {Head: Infinity}},
    {weights: {Head: '1'}},
    {weights: {Head: -0.1}},
    {weights: {Head: 1.1}},
    {
      weights: Object.fromEntries(
        Array.from({length: 513}, (_, i) => [i, 0.5]),
      ),
    },
  ])
    expect(isBoneMask(mask)).toBe(false)
  for (const patch of [{mask: 'full'}, {autoCrossfade: false}]) {
    expect(
      parseAnimationTracks(
        JSON.stringify({
          version: 2,
          tracks: [{id: 'o', kind: 'object', strips: [{...strip, ...patch}]}],
        }),
      ),
    ).toEqual({kind: 'invalid'})
  }
})

test('presets select body regions and their descendants while custom names are exact', () => {
  const model = new Group()
  const names = [
    'Hips',
    'Spine2',
    'Neck',
    'Head',
    'mixamorig:LeftArm',
    'leftHand',
    'LeftHandIndex1',
    'lower_arm.R',
    'hand.R',
    'LeftUpLeg',
    'RightFoot',
  ]
  const bones = names.map((name) => Object.assign(new Bone(), {name}))
  model.add(...bones)
  bones[5]!.add(Object.assign(new Bone(), {name: 'helper'}))
  const expected = {
    full: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    upper_body: [1, 2, 3, 4, 5, 6, 7, 8],
    lower_body: [0, 9, 10],
    head: [2, 3],
    left_arm: [4, 5, 6],
    right_arm: [7, 8],
    arms: [4, 5, 6, 7, 8],
    left_hand: [5, 6],
    right_hand: [8],
    left_leg: [9],
    right_leg: [10],
  }
  for (const mask of boneMaskPresets)
    expect(
      names.flatMap((name, i) =>
        boneMaskWeight(model, mask, name) ? [i] : [],
      ),
    ).toEqual(expected[mask])
  expect(boneMaskWeight(model, 'left_hand', 'helper')).toBe(1)
  const custom = {weights: {leftHand: 0.3}}
  expect(isBoneMask(custom)).toBe(true)
  expect(boneMaskWeight(model, custom, 'leftHand')).toBe(0.3)
  for (const name of ['LeftHand', 'helper', 'constructor', 'toString'])
    expect(boneMaskWeight(model, custom, name)).toBe(0)
})

test('auto fades derive from playable lower strips in either direction and preserve manual fades', () => {
  const upper = {...strip, id: 'b', startMs: 500, autoCrossfade: true}
  const lower = {
    id: 'base',
    strips: [strip, {...strip, id: 'c', startMs: 1200}],
  }
  const layer = {id: 'overlay', strips: [upper]}
  const doc: AnimationTracks = {version: 2, tracks: [lower, layer]}
  const weight = (time: number, document = doc) =>
    evaluateStrips(document, time).find((s) => s.stripId === 'b')?.weight ?? 0
  expect([500, 750, 1000, 1200, 1350, 1500].map((t) => weight(t))).toEqual([
    0, 0.5, 1, 1, 0.5, 0,
  ])
  expect(weight(750, {...doc, tracks: [{...lower, mute: true}, layer]})).toBe(1)
  expect(weight(750, {...doc, tracks: [lower, {...layer, solo: true}]})).toBe(1)
  expect(
    weight(750, {
      ...doc,
      tracks: [lower, {...layer, strips: [{...upper, blendInMs: 1000}]}],
    }),
  ).toBe(0.25)
  expect(
    weight(750, {
      ...doc,
      tracks: [lower, {...layer, strips: [{...upper, autoCrossfade: false}]}],
    }),
  ).toBe(1)
  expect(
    parseAnimationTracks(
      JSON.stringify({
        version: 2,
        tracks: [{id: 'one', strips: [strip, upper]}],
      }),
    ),
  ).toEqual({kind: 'invalid'})
})

test.each([
  ['lowerarm.R', 'right_arm'],
  ['DEF-upper_arm.L.001', 'left_arm'],
  ['handR', 'right_hand'],
  ['forearm_right', 'right_arm'],
  ['J_Bip_L_UpperLeg', 'left_leg'],
  ['J_Bip_C_Head', 'head'],
] as const)('recognizes %s as part of %s', (name, mask) => {
  const model = new Group()
  model.add(Object.assign(new Bone(), {name}))
  expect(boneMaskWeight(model, mask, name)).toBe(1)
})
