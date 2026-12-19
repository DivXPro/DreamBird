/* @jest-environment jsdom */
import {registerSharedUiEditing} from '../collaboration/sharedUiEditing'
import type * as modalGrabModule from '../modalGrab'
import type * as PoseModeRigModule from './PoseModeRig'
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Bone, Group, PerspectiveCamera, Quaternion, Scene, Vector3} from 'three'
import {capturePose} from '../assetLibrary/pose'
import {
  enterDraftPoseSession,
  enterPoseSession,
  requestPoseExit,
  getPoseSession,
  isPoseDirty,
  requestPoseSave,
  setPoseManipulatorMode,
} from './poseSession'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
const canvas = document.createElement('canvas')
const state = {
  camera: new PerspectiveCamera(),
  gl: {domElement: canvas},
  scene: new Scene(),
  invalidate: jest.fn(),
}
const editing = {
  readOnly: false,
  onCancel: () => () => {},
  guard: () => () => !editing.readOnly,
}
const scrub = {commit: jest.fn(), discard: jest.fn()}
const commitPose = jest.fn()
const writeLivePose = jest.fn()
let frame: () => void
jest.mock('@react-three/fiber', () => ({
  useThree: (fn: (s: typeof state) => unknown) => fn(state),
  useFrame: (fn: (s: unknown, dt: number) => void) => {
    frame = () => fn(state, 1 / 60)
  },
}))
jest.mock('@dreamerbird/core', () => ({
  val: () => false,
  onChange: () => () => {},
  getWorkbenchSync: () => ({scrub: () => scrub}),
}))
jest.mock('../projectUserEditing', () => ({
  useProjectUserEditing: () => editing,
}))
jest.mock('../videoExport/exportAnimationClock', () => ({
  getExportAnimationTime: () => null,
}))
jest.mock('../agent/runtime/poseSessionRuntime', () => ({
  registerPoseSessionRig: () => () => {},
}))
jest.mock('./poseTrack', () => ({
  preparePoseSession: () => null,
  commitPoseSession: commitPose,
  writeLivePose,
}))
// Exercise the actual legacy solver and its rotation/position handles on a
// small non-humanoid skeleton, without depending on bone name heuristics.
jest.mock('./controlSpec', () => ({
  findRootBone: (model: Group) => model.children[0],
  measureSkeletonScale: () => 1,
  deriveHumanoidFacing: () => new Vector3(0, 0, 1),
  resolveControlSpec: () => [
    {kind: 'root', name: 'base', bone: 'base', rotation: true},
    {
      kind: 'limb',
      name: 'arm',
      rootBone: 'arm',
      middleBone: 'elbow',
      endBone: 'wrist',
      rootRotation: true,
      endRotation: true,
    },
  ],
}))

const {PoseModeRig} = require('./PoseModeRig') as typeof PoseModeRigModule
const {grabInProgress} = require('../modalGrab') as typeof modalGrabModule
const controls = () => (window as any).__poseDebug.ctl

function press(...codes: string[]) {
  act(() => {
    for (const code of codes)
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          code,
          key: code.replace(/^(Key|Digit)/, ''),
          cancelable: true,
        }),
      )
  })
}
function mount(live = false, canEditSharedAction?: () => boolean) {
  const model = new Group()
  const base = new Bone()
  base.name = 'base'
  model.add(base)
  const arm = new Bone()
  arm.name = 'arm'
  arm.position.set(0, 1, 0)
  base.add(arm)
  const elbow = new Bone()
  elbow.name = 'elbow'
  elbow.position.set(1, 0, 0)
  arm.add(elbow)
  const wrist = new Bone()
  wrist.name = 'wrist'
  wrist.position.set(0.7, 0.5, 0)
  elbow.add(wrist)
  state.camera.position.z = 5
  state.camera.updateMatrixWorld()
  const root = createRoot(document.createElement('div'))
  if (live) enterPoseSession('model', 'scene')
  else enterDraftPoseSession('model', {onCapture() {}, canEditSharedAction})
  act(() => {
    root.render(
      <PoseModeRig
        instance={model}
        placementKey="model"
        sheetObject={
          {
            address: {projectId: 'draft'},
            value: {},
            onValuesChange: () => () => {},
          } as any
        }
        sheet={{sequence: {position: 0, pointer: {}}} as any}
      />,
    )
  })
  frame()
  return {model, base, elbow, wrist, dispose: () => act(() => root.unmount())}
}
beforeEach(() => {
  jest.clearAllMocks()
  setPoseManipulatorMode('move')
})
afterEach(() => {
  expect(grabInProgress()).toBe(false)
  expect(getPoseSession()).toBeNull()
  expect(state.scene.children).toHaveLength(0)
})

test('R axis changes preview from the press pose, Esc rolls back the solver, Enter dirties only the current pose', () => {
  const {model, base, dispose} = mount()
  try {
    controls().select('base')
    const before = capturePose(model)
    press('KeyR', 'KeyX', 'Digit4', 'Digit5', 'KeyY')
    frame()
    const y45 = new Quaternion().setFromAxisAngle(
      new Vector3(0, 1, 0),
      Math.PI / 4,
    )
    expect(base.quaternion.angleTo(y45)).toBeLessThan(1e-6)
    expect(isPoseDirty()).toBe(false)
    press('Escape')
    expect(capturePose(model)).toEqual(before)
    frame()
    expect(base.quaternion.angleTo(new Quaternion())).toBeLessThan(1e-6)
    expect(controls().getSelected()).toBe('base')
    expect(isPoseDirty()).toBe(false)
    expect(scrub.discard).toHaveBeenCalledTimes(1)
    press('KeyR', 'KeyY', 'Digit4', 'Digit5', 'Enter')
    frame()
    expect(base.quaternion.angleTo(y45)).toBeLessThan(1e-6)
    expect(scrub.commit).toHaveBeenCalledTimes(1)
    expect(isPoseDirty()).toBe(true)
    expect(commitPose).not.toHaveBeenCalled()
    act(() => requestPoseSave())
    expect(commitPose).toHaveBeenCalledTimes(1)
  } finally {
    dispose()
  }
})

