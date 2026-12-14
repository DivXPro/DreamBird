/**
 * @jest-environment node
 */
import {getStudioSync, types, val} from '@dreamerbird/core'
import {getCoreRafDriver} from '@dreamerbird/studio/integration-tests/sceneCoreFixtures'
import {globals} from '@dreamerbird/studio/integration-tests/sceneCoreFixtures'
import type {OnDiskState} from '@dreamerbird/core'
import {
  createPlacementWaiter,
  resolvePlacementPersisted,
} from './agent/runtime/placementLifecycle'
import {addAnchorToRegistry} from './anchorsRegistry'
import {addCameraToRegistry} from './cameraRegistry'

jest.doMock('jose', () => ({decodeJwt: jest.fn()}))

let bootstrap: typeof import('./bootstrap')
let renderSpy: jest.SpyInstance

beforeAll(async () => {
  bootstrap = await import('./bootstrap')
  const {default: UI} = await import('@dreamerbird/studio/UI/UI')
  renderSpy = jest.spyOn(UI.prototype, 'render').mockImplementation(() => {})
})

afterEach(async () => {
  await bootstrap.resetCameraStudio()
})

afterAll(() => {
  renderSpy.mockRestore()
  getCoreRafDriver().stop?.()
})

function sceneState(value: number): OnDiskState {
  return {
    definitionVersion: globals.currentProjectStateDefinitionVersion,
    revisionHistory: [`saved-${value}`],
    sheetsById: {Scene: {staticOverrides: {byObject: {Actor: {value}}}}},
  } as OnDiskState
}

test('takeover flushes committed changes and keeps programmatic edits active', async () => {
  const onStateChange = jest.fn()
  const ctx = await bootstrap.initCameraStudio({
    project: 'camera-studio-takeover-real',
    storage: false,
    state: {initialState: sceneState(1), onStateChange, throttleMs: 60_000},
  })
  const project = ctx.sceneProps.project
  const studio = getStudioSync(true)!
  const object = project
    .sheet('Scene')
    .object('Actor', {value: types.number(0)})
  studio.setSelection([object])
  studio.transaction(({set}) => set(object.props.value, 2))
  expect(onStateChange).not.toHaveBeenCalled()

  const locked = ctx.setReadOnly(true)
  expect(studio.ui.isProjectReadOnly(project.address.projectId)).toBe(true)
  await locked
  expect(onStateChange).toHaveBeenCalledTimes(1)
  expect(
    onStateChange.mock.calls[0][0].sheetsById.Scene.staticOverrides,
  ).toEqual({byObject: {Actor: {value: 2}}})
  expect(studio.selection).toEqual([object])

  studio.transaction(({set}) => set(object.props.value, 3))
  expect(val(object.props.value)).toBe(3)
  await ctx.setReadOnly(false)
  expect(studio.ui.isProjectReadOnly(project.address.projectId)).toBe(false)
})

test('applies a committed snapshot in place with no persistence echo or undo entry', async () => {
  const onStateChange = jest.fn()
  const ctx = await bootstrap.initCameraStudio({
    project: 'camera-studio-mirror-real',
    storage: false,
    state: {initialState: sceneState(1), onStateChange, throttleMs: 0},
  })
  const {project} = ctx.sceneProps
  const sheet = project.sheet('Scene')
  const object = sheet.object('Actor', {value: types.number(0)})
  const studio = getStudioSync(true)!
  studio.setSelection([object])
  sheet.sequence.position = 2
  const position = sheet.sequence.position
  expect(ctx.getCommittedSceneState()).toEqual(sceneState(1))

  await ctx.setReadOnly(true)
  ctx.applySceneState(sceneState(4))
  expect(val(object.props.value)).toBe(4)
  expect(studio.selection).toEqual([object])
  expect(sheet.sequence.position).toBe(position)
  expect(project.sheet('Scene')).toBe(sheet)
  expect(ctx.getCommittedSceneState()).toEqual(sceneState(4))
  await ctx.flushState()
  expect(onStateChange).not.toHaveBeenCalled()
  const separateObject = sheet.object('Other', {value: types.number(0)})
  studio.transaction(({set}) => set(separateObject.props.value, 1))
  studio.undo()
  expect(val(separateObject.props.value)).toBe(0)
  expect(val(object.props.value)).toBe(4)
})

test('rejects a mirror snapshot until temporary edits and pending saves are resolved', async () => {
  const onStateChange = jest.fn()
  const ctx = await bootstrap.initCameraStudio({
    project: 'camera-studio-mirror-pending',
    storage: false,
    state: {initialState: sceneState(1), onStateChange, throttleMs: 60_000},
  })
  const {project} = ctx.sceneProps
  const object = project
    .sheet('Scene')
    .object('Actor', {value: types.number(0)})
  const studio = getStudioSync(true)!

  const scrub = studio.scrub()
  scrub.capture(({set}) => set(object.props.value, 2))
  expect(ctx.getCommittedSceneState()).toEqual(sceneState(1))
  expect(() => ctx.applySceneState(sceneState(4))).toThrow(
    'Finish local changes',
  )
  scrub.discard()

  studio.transaction(({set}) => set(object.props.value, 3))
  expect(() => ctx.applySceneState(sceneState(4))).toThrow(
    'Finish local changes',
  )
  await ctx.setReadOnly(true)
  expect(() => ctx.applySceneState({})).toThrow(
    'Invalid Camera Studio scene state',
  )
  ctx.applySceneState(sceneState(4))
  expect(val(object.props.value)).toBe(4)
  expect(onStateChange).toHaveBeenCalledTimes(1)
})

test('flushes confirmed camera and anchor transforms before their components mount', async () => {
  const onStateChange = jest.fn()
  const ctx = await bootstrap.initCameraStudio({
    project: 'camera-studio-takeover-registry',
    storage: false,
    state: {initialState: sceneState(1), onStateChange, throttleMs: 60_000},
  })
  const sheet = ctx.sceneProps.project.sheet('Scene')
  const camera = {
    position: {x: 1, y: 2, z: 3},
    rotation: {x: 0, y: 0.5, z: 0},
  }
  const anchor = {position: {x: 2, y: 3, z: 4}}
  addCameraToRegistry(sheet, {cameraKey: 'Shot Camera'}, camera)
  addAnchorToRegistry(sheet, 'Anchor 1', anchor)
  await ctx.setReadOnly(true)

  expect(onStateChange).toHaveBeenCalledTimes(1)
  expect(
    onStateChange.mock.calls[0][0].sheetsById.Scene.staticOverrides.byObject,
  ).toMatchObject({'Shot Camera': camera, 'Anchor 1': anchor})
})

test('waits for confirmed model placements before flushing a takeover', async () => {
  const onStateChange = jest.fn()
  const ctx = await bootstrap.initCameraStudio({
    project: 'camera-studio-takeover-placement',
    storage: false,
    state: {initialState: sceneState(1), onStateChange, throttleMs: 60_000},
  })
  const object = ctx.sceneProps.project
    .sheet('Scene')
    .object('Actor', {value: types.number(0)})
  const studio = getStudioSync(true)!
  const persisted = createPlacementWaiter(object.address.objectKey)
  const locked = ctx.setReadOnly(true)
  await Promise.resolve()

  expect(onStateChange).not.toHaveBeenCalled()
  expect(() => ctx.applySceneState(sceneState(4))).toThrow(
    'Finish local changes',
  )
  studio.transaction(({set}) => set(object.props.value, 3))
  resolvePlacementPersisted(object.address.objectKey)
  await persisted
  await locked
  expect(onStateChange).toHaveBeenCalledTimes(1)
})
