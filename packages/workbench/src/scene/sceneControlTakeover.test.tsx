/*
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions":["node","node-addons"]}
 */
import type * as useTransformScrubModule from './useTransformScrub'
import type * as projectUserEditingModule from './projectUserEditing'
import type * as PlacementManagerModule from './PlacementManager'
import type * as modalGrabModule from './modalGrab'
import type {ProjectId} from '@dreamerbird/core'
import {setProjectReadOnly} from '@dreamerbird/workbench/projectUserEditing'
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import {PerspectiveCamera, Vector3} from 'three'
import {patchSettings} from './viewportSettings'
import {beginInteraction, getInteractionSnapshot} from './interaction'

const mockScrub = {capture: jest.fn(), commit: jest.fn(), discard: jest.fn()}
jest.mock('@dreamerbird/core', () => ({
  ...jest.requireActual('@dreamerbird/core'),
  getWorkbenchSync: () => ({scrub: () => mockScrub, selection: [{}]}),
}))
const mockInvalidate = jest.fn()
const mockViewport = {
  camera: new PerspectiveCamera(),
  gl: {
    domElement: Object.assign(document.createElement('canvas'), {
      getBoundingClientRect: () => ({top: 0, left: 0, width: 100, height: 100}),
    }),
  },
  invalidate: mockInvalidate,
}
jest.mock('@react-three/fiber', () => ({
  useThree: (selector: (viewport: typeof mockViewport) => unknown) =>
    selector(mockViewport),
}))

const {useModalGrab} = require('./modalGrab') as typeof modalGrabModule
const {useGizmoMode} =
  require('./PlacementManager') as typeof PlacementManagerModule
const {useProjectUserEditing} =
  require('./projectUserEditing') as typeof projectUserEditingModule
const {useTransformScrub} =
  require('./useTransformScrub') as typeof useTransformScrubModule
const projectId = 'scene-control-takeover' as ProjectId
const otherProjectId = 'another-scene-control-project' as ProjectId
let grab: ReturnType<typeof useModalGrab>
let pathGrab: ReturnType<typeof useModalGrab>
let transform: ReturnType<typeof useTransformScrub>
let mode: ReturnType<typeof useGizmoMode>[0]
let setMode: ReturnType<typeof useGizmoMode>[1]
let root: ReturnType<typeof createRoot>

function Harness() {
  const editing = useProjectUserEditing(projectId)
  grab = useModalGrab(editing)
  pathGrab = useModalGrab(editing, 'path')
  transform = useTransformScrub(editing, mockInvalidate)
  ;[mode, setMode] = useGizmoMode(() => !editing.readOnly)
  return null
}

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true})
  jest.clearAllMocks()
  mockViewport.camera.position.set(0, 0, 5)
  mockViewport.camera.updateMatrixWorld()
  root = createRoot(document.createElement('div'))
  act(() => root.render(<Harness />))
})

afterEach(() => {
  act(() => root.unmount())
  setProjectReadOnly(projectId, false)
  setProjectReadOnly(otherProjectId, false)
})

test('takeover discards an active grab synchronously and ignores its later release', () => {
  const capture = jest.fn()
  const options = {startPos: new Vector3(), dragging: true, capture}
  act(() => {
    expect(grab.start(options)).toBe(true)
    window.dispatchEvent(
      new MouseEvent('pointermove', {clientX: 70, clientY: 40}),
    )
  })
  expect(capture).toHaveBeenCalledTimes(1)

  act(() => {
    setProjectReadOnly(otherProjectId, true)
    expect(mockScrub.discard).not.toHaveBeenCalled()
    setProjectReadOnly(projectId, true)
    expect(mockScrub.discard).toHaveBeenCalledTimes(1)
    expect(grab.start(options)).toBe(false)
    setProjectReadOnly(projectId, false)
    window.dispatchEvent(new MouseEvent('pointerup', {button: 0}))
    window.dispatchEvent(new MouseEvent('pointermove'))
  })
  expect(grab.active).toBe(false)
  expect(capture).toHaveBeenCalledTimes(1)
  expect(mockScrub.commit).not.toHaveBeenCalled()

  act(() => {
    expect(grab.start(options)).toBe(true)
    window.dispatchEvent(
      new MouseEvent('pointermove', {clientX: 60, clientY: 30}),
    )
    window.dispatchEvent(new MouseEvent('pointerup', {button: 0}))
  })
  expect(mockScrub.commit).toHaveBeenCalledTimes(1)
})

