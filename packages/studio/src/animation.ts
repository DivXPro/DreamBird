import theatre, {initState} from '@dreamerbird/core'
import type {InitOpts} from '@dreamerbird/core'
import {registerStudio} from './registration'

/** Start the shared editor without loading any 3D tools or scene assets. */
export async function startStudio(
  options: Omit<InitOpts, 'studio'> = {},
): Promise<void> {
  const desired: InitOpts = {...options, studio: true}
  if (initState.called) {
    const host = await initState.optsDeferred.promise
    if (!host?.studio) {
      throw new Error(
        'Studio cannot attach to Core initialized without studio: true',
      )
    }
    if (
      desired.usePersistentStorage === false &&
      (host.usePersistentStorage !== false ||
        host.serverUrl !== desired.serverUrl)
    ) {
      throw new Error(
        '[studio] 宿主管理场景状态需要 theatre.init({studio: true, usePersistentStorage: false})，且不能配置 serverUrl',
      )
    }
    if (
      host.serverUrl !== desired.serverUrl ||
      host.usePersistentStorage !== desired.usePersistentStorage
    ) {
      console.warn('[studio] 宿主配置与请求不一致，以先到的初始化为准。')
    }
  } else {
    await theatre.init(desired)
  }
  registerStudio()
}
