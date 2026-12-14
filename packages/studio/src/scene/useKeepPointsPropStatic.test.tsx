/**
 * @jest-environment jsdom
 */
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'

let mockReadOnly = false
const mockTrackListeners = new Set<() => void>()
const mockCancelListeners = new Set<() => void>()
const mockEditing = {
  get readOnly() {
    return mockReadOnly
  },
  subscribe(listener: () => void) {
    mockTrackListeners.add(listener)
    return () => mockTrackListeners.delete(listener)
  },
  onCancel(listener: () => void) {
    mockCancelListeners.add(listener)
    return () => mockCancelListeners.delete(listener)
  },
  guard() {
    return () => !mockReadOnly
  },
}
const mockSetReadOnly = (readOnly: boolean) => {
  mockReadOnly = readOnly
  const notify = readOnly
    ? [...mockCancelListeners, ...mockTrackListeners]
    : [...mockTrackListeners]
  for (const listener of notify) listener()
}

const mockTransaction = jest.fn()
const mockStudio = {
  initialized: Promise.resolve(),
  transaction: mockTransaction,
}
let mockPointsTrackId: string | undefined
const mockTracks = {
  getValue: jest.fn(() => ({points: mockPointsTrackId})),
}
const mockInternal = {
  address: {projectId: 'path-static-test'},
  template: {
    getMapOfValidSequenceTracks_forStudio: () => mockTracks,
  },
}
let trackChange: (() => void) | undefined

jest.mock('@dreamerbird/core', () => ({
  onChange: (_pointer: unknown, callback: () => void) => {
    trackChange = callback
    return () => {
      trackChange = undefined
    }
  },
}))
jest.mock('@dreamerbird/core', () => ({
  privateAPI: () => mockInternal,
}))
jest.mock('@dreamerbird/studio/runtime', () => ({
  getProjectUserEditing: () => mockEditing,
  getStudio: () => mockStudio,
}))

const {useKeepPointsPropStatic} =
  require('./useKeepPointsPropStatic') as typeof import('./useKeepPointsPropStatic')

const meta = {
  address: {projectId: 'path-static-test'},
  value: {points: '[]'},
} as any

function Harness() {
  useKeepPointsPropStatic(meta)
  return null
}

test('skips mirrored point tracks even when the change is delivered after unlock', async () => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true})
  mockReadOnly = false
  mockPointsTrackId = undefined
  jest.clearAllMocks()
  const root = createRoot(document.createElement('div'))
  try {
    await act(async () => {
      root.render(<Harness />)
      await Promise.resolve()
    })
    expect(trackChange).toBeDefined()

    await act(async () => {
      mockSetReadOnly(true)
      mockPointsTrackId = 'first-mirrored-track'
      trackChange!()
    })
    expect(mockTransaction).not.toHaveBeenCalled()

    await act(async () => {
      mockPointsTrackId = 'second-mirrored-track'
      mockSetReadOnly(false)
      trackChange!()
    })
    expect(mockTransaction).not.toHaveBeenCalled()

    await act(async () => {
      mockPointsTrackId = 'new-editable-track'
      trackChange!()
    })
    expect(mockTransaction).toHaveBeenCalledTimes(1)
  } finally {
    await act(async () => root.unmount())
    mockSetReadOnly(false)
  }
})