test('takeover clears the transform scrub before a late finish can commit it', () => {
  const finishDrag = transform.finish
  act(() => {
    expect(transform.start()).toBe(true)
    setProjectReadOnly(projectId, true)
    expect(transform.scrubRef.current).toBeNull()
    expect(mockScrub.discard).toHaveBeenCalledTimes(1)
    expect(transform.start()).toBe(false)
    setProjectReadOnly(projectId, false)
    finishDrag()
  })
  expect(mockScrub.commit).not.toHaveBeenCalled()
})

test('W changes tools only outside takeover, G/R/S preserve the selected tool', () => {
  act(() => setMode('rotate'))
  act(() => {
    setProjectReadOnly(projectId, true)
    window.dispatchEvent(new KeyboardEvent('keydown', {code: 'KeyW'}))
  })
  expect(mode).toBe('rotate')
  act(() => {
    setProjectReadOnly(projectId, false)
    window.dispatchEvent(new KeyboardEvent('keydown', {code: 'KeyW'}))
  })
  expect(mode).toBe('select')
  act(() => {
    for (const code of ['KeyG', 'KeyR', 'KeyS'])
      window.dispatchEvent(new KeyboardEvent('keydown', {code}))
  })
  expect(mode).toBe('select')
})

test('object and path grabs use axis and plane constraints with signed numeric input and one undo step', () => {
  const points: Vector3[] = []
  const key = (code: string, value: string, shiftKey = false) =>
    window.dispatchEvent(
      new KeyboardEvent('keydown', {code, key: value, shiftKey}),
    )
  act(() => {
    grab.start({
      startPos: new Vector3(1, 2, 3),
      dragging: false,
      capture: (_, point) => points.push(point.clone()),
    })
    key('KeyX', 'x')
    key('Minus', '-')
    key('Digit2', '2')
    expect(points.at(-1)?.toArray()).toEqual([-1, 2, 3])
    key('KeyX', 'X', true)
    expect(points.at(-1)?.toArray()).toEqual([1, 0, 3])
    key('Enter', 'Enter')
  })
  expect(mockScrub.commit).toHaveBeenCalledTimes(1)
  expect(grab.active).toBe(false)
})

const press = (code: string, key: string, shiftKey = false) =>
  window.dispatchEvent(new KeyboardEvent('keydown', {code, key, shiftKey}))

test('R previews degrees on the selected axis and RMB discards exactly once', () => {
  const capture = jest.fn()
  const onEnd = jest.fn()
  act(() => {
    grab.start({
      mode: 'rotate',
      startPos: new Vector3(),
      dragging: false,
      capture,
      onEnd,
    })
    press('KeyZ', 'z')
    press('Digit9', '9')
    press('Digit0', '0')
    const delta = capture.mock.calls.at(-1)[2]
    const y = new Vector3(1, 0, 0).applyQuaternion(delta.rotation)
    expect(y.y).toBeCloseTo(1)
    window.dispatchEvent(new MouseEvent('pointerdown', {button: 2}))
    window.dispatchEvent(new MouseEvent('contextmenu'))
    press('Enter', 'Enter')
  })
  expect(onEnd).toHaveBeenCalledWith(false)
  expect(mockScrub.discard).toHaveBeenCalledTimes(1)
  expect(mockScrub.commit).not.toHaveBeenCalled()
})

test('S locks a plane and commits a signed decimal factor on LMB', () => {
  const capture = jest.fn()
  const onEnd = jest.fn()
  act(() => {
    grab.start({
      mode: 'scale',
      startPos: new Vector3(),
      dragging: false,
      capture,
      onEnd,
    })
    press('KeyX', 'X', true)
    press('Minus', '-')
    press('Period', '.')
    press('Digit5', '5')
    expect(capture.mock.calls.at(-1)[2].scale.toArray()).toEqual([
      1, -0.5, -0.5,
    ])
    window.dispatchEvent(new MouseEvent('pointerdown', {button: 0}))
    window.dispatchEvent(new MouseEvent('click'))
  })
  expect(mockScrub.commit).toHaveBeenCalledTimes(1)
  expect(onEnd).toHaveBeenCalledWith(true)
})

