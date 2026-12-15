/**
 * @jest-environment jsdom
 */
import {globalVariableNames} from '@dreamerbird/core/globals'
import type {$IntentionalAny} from '@dreamerbird/core/types/public'

/**
 * Behavior tests for the "config.state is empty" guard in Project.
 *
 * When a project is created without `config.state`, core gives the studio a
 * 1s grace period to attach, then throws. Studio loading (dynamic import on
 * a cold dev server) can exceed 1s, so when `init({workbench: true})` has been
 * called, core must suppress that throw entirely — the studio is expected
 * and will attach whenever it finishes loading.
 */
describe('Project empty-state guard vs init()', () => {
  beforeEach(() => {
    // registerCoreBundle() writes the bundle globals on the first module
    // eval; clear them so each test starts from a fresh module instance.
    delete (global as $IntentionalAny)[globalVariableNames.coreBundle]
    delete (global as $IntentionalAny)[globalVariableNames.StudioBundle]
    jest.resetModules()
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  test('saved playback state waits again when Studio attaches later', async () => {
    const {getProject} = require('../index')
    const projects = require('./projectsSingleton').default
    const {Atom} = require('@dreamerbird/dataverse')
    const {globals} = require('../globals')
    const state = {
      definitionVersion: globals.currentProjectStateDefinitionVersion,
      revisionHistory: [],
      sheetsById: {},
    }
    const project = getProject('late studio', {state})
    jest.advanceTimersByTime(1)
    await project.ready
    expect(project.isReady).toBe(true)

    const store = new Atom({historic: {coreByProject: {}}})
    const transaction = jest.fn((fn) =>
      fn({
        stateEditors: {
          coreByProject: {
            historic: {
              setProjectState: () =>
                store.set({historic: {coreByProject: {'late studio': state}}}),
            },
          },
        },
      }),
    )
    projects.get('late studio').attachToStudio({
      initialized: Promise.resolve(),
      atomP: store.pointer,
      ephemeralAtom: new Atom({coreByProject: {}}),
      transaction,
      createAssetStorage: async () => ({}),
    })
    const ready = project.ready
    await Promise.resolve()
    expect(project.isReady).toBe(false)
    expect(transaction).not.toHaveBeenCalled()
    jest.advanceTimersByTime(1)
    await ready
    expect(project.isReady).toBe(true)
    expect(transaction).toHaveBeenCalledTimes(1)
  })

  test('does not throw when init({workbench: true}) was called, even if the studio has not attached within 1s', async () => {
    const {default: theatre, getProject} = require('../index')

    await theatre.init({workbench: true})
    getProject('project awaiting studio')

    // let the init-opts microtask land (in a browser it always runs long
    // before the 1s macrotask)
    await Promise.resolve()

    expect(() => jest.advanceTimersByTime(5000)).not.toThrow()
  })

  test('still throws after the grace period when init() was never called', () => {
    const {getProject} = require('../index')

    getProject('project without init')

    expect(() => jest.advanceTimersByTime(5000)).toThrow(/is empty/)
  })

  test('still throws after the grace period when init() was called without the studio', async () => {
    const {default: theatre, getProject} = require('../index')

    await theatre.init({workbench: false})
    getProject('project with studio disabled')

    await Promise.resolve()

    expect(() => jest.advanceTimersByTime(5000)).toThrow(/is empty/)
  })

  test('warns after 5s when init({workbench: true}) was called but the studio never loads', async () => {
    const {default: theatre} = require('../index')
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})

    await theatre.init({workbench: true})
    jest.advanceTimersByTime(6000)

    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('createWorkbench() from @dreamerbird/workbench'),
    )
    warnSpy.mockRestore()
  })
})
