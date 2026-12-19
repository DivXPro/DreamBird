import {registerStudio} from '@dreamerbird/workbench/registration'
registerStudio()
import theatre, {getProject, types as t} from '@dreamerbird/core'
import {getCoreTicker} from '@dreamerbird/core'
import {globals} from '@dreamerbird/workbench/integration-tests/sceneCoreFixtures'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import {setAutoKey} from '../animationTools/autoKeyState'
import * as poseTrack from './poseTrack'
import {poseInterpolate} from './poseInterpolate'
import {Bone, Group} from 'three'

const studio = getWorkbench()!
void theatre.init({workbench: true, usePersistentStorage: false})

const legacy = '{"kind":"lib","id":"legacy"}'
const scene = '{"kind":"custom","bones":{"Head":{"q":[0,0,0,1]}}}'
const differentScene = '{"kind":"lib","id":"second"}'
let projectCount = 0

async function setup() {
  const project = getProject(`pose-track-real-${++projectCount}`, {
    state: {
      definitionVersion: globals.currentProjectStateDefinitionVersion,
      sheetsById: {
        Scene: {
          staticOverrides: {byObject: {Character: {pose: legacy}}},
          sequence: {
            type: 'PositionalSequence',
            length: 10,
            subUnitsPerUnit: 30,
            tracksByObject: {},
          },
        },
      },
    } as never,
  })
  getCoreTicker().tick()
  await project.ready
  const sheet = project.sheet('Scene')
  const object = sheet.object('Character', {
    defaultPose: t.string(''),
    poseAdjustments: t.string(''),
    animation: t.string(''),
    pose: t.string('', {interpolate: poseInterpolate}),
    gestureL: t.string(''),
  })
  return {sheet, object}
}

test('first scene key migrates the legacy base and one undo reverses both changes', async () => {
  const {sheet, object} = await setup()
  sheet.sequence.position = 2

  poseTrack.writePoseKeyframe(object, scene)

  expect(object.value.defaultPose).toBe(legacy)
  expect(sheet.sequence.getKeyframes(object.props.pose)).toEqual([
    expect.objectContaining({position: 2, value: scene}),
  ])

  studio.undo()
  expect(poseTrack.getPoseTrackId(object)).toBeUndefined()
  expect(object.value.defaultPose).toBe('')
  expect(object.value.pose).toBe(legacy)

  studio.redo()
  expect(object.value.defaultPose).toBe(legacy)
  expect(poseTrack.getPoseKeyframePositions(object)).toEqual([2])
})

test('an explicit bind default overrides the old pose and is preserved on first key', async () => {
  const {sheet, object} = await setup()
  expect(poseTrack.resolveDefaultPose(object)).toBe(legacy)

  poseTrack.writeDefaultPose(object, '')
  expect(poseTrack.resolveDefaultPose(object)).toBe('')
  expect(poseTrack.getPoseTrackId(object)).toBeUndefined()
  expect(object.value.pose).toBe(legacy)

  sheet.sequence.position = 2
  poseTrack.writePoseKeyframe(object, scene)
  expect(object.value.defaultPose).toBe('')
  expect(poseTrack.resolveDefaultPose(object)).toBe('')
})

test('replacing an existing scene key leaves the default pose and gesture track intact', async () => {
  const {sheet, object} = await setup()
  sheet.sequence.position = 2
  poseTrack.writePoseKeyframe(object, scene)
  studio.transaction(({stateEditors}) => {
    stateEditors.coreByProject.historic.sheetsById.sequence.setPrimitivePropAsSequenced(
      {...object.address, pathToProp: ['gestureL']},
    )
  })
  studio.transaction(({set}) => set(object.props.gestureL, 'gesture'))
  const firstKey = sheet.sequence.getKeyframes(object.props.pose)[0]

  poseTrack.writePoseKeyframe(object, differentScene)

  expect(object.value.defaultPose).toBe(legacy)
  expect(sheet.sequence.getKeyframes(object.props.pose)).toEqual([
    expect.objectContaining({
      id: firstKey.id,
      position: 2,
      value: differentScene,
    }),
  ])
  expect(sheet.sequence.getKeyframes(object.props.gestureL)).toEqual([
    expect.objectContaining({position: 2, value: 'gesture'}),
  ])
})