test('pointer rotation follows the view and Shift and Ctrl update a live scale preview', () => {
  const capture = jest.fn()
  const options = {
    startPos: new Vector3(),
    dragging: false,
    initialPointer: {x: 70, y: 50},
    capture,
  }
  act(() => {
    grab.start({...options, mode: 'rotate'})
    window.dispatchEvent(
      new MouseEvent('pointermove', {clientX: 50, clientY: 30}),
    )
    const delta = capture.mock.calls.at(-1)[2]
    expect(new Vector3(1, 0, 0).applyQuaternion(delta.rotation).y).toBeCloseTo(
      1,
    )
    press('Escape', 'Escape')
    grab.start({...options, mode: 'scale'})
    window.dispatchEvent(
      new MouseEvent('pointermove', {clientX: 82, clientY: 50, shiftKey: true}),
    )
    expect(capture.mock.calls.at(-1)[2].scale.x).toBeCloseTo(1.06)
    window.dispatchEvent(
      new MouseEvent('pointermove', {clientX: 82, clientY: 50, ctrlKey: true}),
    )
    expect(capture.mock.calls.at(-1)[2].scale.x).toBeCloseTo(1.6)
    press('Escape', 'Escape')
  })
  expect(mockScrub.discard).toHaveBeenCalledTimes(2)
})

test('Ctrl temporarily disables persistent snapping even on a view-aligned axis', () => {
  const canvas = mockViewport.gl.domElement as HTMLCanvasElement
  const capture = jest.fn()
  const options = {startPos: new Vector3(), dragging: false, capture}
  patchSettings(canvas, {snap: true, step: 0.5})
  try {
    act(() => {
      expect(grab.start(options)).toBe(true)
      expect(grab.start(options)).toBe(false)
      press('KeyZ', 'z')
      window.dispatchEvent(
        new MouseEvent('pointermove', {clientX: 50, clientY: 36}),
      )
      expect(capture.mock.calls.at(-1)[1].z).toBeCloseTo(0.5)
      window.dispatchEvent(
        new KeyboardEvent('keydown', {key: 'Control', ctrlKey: true}),
      )
      expect(capture.mock.calls.at(-1)[1].z).toBeCloseTo(0.653)
      window.dispatchEvent(new KeyboardEvent('keyup', {key: 'Control'}))
      expect(capture.mock.calls.at(-1)[1].z).toBeCloseTo(0.5)
      press('Enter', 'Enter')
    })
  } finally {
    patchSettings(canvas, {snap: false, step: 0.1})
  }
  expect(mockScrub.commit).toHaveBeenCalledTimes(1)
})

test('grab owns interaction and cancellation rolls back and releases it', () => {
  const onEnd = jest.fn()
  act(() => {
    expect(
      grab.start({
        startPos: new Vector3(),
        dragging: true,
        capture: jest.fn(),
        onEnd,
      }),
    ).toBe(true)
    expect(getInteractionSnapshot()).toMatchObject({
      busy: true,
      mode: 'object',
      tool: 'translate',
    })
    expect(beginInteraction({tool: 'other'})).toBeUndefined()
    window.dispatchEvent(
      new MouseEvent('pointermove', {clientX: 70, clientY: 40}),
    )
    window.dispatchEvent(
      new KeyboardEvent('keydown', {code: 'Escape', key: 'Escape'}),
    )
  })
  expect(mockScrub.discard).toHaveBeenCalledTimes(1)
  expect(mockScrub.commit).not.toHaveBeenCalled()
  expect(onEnd).toHaveBeenCalledWith(false)
  expect(getInteractionSnapshot().busy).toBe(false)
})

test('path point drag owns path mode and releases ownership on commit', () => {
  act(() => {
    expect(
      pathGrab.start({
        startPos: new Vector3(),
        dragging: true,
        capture: jest.fn(),
      }),
    ).toBe(true)
    expect(getInteractionSnapshot()).toMatchObject({
      busy: true,
      mode: 'path',
      tool: 'translate',
    })
    window.dispatchEvent(
      new MouseEvent('pointermove', {clientX: 70, clientY: 40}),
    )
    window.dispatchEvent(new MouseEvent('pointerup', {button: 0}))
  })
  expect(mockScrub.commit).toHaveBeenCalledTimes(1)
  expect(getInteractionSnapshot().busy).toBe(false)
})
