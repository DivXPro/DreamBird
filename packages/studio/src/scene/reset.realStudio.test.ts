/*
 * @jest-environment node
 */
import {getProject, getStudioSync, types as t, val} from '@dreamerbird/core'
import {globals} from '@dreamerbird/studio/integration-tests/sceneCoreFixtures'
import {getCoreRafDriver} from '@dreamerbird/studio/integration-tests/sceneCoreFixtures'
import getStudio from '@dreamerbird/studio/getStudio'
jest.doMock('jose', () => ({decodeJwt: jest.fn()}))

let bootstrap: typeof import('./session')
let renderSpy: jest.SpyInstance
beforeAll(async () => {
  bootstrap = await import('./session')
  const {default: UI} = await import('@dreamerbird/studio/UI/UI')
  renderSpy = jest.spyOn(UI.prototype, 'render').mockImplementation(() => {})
})
afterAll(() => {
  renderSpy.mockRestore()
  getCoreRafDriver().stop?.()
})

function sceneState(value: number) {
  return {
    definitionVersion: globals.currentProjectStateDefinitionVersion,
    revisionHistory: [`snapshot-${value}`],
    sheetsById: {
      Scene: {
        staticOverrides: {byObject: {Only: {value}}},
        sequence: {
          type: 'PositionalSequence',
          length: 10,
          subUnitsPerUnit: 30,
          tracksByObject: {},
        },
      },
    },
  } as never
}

test('opens after loading host state and reopens with fresh state in the shared Studio', async () => {
  const projectId = 'camera-studio-reset-real'
  const initialState = await new Promise<unknown>((resolve) => {
    setTimeout(() => resolve(sceneState(1)), 500)
  })
  expect(getStudio() === undefined).toBe(true)

  const first = await bootstrap.createStudio({
    project: projectId,
    storage: false,
    state: {initialState, onStateChange: () => {}},
  })
  const firstProject = first.sceneProps.project
  await firstProject.ready
  const studio = getStudioSync(true)!
  expect(studio).toBe(getStudio().publicApi)
  const {startStudio} = await import('@dreamerbird/studio/animation')
  await startStudio({usePersistentStorage: false})
  expect(getStudio().publicApi).toBe(studio)
  const firstObject = firstProject
    .sheet('Scene')
    .object('Only', {value: t.number(0)})
  expect(val(firstObject.props.value)).toBe(1)
  const other = getProject('unrelated-animation')
  await other.ready
  const otherObject = other.sheet('Sheet').object('Title', {value: t.number(0)})
  studio.transaction(({set}) => set(otherObject.props.value, 42))
  studio.transaction(({set}) => set(firstObject.props.value, 11))
  studio.transaction(({set}) => set(firstObject.props.value, 12))
  studio.undo()
  expect(val(firstObject.props.value)).toBe(11)
  studio.setSelection([firstObject])
  await bootstrap.disposeStudio(first)
  await bootstrap.resetStudio()

  const second = await bootstrap.createStudio({
    project: projectId,
    storage: false,
    state: {initialState: sceneState(2), onStateChange: () => {}},
  })
  const secondProject = second.sceneProps.project
  await secondProject.ready
  expect(getStudioSync(true)).toBe(studio)
  expect(secondProject).not.toBe(firstProject)
  const secondObject = secondProject
    .sheet('Scene')
    .object('Only', {value: t.number(0)})
  expect(studio.selection).toEqual([])
  expect(val(secondObject.props.value)).toBe(2)
  studio.redo()
  expect(val(secondObject.props.value)).toBe(2)
  studio.undo()
  expect(val(otherObject.props.value)).toBe(0)
  expect(val(secondObject.props.value)).toBe(2)
  studio.redo()
  expect(val(otherObject.props.value)).toBe(42)
  studio.transaction(({set}) => set(secondObject.props.value, 7))
  await second.flushState()
  second.applySceneState(sceneState(9))
  studio.undo()
  expect(val(secondObject.props.value)).toBe(9)
  expect(val(otherObject.props.value)).toBe(0)

  await bootstrap.disposeStudio(second)
  await bootstrap.resetStudio()
})