test('the rounded playhead edits the existing precisely timed pose key', async () => {
  const {sheet, object} = await setup()
  const position = 1 / 30
  poseTrack.writePoseKeyframes(object, [{position, json: scene}])
  const [key] = sheet.sequence.getKeyframes(object.props.pose)

  sheet.sequence.position = 0.033
  expect(poseTrack.poseKeyEdit(object, differentScene).args).toEqual([
    'key',
    'pose',
    key.id,
    differentScene,
  ])
  expect(poseTrack.poseKeyEdit(object, differentScene, 0.033).args).toEqual([
    'add_key',
    'pose',
    expect.any(String),
    0.033,
    differentScene,
  ])
  poseTrack.writeLivePose(object, differentScene)

  expect(sheet.sequence.getKeyframes(object.props.pose)).toEqual([
    {...key, value: differentScene},
  ])
  studio.undo()
  expect(sheet.sequence.getKeyframes(object.props.pose)).toEqual([key])
})

test('static capture previews the base and commits only to the default field', async () => {
  const {sheet, object} = await setup()
  const model = new Group()
  const bone = new Bone()
  bone.name = 'Head'
  model.add(bone)
  sheet.sequence.position = 2.02
  const session = {key: 'Character', target: 'static'} as const
  const frame = poseTrack.preparePoseSession(
    session,
    model,
    object,
    (target, position) => {
      expect(target).toBe('static')
      expect(position).toBe(2.02)
      bone.position.x = 5
    },
  )
  expect(bone.position.x).toBe(5)
  expect(frame).toBeNull()
  poseTrack.commitPoseSession(session, model, object, frame)
  expect(JSON.parse(object.value.defaultPose)).toMatchObject({
    kind: 'custom',
    bones: {Head: {position: [5, 0, 0]}},
  })
  expect(sheet.sequence.getKeyframes(object.props.pose)).toEqual([])
  expect(sheet.sequence.position).toBe(2.02)
  const saved = object.value.defaultPose
  studio.undo()
  expect(object.value.defaultPose).toBe('')
  studio.redo()
  expect(object.value.defaultPose).toBe(saved)
})

test('draft capture samples the draft and stays in the draft callback', async () => {
  const {sheet, object} = await setup()
  const model = new Group()
  const bone = new Bone()
  bone.name = 'Head'
  model.add(bone)
  const onCapture = jest.fn()
  const session = {
    key: 'Character',
    target: 'draft',
    draft: {
      onCapture,
      applyPreview: () => {
        bone.position.x = 3
      },
    },
  } as const
  const frame = poseTrack.preparePoseSession(session, model, object)
  expect(bone.position.x).toBe(3)
  poseTrack.commitPoseSession(session, model, object, frame)
  expect(onCapture).toHaveBeenCalledWith({
    Head: expect.objectContaining({position: [3, 0, 0]}),
  })
  expect(object.value.defaultPose).toBe('')
  expect(sheet.sequence.getKeyframes(object.props.pose)).toEqual([])
})

test('scene capture previews the snapped frame before storing its pose', async () => {
  const {sheet, object} = await setup()
  const model = new Group()
  const bone = new Bone()
  bone.name = 'Head'
  model.add(bone)
  const session = {key: 'Character', target: 'scene'} as const
  sheet.sequence.position = 2.001
  const frame = poseTrack.preparePoseSession(
    session,
    model,
    object,
    (target, position) => {
      expect(target).toBe('scene')
      expect(position).toBe(2)
      bone.position.x = 1
    },
  )
  expect(frame).toEqual({mode: 'new', position: 2})
  poseTrack.commitPoseSession(session, model, object, frame)
  expect(sheet.sequence.getKeyframes(object.props.pose)).toEqual([
    expect.objectContaining({
      position: 2,
      value: expect.stringContaining('"position":[1,0,0]'),
    }),
  ])
})