test.each(['arm:root', 'arm:elbow', 'arm'])(
  '%s rotates through its own ring and blur cancels without dirtying',
  (selection) => {
    const {model, wrist, elbow, dispose} = mount()
    try {
      controls().select(selection)
      const before = capturePose(model)
      const bone = selection === 'arm:elbow' ? elbow : wrist
      const start = bone.getWorldQuaternion(new Quaternion())
      press('KeyR', 'KeyX', 'KeyX', 'Digit3', 'Digit0')
      frame()
      expect(
        bone.getWorldQuaternion(new Quaternion()).angleTo(start),
      ).toBeGreaterThan(0.1)
      act(() => {
        window.dispatchEvent(new Event('blur'))
      })
      expect(capturePose(model)).toEqual(before)
      frame()
      expect(
        bone.getWorldQuaternion(new Quaternion()).angleTo(start),
      ).toBeLessThan(1e-5)
      expect(isPoseDirty()).toBe(false)
    } finally {
      dispose()
    }
  },
)

test('G moves a real drag target and teardown cancels and releases listeners', () => {
  const {model, base, dispose} = mount()
  const before = capturePose(model)
  try {
    controls().select('base')
    press('KeyG', 'KeyX', 'Digit1')
    expect(base.position.x).toBeCloseTo(0.4)
    expect(isPoseDirty()).toBe(false)
  } finally {
    dispose()
  }
  expect(capturePose(model)).toEqual(before)
  press('KeyR')
  expect(grabInProgress()).toBe(false)
  expect(scrub.discard).toHaveBeenCalledTimes(1)
})

test('cancel preserves a previous roll and dirty state across solver updates', () => {
  const {model, elbow, dispose} = mount()
  try {
    controls().select('arm:elbow')
    press('KeyR', 'KeyX', 'KeyX', 'Digit4', 'Digit5', 'Enter')
    frame()
    const before = capturePose(model)
    const rolled = elbow.getWorldQuaternion(new Quaternion())
    press('KeyR', 'KeyY', 'KeyY', 'Digit2', 'Digit0', 'Escape')
    expect(capturePose(model)).toEqual(before)
    frame()
    frame()
    expect(
      elbow.getWorldQuaternion(new Quaternion()).angleTo(rolled),
    ).toBeLessThan(1e-5)
    expect(isPoseDirty()).toBe(true)
  } finally {
    dispose()
  }
})

test('G uses the elbow ball and cancel resets the pole solver', () => {
  const {model, elbow, dispose} = mount()
  try {
    controls().select('arm:elbow')
    const before = capturePose(model)
    const start = elbow.getWorldPosition(new Vector3())
    press('KeyG', 'KeyZ', 'Digit1')
    frame()
    expect(
      elbow.getWorldPosition(new Vector3()).distanceTo(start),
    ).toBeGreaterThan(0.1)
    press('Escape')
    expect(capturePose(model)).toEqual(before)
    frame()
    expect(
      elbow.getWorldPosition(new Vector3()).distanceTo(start),
    ).toBeLessThan(1e-5)
    expect(isPoseDirty()).toBe(false)
  } finally {
    dispose()
  }
})

test('live gestures write once each, Escape rolls back only the active grab and exit writes nothing', () => {
  const {model, dispose} = mount(true)
  try {
    controls().select('base')
    press('KeyR', 'KeyY', 'Digit3', 'Digit0', 'Enter')
    const first = capturePose(model)
    expect(writeLivePose).toHaveBeenCalledTimes(1)
    expect(JSON.parse(writeLivePose.mock.calls[0][1])).toEqual({
      kind: 'custom',
      bones: first,
    })
    press('KeyR', 'KeyX', 'Digit2', 'Digit0', 'Escape')
    expect(capturePose(model)).toEqual(first)
    expect(getPoseSession()?.key).toBe('model')
    expect(writeLivePose).toHaveBeenCalledTimes(1)
    press('KeyR', 'KeyY', 'Digit1', 'Digit0', 'Enter')
    expect(capturePose(model)).not.toEqual(first)
    expect(writeLivePose).toHaveBeenCalledTimes(2)
    act(() => requestPoseExit())
    expect(writeLivePose).toHaveBeenCalledTimes(2)
    expect(commitPose).not.toHaveBeenCalled()
  } finally {
    dispose()
  }
})

test('shared action gestures stage the pose without a local scrub or scene write', () => {
  editing.readOnly = true
  const submit = jest.fn()
  const unregister = registerSharedUiEditing('draft', {
    accepts: (_, op) => op === 'action_key',
    ready: () => true,
    revision: () => 2,
    subscribe: () => () => {},
    submit,
  })
  const {dispose} = mount(false, () => true)
  try {
    controls().select('base')
    press('KeyR', 'KeyY', 'Digit4', 'Digit5', 'Enter')
    frame()
    expect(isPoseDirty()).toBe(true)
    act(() => requestPoseSave())
    expect(commitPose).toHaveBeenCalledWith(
      expect.objectContaining({target: 'draft'}),
      expect.anything(),
      expect.anything(),
      null,
    )
    expect(scrub.commit).not.toHaveBeenCalled()
    expect(writeLivePose).not.toHaveBeenCalled()
    expect(submit).not.toHaveBeenCalled()
  } finally {
    dispose()
    unregister()
    editing.readOnly = false
  }
})
