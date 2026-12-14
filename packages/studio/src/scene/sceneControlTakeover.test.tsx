/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions":["node","node-addons"]}
 */
import type {ProjectId} from '@dreamerbird/core'
import {setProjectReadOnly} from '@dreamerbird/studio/projectUserEditing'
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import {PerspectiveCamera, Vector3} from 'three'

const mockScrub = {capture: jest.fn(), commit: jest.fn(), discard: jest.fn()}
jest.mock('@dreamerbird/core', () => ({
  ...jest.requireActual('@dreamerbird/core'),
  getStudioSync: () => ({scrub: () => mockScrub, selection: [{}]}),
}))
const mockInvalidate = jest.fn()
const mockViewport = {
  camera: new PerspectiveCamera(),
  gl: {
    domElement: {
      getBoundingClientRect: () => ({top: 0, left: 0, width: 100, height: 100}),
    },
  },
  invalidate: mockInvalidate,
}
jest.mock('@react-three/fiber', () => ({
  useThree: (selector: (viewport: typeof mockViewport) => unknown) =>
    selector(mockViewport),
}))

const {useModalGrab} = require('./modalGrab') as typeof import('./modalGrab')
const {useGizmoMode} =
  require('./PlacementManager') as typeof import('./PlacementManager')
const {useProjectUserEditing} =
  require('./projectUserEditing') as typeof import('./projectUserEditing')
const {useTransformScrub} =
  require('./useTransformScrub') as typeof import('./useTransformScrub')
const projectId = 'scene-control-takeover' as ProjectId
const otherProjectId = 'another-scene-control-project' as ProjectId
let grab: ReturnType<typeof useModalGrab>
let transform: ReturnType<typeof useTransformScrub>
let mode: ReturnType<typeof useGizmoMode>[0]
let root: ReturnType<typeof createRoot>

function Harness() {
  const editing = useProjectUserEditing(projectId)
  grab = useModalGrab(editing)
  transform = useTransformScrub(editing, mockInvalidate)
  ;[mode] = useGizmoMode(() => !editing.readOnly)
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

test('transform shortcuts preserve the selected tool during takeover', () => {
  act(() => {
    setProjectReadOnly(projectId, true)
    window.dispatchEvent(new KeyboardEvent('keydown', {code: 'KeyR'}))
  })
  expect(mode).toBe('select')
  act(() => {
    setProjectReadOnly(projectId, false)
    window.dispatchEvent(new KeyboardEvent('keydown', {code: 'KeyR'}))
  })
  expect(mode).toBe('rotate')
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
