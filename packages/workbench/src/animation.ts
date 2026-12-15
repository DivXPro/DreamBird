import theatre, {initState} from '@dreamerbird/core'
import type {InitOpts} from '@dreamerbird/core'
import {registerStudio} from './registration'

/** Start the shared editor without loading any 3D tools or scene assets. */
export async function startWorkbench(
  options: Omit<InitOpts, 'workbench'> = {},
): Promise<void> {
  const desired: InitOpts = {...options, workbench: true}
  if (initState.called) {
    const host = await initState.optsDeferred.promise
    if (!host?.workbench) {
      throw new Error(
        'Workbench cannot attach to Core initialized without workbench: true',
      )
    }
    if (
      desired.usePersistentStorage === false &&
      (host.usePersistentStorage !== false ||
        host.serverUrl !== desired.serverUrl)
    ) {
      throw new Error(
        '[studio] 宿主管理场景状态需要 theatre.init({workbench: true, usePersistentStorage: false})，且不能配置 serverUrl',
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
