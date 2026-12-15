import {AnimationClip, Bone, Group, VectorKeyframeTrack} from 'three'
import type {ISheetObject} from '@dreamerbird/core'
import type {AnimationStrip} from '../animationStrips/model'
import {placementAuthority} from '../placementTransform'
import {analyzeRootMotion} from './analyze'
import {inspectFrame} from './inspectFrame'
import {diagnosticCodesFor, inspectControls} from './inspection'
import {missedGroundAt, reportMissedGround} from './registry'

function fixture() {
  const hip = new Bone()
  hip.name = 'Hips'
  const model = new Group().add(hip)
  model.position.x = 12
  const clip = new AnimationClip('Walk', 1, [
    new VectorKeyframeTrack('Hips.position', [0, 1], [0, 0, 0, 0, 0, 1]),
  ])
  const strip: AnimationStrip = {
    id: 'walk',
    assetId: 'asset',
    sourceInMs: 0,
    sourceOutMs: 1000,
    startMs: 200,
    rootMotion: {mode: 'apply'},
  }
  const props = {
    position: {x: 'px', y: 'py', z: 'pz'},
    scale: {x: 'sx', y: 'sy', z: 'sz'},
  }
  const sequence = {
    position: 0.8,
    getKeyframes: (key: string) =>
      key === 'sx'
        ? [
            {position: 0, value: 2, connectedRight: false},
            {position: 0.7, value: 3},
          ]
        : key === 'px'
          ? [{position: 0, value: 0}]
          : [],
  }
  const object = {
    sheet: {sequence},
    props,
    value: {position: {x: 0, y: 0, z: 0}, scale: {x: 3, y: 1, z: 1}},
  } as unknown as ISheetObject<any>
  const source: Parameters<typeof inspectFrame>[0] = {
    model,
    object,
    objectId: 'model:A',
    modelScale: 1,
    state: {
      kind: 'tracks',
      document: {version: 2, tracks: [{id: 't', strips: [strip]}]},
    },
    supportsOrientation: true,
    resource: {status: 'ready', clip},
  }
  return {source, object, model, clip, strip}
}
test('inspects keys at the requested time, preserving live matrices, configuration and playhead', () => {
  const {source, object, model, strip, clip} = fixture()
  const buildCurve = jest.spyOn(
    clip.tracks[0] as unknown as {createInterpolant: () => unknown},
    'createInterpolant',
  )
  const world = model.matrixWorld.clone()
  const info = inspectFrame(source, strip, 400)
  expect(info).toMatchObject({
    analysis: {boneName: 'Hips', distance: 2},
    controls: {x: ['keyframe'], y: ['bone'], z: ['root']},
    active: true,
    boneNames: ['Hips'],
  })
  info.settings.mode = 'original'
  info.boneNames.pop()
  expect(inspectFrame(source, strip, 800)).toMatchObject({
    analysis: {distance: 3},
    settings: {mode: 'apply'},
    boneNames: ['Hips'],
  })
  expect(inspectFrame(source, strip, 1200)).toMatchObject({
    active: false,
    controls: {z: ['placement']},
  })
  for (let i = 0; i < 60; i++)
    inspectFrame(source, strip, 200 + (i * 1000) / 60)
  expect(buildCurve).toHaveBeenCalledTimes(1)
  expect(object.sheet.sequence.position).toBe(0.8)
  expect(model.matrixWorld).toEqual(world)
})
test('partial path preserves per-axis ownership and remaining skeletal motion', () => {
  const {strip, model, clip} = fixture()
  const analysis = analyzeRootMotion(model, clip, strip)
  const path = {status: 'active', orient: true} as const
  const authority = placementAuthority(
    path as any,
    0.5,
    undefined,
    {x: true, y: false, z: false, yaw: true},
    true,
  )
  expect(
    inspectControls(authority, 0.5, strip.rootMotion!, analysis, true),
  ).toEqual({
    x: ['keyframe', 'path'],
    z: ['root', 'path'],
    y: ['path', 'bone'],
    yaw: ['keyframe', 'path'],
  })
  const action = placementAuthority(
    path as any,
    0.5,
    {position: {x: 0, y: 0, z: 0}},
    undefined,
    true,
  )
  expect(
    inspectControls(action, 0.5, strip.rootMotion!, analysis, true).x,
  ).toEqual(['object', 'path'])
})
test('distinguishes loading, missing clip, root override and legs, with no ground probe on a jump', () => {
  const {source, strip, model, clip, object} = fixture()
  expect(
    inspectFrame({...source, resource: undefined}, strip, 300).diagnostics[0]
      ?.code,
  ).toBe('LOADING')
  expect(
    inspectFrame({...source, resource: {status: 'error'}}, strip, 300)
      .diagnostics[0]?.code,
  ).toBe('ASSET_UNAVAILABLE')
  strip.rootMotion = {mode: 'apply', rootBone: 'Absent'}
  expect(inspectFrame(source, strip, 300).diagnostics[0]).toMatchObject({
    code: 'ROOT_UNRESOLVED',
    action: 'chooseRoot',
    stripId: 'walk',
    objectId: 'model:A',
    startMs: 200,
    endMs: 1200,
  })
  strip.rootMotion = {
    mode: 'auto',
    footPlacement: {mode: 'lock', surface: 'scene'},
  }
  expect(inspectFrame(source, strip, 300).diagnostics[0]?.code).toBe(
    'LEGS_UNRESOLVED',
  )
  const analysis = analyzeRootMotion(model, clip, strip)!
  const input = {
    strip,
    analysis,
    status: 'ready',
    scale: 1,
    hasTravel: true,
    hasLegs: true,
    overlaps: false,
    hasPath: false,
  } as const
  expect(diagnosticCodesFor(input)).toEqual([])
  reportMissedGround(object, strip, 350, true)
  expect(missedGroundAt(object, strip, 300)).toBe(false)
  expect(
    diagnosticCodesFor({
      ...input,
      missedGround: missedGroundAt(object, strip, 350),
    }),
  ).toEqual(['GROUND_MISSED'])
  reportMissedGround(object, strip, 350, false)
  expect(missedGroundAt(object, strip, 350)).toBe(false)
  expect(
    diagnosticCodesFor({
      ...input,
      strip: {...strip, rootMotion: {mode: 'original'}},
      overlaps: true,
    }),
  ).toEqual(['PATH_CONFLICT'])
  expect(
    diagnosticCodesFor({
      ...input,
      strip: {
        ...strip,
        rootMotion: {mode: 'auto', synchronization: 'distance'},
      },
      scale: 0,
    }),
  ).toEqual(['PATH_MISSING', 'NO_STRIDE'])
})
