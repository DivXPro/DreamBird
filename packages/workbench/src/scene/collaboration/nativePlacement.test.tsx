/** @jest-environment jsdom */
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import type {SharedWorkbench} from './sharedUi'
import type {ModelEntry} from '../assetLibrary/types'

jest.mock('../PlacementManager', () => ({
  onGizmoRegistryChange: jest.fn(),
  loadLibraryModel: () => new Promise(() => {}),
}))
jest.mock('../assetLibrary/seedAssetsManifest', () => ({
  seedAssetsManifest: {models: [{entryId: 'known'}]},
}))

const {
  onGizmoRegistryChange,
}: typeof import('../PlacementManager') = require('../PlacementManager')
const {
  placementName,
  useNativePlacement,
}: typeof import('./nativePlacement') = require('./nativePlacement')
const state = {
  sheetsById: {
    Scene: {
      staticOverrides: {
        byObject: {
          Placements: {list: JSON.stringify([{key: 'Fixture'}])},
          Cameras: {list: JSON.stringify([{cameraKey: 'Fixture 2'}])},
          Paths: {list: JSON.stringify([{pathKey: 'Fixture 3'}])},
          Anchors: {list: JSON.stringify(['Fixture 4'])},
          'Fixture 5': {locked: true},
        },
      },
      sequence: {tracksByObject: {'Fixture 6': {}}},
    },
  },
}

test('model naming excludes locked, registry-only, tracked and built-in objects', () => {
  expect(placementName('Fixture', state)).toBe('Fixture 7')
  expect(placementName('Key Light', state)).toBe('Key Light 2')
  expect(placementName('Chair', state)).toBe('Chair')
})

test('a rejected replacement drop cannot confirm the previously armed asset', async () => {
  const root = createRoot(document.createElement('div'))
  const submitTarget = jest.fn(async () => true)
  let version = 1
  let mounted = false
  const select = jest.fn(() => mounted)
  const stop = jest.fn()
  let changed!: () => void
  ;(
    onGizmoRegistryChange as jest.MockedFunction<typeof onGizmoRegistryChange>
  ).mockImplementation((listener) => {
    changed = listener
    return stop
  })
  const shared = {
    acceptsTarget: () => true,
    view: () => ({revision: 8, targets: [], snapshot: {state, revision: 8}}),
    selectionVersion: () => version,
    select,
    submitTarget,
  } as unknown as SharedWorkbench
  let placement!: ReturnType<typeof useNativePlacement>
  function Controller() {
    placement = useNativePlacement(shared)
    return null
  }
  const model = {
    id: 'known',
    blobId: 'catalog:models/model.glb',
    name: 'Fixture',
  } as ModelEntry
  const point = {x: 1, y: 2, z: 3}
  const environment = globalThis as typeof globalThis & {
    IS_REACT_ACT_ENVIRONMENT?: boolean
  }
  const before = environment.IS_REACT_ACT_ENVIRONMENT
  environment.IS_REACT_ACT_ENVIRONMENT = true
  try {
    await act(async () => root.render(<Controller />))
    await act(async () => {
      expect(placement.start(model, 'drag')).toBe(true)
    })
    await act(async () => {
      expect(placement.start({...model, id: 'unknown'}, 'click')).toBe(false)
      placement.confirm(point)
    })
    expect(submitTarget).not.toHaveBeenCalled()
    expect(placement.preview).toBeNull()
    await act(async () => {
      placement.start(model, 'click')
      placement.confirm(point)
    })
    expect(submitTarget).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: 'place_model',
        args: ['known', [1, 2, 3]],
        options: {name: 'Fixture 7'},
      }),
      8,
    )
    expect(select).toHaveBeenCalledTimes(1)
    mounted = true
    changed()
    expect(select).toHaveBeenCalledTimes(2)
    expect(stop).toHaveBeenCalledTimes(1)
    mounted = false
    await act(async () => {
      placement.start(model, 'click')
      placement.confirm(point)
    })
    expect(select).toHaveBeenCalledTimes(3)
    version++
    mounted = true
    changed()
    expect(select).toHaveBeenCalledTimes(3)
    expect(stop).toHaveBeenCalledTimes(2)
  } finally {
    act(() => root.unmount())
    environment.IS_REACT_ACT_ENVIRONMENT = before
  }
})
