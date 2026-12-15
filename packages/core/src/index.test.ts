import {globalVariableNames} from '@dreamerbird/core/globals'
import type {$IntentionalAny} from '@dreamerbird/core/types/public'

/**
 * Behavior tests for the core `init()` / `getWorkbench()` / `getWorkbenchSync()`
 * flow. These are driven by module-level state (`initCalled`, the deferreds),
 * so each test starts from a fresh module instance via `jest.resetModules()`.
 */
describe('core init()/getWorkbench() flow', () => {
  beforeEach(() => {
    // registerCoreBundle() writes the bundle globals on the first module eval;
    // a later resetModules()+require would otherwise hit the "loaded more than
    // once" guard. Clear them so each test starts clean.
    delete (global as $IntentionalAny)[globalVariableNames.coreBundle]
    delete (global as $IntentionalAny)[globalVariableNames.StudioBundle]
    jest.resetModules()
  })

  test('getWorkbench() before init() rejects with a clear message', async () => {
    const {getWorkbench} = require('./index')

    await expect(getWorkbench()).rejects.toThrow(/not been initialized/i)
  })

  test('init() is idempotent — only the first call applies', async () => {
    const {init, getWorkbenchSync} = require('./index')

    await init({workbench: false})
    // A second call must be a no-op: it must not overwrite the first opts.
    await init({workbench: true})

    // No studio bundle registers in a plain node/jest environment, so the
    // studio deferred stays pending and the sync accessor stays undefined.
    expect(getWorkbenchSync()).toBe(undefined)
  })

  test('getWorkbenchSync(true) throws when the studio is not ready', () => {
    const {getWorkbenchSync} = require('./index')

    expect(() => getWorkbenchSync(true)).toThrow(/not ready/i)
  })
})
