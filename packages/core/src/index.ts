/**
 * The library providing the runtime functionality of DreamBird.
 *
 * @packageDocumentation
 */

export * from './coreExports'
export * from './workbenchIntegration'
import {defer} from '@dreamerbird/utils/defer'
import CoreBundle from './CoreBundle'
import {globalVariableNames} from './globals'
import {initState} from './initState'
import type {
  IWorkbench,
  IWorkbenchBundle,
  IWorkbenchInternal,
  InitOpts,
} from './types/public'

const studioDeferred = defer<IWorkbenchInternal>()

export async function getWorkbench(): Promise<IWorkbench> {
  if (!initState.called) {
    throw new Error(
      `DreamBird has not been initialized. Call init({workbench: true}) before using getWorkbench().`,
    )
  }
  return (await studioDeferred.promise).publicApi
}

export function getWorkbenchSync(
  errorIfNotReady: boolean = false,
): IWorkbench | undefined {
  if (studioDeferred.status !== 'resolved') {
    if (errorIfNotReady) throw new Error(`Workbench is not ready yet.`)
    return undefined
  }
  return studioDeferred.currentValue!.publicApi
}

/**
 * Initializes DreamBird with the given options.
 *
 * This is safe to call multiple times; only the first call has any effect.
 */
export async function init(opts?: InitOpts) {
  if (initState.called) {
    return
  }
  initState.called = true
  initState.optsDeferred.resolve(opts)

  if (opts?.workbench && typeof window !== 'undefined') {
    // An explicit Workbench start must follow a host-managed Core initialization.
    setTimeout(() => {
      if (studioDeferred.status !== 'resolved') {
        console.warn(
          `init({workbench: true}) was called, but @dreamerbird/workbench has not loaded. ` +
            `Call startWorkbench() from @dreamerbird/workbench/animation or createWorkbench() from @dreamerbird/workbench.`,
        )
      }
    }, 5000)
  }
}

const dreamBird = {getWorkbench, getWorkbenchSync, init}
export default dreamBird

type StudioBundle = IWorkbenchBundle

registerCoreBundle()

/**
 * @remarks
 * the studio and core need to communicate with each other somehow, and currently we do that
 * by registering each of them as a global variable. This function does the work of registering
 * the core bundle (everything exported from `@dreamerbird/core`) to window.__TheatreJS_CoreBundle.
 */
function registerCoreBundle() {
  // This only works in a browser environment
  if (
    typeof window == 'undefined' &&
    global.__THEATREJS__FORCE_CONNECT_CORE_AND_STUDIO !== true
  )
    return

  const globalContext = typeof window !== 'undefined' ? window : global

  // another core bundle may already be registered

  const existingBundle: CoreBundle | undefined =
    // @ts-ignore ignore
    globalContext[globalVariableNames.coreBundle]

  if (typeof existingBundle !== 'undefined') {
    if (
      typeof existingBundle === 'object' &&
      existingBundle &&
      typeof existingBundle.version === 'string'
    ) {
      /*
      Another core bundle is registered. This usually means the bundler is not configured correctly and
      is bundling `@dreamerbird/core` multiple times, but, there are legitimate scenarios where a user may want
      to include multiple instances of `@dreamerbird/core` on the same page.

      For example, an article might embed two separate interactive graphics that
      are made by different teams (and even different tech stacks -- one in JS, the other in clojurescript).

      If both of those graphics use DreamBird, our current setup makes them conflict with one another.

      ----------------------
      --------------------
      ----------------------
      -------.

      |   /\_/\   |
      |  ( o.o )  |      --------> graphic1 made with JS+DreamBird
      |   > ^ <   |

      ## ---
      ----------------------
      --------------------
      ----------------------
      -------.

      |    __      _   |
      |  o'')}____//   | --------> graphic2 made with clojurescript+DreamBird
      |  `_/      )    |
      |  (_(_/-(_/     |
      
      ---------------------
      -----♥.

      @todo Make it possible to have multiple separate bundles on the same page, but still communicate
      that there is more than one bundle so we can warn the user about bundler misconfiguration.
      
      */
      throw new Error(
        `It seems that the module '@dreamerbird/core' is loaded more than once. This could have two possible causes:\n` +
          `1. You might have two separate versions of DreamBird in node_modules.\n` +
          `2. Or this might be a bundling misconfiguration, in case you're using a bundler like Webpack/ESBuild/Rollup.\n\n` +
          `Note that it **is okay** to import '@dreamerbird/core' multiple times. But those imports should point to the same module.`,
      )
    } else {
      throw new Error(
        `The variable window.${globalVariableNames.coreBundle} seems to be already set by a module other than @dreamerbird/core.`,
      )
    }
  }

  const coreBundle = new CoreBundle({
    onAttach: (s) => {
      void initState.optsDeferred.promise.then((opts) => {
        s.initialize(opts)
        studioDeferred.resolve(s)
      })
    },
  })

  // @ts-ignore ignore
  globalContext[globalVariableNames.coreBundle] = coreBundle

  const possibleExistingStudioBundle: undefined | StudioBundle =
    // @ts-ignore ignore
    globalContext[globalVariableNames.StudioBundle]

  if (
    possibleExistingStudioBundle &&
    possibleExistingStudioBundle !== null &&
    possibleExistingStudioBundle.type === 'Theatre_StudioBundle'
  ) {
    possibleExistingStudioBundle.registerCoreBundle(coreBundle)
  }
}