test('live edits each undo once, preserve the implicit default, and never create a track', async () => {
  const {object} = await setup()
  poseTrack.writeLivePose(object, scene)
  expect(object.value.pose).toBe(scene)
  expect(poseTrack.resolveDefaultPose(object)).toBe(legacy)
  poseTrack.writeLivePose(object, differentScene)
  expect(object.value.pose).toBe(differentScene)
  expect(poseTrack.getPoseTrackId(object)).toBeUndefined()
  studio.undo()
  expect(object.value.pose).toBe(scene)
  studio.undo()
  expect(object.value.pose).toBe(legacy)
  expect(object.value.defaultPose).toBe('')
  studio.redo()
  expect(object.value.pose).toBe(scene)
})

test('driven edits persist independently until explicit keying and undo restores the adjustment', async () => {
  const {object, sheet} = await setup()
  studio.transaction(({set}) => set(object.props.animation, 'walk'))
  poseTrack.writeLivePose(object, scene)
  const at = (t: number) =>
    poseTrack.readPoseAdjustment(object.value.poseAdjustments, t)
  expect(at(0)).toBe(scene)
  expect(object.value.pose).toBe(legacy)
  expect(poseTrack.getPoseTrackId(object)).toBeUndefined()
  sheet.sequence.position = 2
  poseTrack.writeLivePose(object, differentScene)
  expect(at(2)).toBe(differentScene)
  expect(at(0)).toBe(scene)
  poseTrack.writePoseKeyframe(object, differentScene)
  expect(at(2)).toBe('')
  expect(at(0)).toBe(scene)
  expect(poseTrack.getPoseKeyframePositions(object)).toEqual([2])
  studio.undo()
  expect(at(2)).toBe(differentScene)
  expect(poseTrack.getPoseTrackId(object)).toBeUndefined()
  studio.redo()
  poseTrack.writeLivePose(object, scene)
  expect(sheet.sequence.getKeyframes(object.props.pose)).toEqual([
    expect.objectContaining({position: 2, value: scene}),
  ])
  sheet.sequence.position = 3
  poseTrack.writeLivePose(object, differentScene)
  expect(poseTrack.getPoseKeyframePositions(object)).toEqual([2])
  expect(at(3)).toBe(differentScene)
  poseTrack.clearPoseValue(object)
  expect(at(3)).toBe('')
})

test('keying all pending poses is a single undo step', async () => {
  const {object, sheet} = await setup()
  studio.transaction(({set}) => set(object.props.animation, 'walk'))
  poseTrack.writeLivePose(object, scene)
  sheet.sequence.position = 2
  poseTrack.writeLivePose(object, differentScene)
  poseTrack.writePoseKeyframes(object, [
    {position: 0, json: scene},
    {position: 2, json: differentScene},
  ])
  expect(poseTrack.getPoseKeyframePositions(object).sort()).toEqual([0, 2])
  expect(object.value.poseAdjustments).toBe('')
  studio.undo()
  expect(poseTrack.getPoseTrackId(object)).toBeUndefined()
  expect(poseTrack.readPoseAdjustment(object.value.poseAdjustments, 0)).toBe(
    scene,
  )
  expect(poseTrack.readPoseAdjustment(object.value.poseAdjustments, 2)).toBe(
    differentScene,
  )
})

test('Auto Key turns a paused adjustment into an undoable key at the snapped cursor', async () => {
  const {object, sheet} = await setup()
  studio.transaction(({set}) => set(object.props.animation, 'walk'))
  sheet.sequence.position = 1.001
  poseTrack.writeLivePose(object, scene)
  expect(poseTrack.readPoseAdjustment(object.value.poseAdjustments, 1)).toBe(
    scene,
  )
  setAutoKey(true)
  try {
    poseTrack.writeLivePose(object, differentScene)
    expect(poseTrack.getPoseKeyframePositions(object)).toEqual([1])
    expect(object.value.poseAdjustments).toBe('')
    studio.undo()
    expect(poseTrack.getPoseTrackId(object)).toBeUndefined()
    expect(poseTrack.readPoseAdjustment(object.value.poseAdjustments, 1)).toBe(
      scene,
    )
  } finally {
    setAutoKey(false)
  }
})
