import getStudio, {setStudio} from '@dreamerbird/studio/getStudio'
import {Studio} from '@dreamerbird/studio/Studio'

import type {GlobalVariableNames} from '@dreamerbird/core/globals'
import type {$FixMe} from '@dreamerbird/core/types/public'
import StudioBundle from './StudioBundle'
import {notify} from './notify'
import type CoreBundle from '@dreamerbird/core/CoreBundle'

const globalVariableNames: GlobalVariableNames = {
  StudioBundle: '__TheatreJS_StudioBundle',
  coreBundle: '__TheatreJS_CoreBundle',
  notifications: '__TheatreJS_Notifications',
}

// Entry modules may access the registries before the host starts Studio.
export function registerStudio(): void {
  if (getStudio()) return
  const globalContext = availableBundleHost()
  const studio = new Studio()
  setStudio(studio)
  if (globalContext) registerStudioBundle(studio, globalContext)

  if (typeof window !== 'undefined') {
    ;(window as $FixMe)[globalVariableNames.notifications] = {notify}
  }
}

function availableBundleHost() {
  if (
    typeof window == 'undefined' &&
    global.__THEATREJS__FORCE_CONNECT_CORE_AND_STUDIO !== true
  )
    return

  const globalContext = typeof window !== 'undefined' ? window : global

  const existingStudioBundle = (globalContext as $FixMe)[
    globalVariableNames.StudioBundle
  ]

  if (typeof existingStudioBundle !== 'undefined') {
    if (
      typeof existingStudioBundle === 'object' &&
      existingStudioBundle &&
      typeof existingStudioBundle.version === 'string'
    ) {
      throw new Error(
        `It seems that the module '@dreamerbird/studio' is loaded more than once. This could have two possible causes:\n` +
          `1. You might have two separate versions of Theatre.js in node_modules.\n` +
          `2. Or this might be a bundling misconfiguration, in case you're using a bundler like Webpack/ESBuild/Rollup.\n\n` +
          `Note that it **is okay** to import '@dreamerbird/studio' multiple times. But those imports should point to the same module.`,
      )
    } else {
      throw new Error(
        `The variable window.${globalVariableNames.StudioBundle} seems to be already set by a module other than @dreamerbird/core.`,
      )
    }
  }

  return globalContext
}

function registerStudioBundle(
  studio: Studio,
  globalContext: typeof global | Window,
) {
  const studioBundle = new StudioBundle(studio)

  // @ts-ignore ignore
  globalContext[globalVariableNames.StudioBundle] = studioBundle

  const possibleCoreBundle: undefined | CoreBundle =
    // @ts-ignore ignore
    globalContext[globalVariableNames.coreBundle]

  if (
    possibleCoreBundle &&
    possibleCoreBundle !== null &&
    possibleCoreBundle.type === 'Theatre_CoreBundle'
  ) {
    studioBundle.registerCoreBundle(possibleCoreBundle)
  }
}
