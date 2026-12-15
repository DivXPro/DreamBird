import {defaultFootPlacement, isRootMotionSettings} from './types'

test('foot placement is opt-in and requires an enabled root motion mode', () => {
  expect(defaultFootPlacement).toEqual({
    mode: 'off',
    surface: 'plane',
    lockSpace: 'world',
    groundHeight: 0,
    strength: 1,
    maxPelvisOffset: 0.15,
    blendMs: 60,
  })
  expect(isRootMotionSettings({mode: 'original'})).toBe(true)
  expect(
    isRootMotionSettings({mode: 'original', footPlacement: {mode: 'off'}}),
  ).toBe(true)
  for (const mode of ['ground', 'lock']) {
    expect(
      isRootMotionSettings({mode: 'original', footPlacement: {mode}}),
    ).toBe(false)
    for (const rootMode of ['auto', 'apply', 'inPlace']) {
      expect(
        isRootMotionSettings({mode: rootMode, footPlacement: {mode}}),
      ).toBe(true)
    }
  }
})

test.each([
  null,
  {},
  {mode: 'unknown'},
  {mode: 'lock', surface: 'scene', lockSpace: 'object'},
  {mode: 'ground', surface: 'world'},
  {mode: 'lock', strength: '1'},
  {mode: 'off', unknown: true},
  {mode: 'ground', blendMs: NaN},
  {mode: 'lock', groundHeight: Infinity},
])('rejects malformed foot placement %p', (footPlacement) => {
  expect(isRootMotionSettings({mode: 'auto', footPlacement})).toBe(false)
})

test.each<[string, number, number]>([
  ['groundHeight', -10000, 10000],
  ['strength', 0, 1],
  ['maxPelvisOffset', 0, 1],
  ['blendMs', 0, 500],
])('validates inclusive %s bounds', (field, min, max) => {
  const valid = (value: number) =>
    isRootMotionSettings({
      mode: 'auto',
      footPlacement: {mode: 'lock', surface: 'scene', [field]: value},
    })
  expect(valid(min)).toBe(true)
  expect(valid(max)).toBe(true)
  expect(valid(min - 0.001)).toBe(false)
  expect(valid(max + 0.001)).toBe(false)
})
