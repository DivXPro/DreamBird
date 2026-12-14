/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions":["node","node-addons"]}
 */
import type {IProject, ISheet} from '@dreamerbird/core'
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Group} from 'three'
import {
  rejectAllPlacements,
  resolvePlacementPersisted,
  settlePendingPlacements,
} from './agent/runtime/placementLifecycle'
import type {ModelEntry} from './assetLibrary/types'

const mockCancel = new Set<() => void>()
let mockReadOnly = false
let mockEpoch = 0
jest.mock('@dreamerbird/studio/runtime', () => ({
  ...jest.requireActual('@dreamerbird/studio/runtime'),
  getProjectUserEditing: () => ({
    get readOnly() {
      return mockReadOnly
    },
    onCancel(listener: () => void) {
      mockCancel.add(listener)
      return () => mockCancel.delete(listener)
    },
    guard() {
      const epoch = mockEpoch
      return () => !mockReadOnly && mockEpoch === epoch
    },
  }),
}))

const mockLoad = jest.fn()
jest.mock('./assetLibrary/gltfLoader', () => ({
  createGLTFLoader: () => ({loadAsync: mockLoad}),
}))
jest.mock('./assetLibrary/library', () => ({
  ...jest.requireActual('./assetLibrary/library'),
  getLibrary: () => ({
    getEntry: async () => ({kind: 'model', blobId: 'blob'}),
    getBlobUrl: async () => 'blob:robot',
    reportError: jest.fn(),
  }),
}))

const {usePlacementController} =
  require('./PlacementManager') as typeof import('./PlacementManager')

const model = {id: 'robot', name: 'Robot'} as ModelEntry
const point = {x: 1, y: 2, z: 3}
const project = {address: {projectId: 'placement-takeover'}} as IProject
const sheet = {} as ISheet
let controller: ReturnType<typeof usePlacementController>
let root: ReturnType<typeof createRoot>

function Harness() {
  controller = usePlacementController(project, sheet)
  return null
}

function lock() {
  mockReadOnly = true
  mockEpoch++
  for (const cancel of mockCancel) cancel()
}

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true})
  mockReadOnly = false
  mockEpoch = 0
  mockLoad.mockReset()
  root = createRoot(document.createElement('div'))
  act(() => root.render(<Harness />))
})

afterEach(() => {
  act(() => root.unmount())
  rejectAllPlacements(new Error('Test finished'))
})

test('an unconfirmed drag still loading at takeover cannot enqueue after unlock', async () => {
  let finishLoading!: () => void
  mockLoad.mockImplementation(
    () =>
      new Promise((resolve) => {
        finishLoading = () => resolve({scene: new Group(), animations: []})
      }),
  )
  let placement!: Promise<void>
  await act(async () => {
    placement = controller.startPlacingFromLibrary(model, 'drag')
  })
  await act(async () => {
    lock()
    mockReadOnly = false
    finishLoading()
    await placement
  })
  expect(controller.getPlacing()).toBeNull()
  expect(controller.pendingEntries).toEqual([])
})

test('takeover waits for an already confirmed drop to load and persist', async () => {
  const loaded = {scene: new Group(), animations: []}
  let finishLoading!: () => void
  mockLoad.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishLoading = () => resolve(loaded)
      }),
  )
  let placement!: Promise<void>
  await act(async () => {
    placement = controller.startPlacingFromLibrary(model, 'drag')
    controller.confirmPlacing(point)
  })

  let settled = false
  let settling!: Promise<void>
  await act(async () => {
    lock()
    settling = settlePendingPlacements().then(() => {
      settled = true
    })
  })
  expect(settled).toBe(false)
  expect(controller.getPlacing()).toBeNull()

  await act(async () => {
    finishLoading()
    await placement
  })
  expect(controller.pendingEntries).toMatchObject([
    {key: 'Robot', position: point, loaded: {group: loaded.scene}},
  ])
  expect(settled).toBe(false)
  resolvePlacementPersisted('Robot')
  await settling
  expect(settled).toBe(true)
})

test('takeover preserves a confirmed mount and still permits raw placements', async () => {
  mockLoad.mockResolvedValue({scene: new Group(), animations: []})
  await act(async () => controller.startPlacingFromLibrary(model))
  act(() => controller.confirmPlacing(point))
  expect(controller.pendingEntries.map(({key}) => key)).toEqual(['Robot'])
  await act(async () => {
    lock()
    await controller.startPlacingFromLibrary(model)
    controller.placeLibraryEntryAt(model, point)
    controller.placePrimitiveAt('box', point)
  })
  expect(controller.getPlacing()).toBeNull()
  expect(controller.pendingEntries.map(({key}) => key)).toEqual([
    'Robot',
    'Robot-2',
    'box',
  ])
  expect(controller.pendingEntries[0]).toHaveProperty('selectOnPersist', true)
  expect(controller.pendingEntries[1]).not.toHaveProperty('selectOnPersist')
})
