// import type {Studio} from '@dreamerbird/workbench/Studio'
import projectsSingleton from './projects/projectsSingleton'
import {privateAPI} from './privateAPIs'
import * as coreExports from './coreExports'
import {getCoreRafDriver} from './coreTicker'
import type {IWorkbenchInternal} from '@dreamerbird/core/types/public'
import {env} from './env'

type Studio = IWorkbenchInternal

export type CoreBits = {
  projectsP: typeof projectsSingleton.atom.pointer.projects
  privateAPI: typeof privateAPI
  coreExports: typeof coreExports
  getCoreRafDriver: typeof getCoreRafDriver
}

export default class CoreBundle {
  private _studio: Studio | undefined = undefined
  constructor(private _opts: {onAttach: (studio: Studio) => void}) {}

  get type(): 'Theatre_CoreBundle' {
    return 'Theatre_CoreBundle'
  }

  get version() {
    return env.THEATRE_VERSION
  }

  getBitsForStudio(studio: Studio, callback: (bits: CoreBits) => void) {
    if (this._studio) {
      throw new Error(
        `@dreamerbird/core is already attached to @dreamerbird/workbench`,
      )
    }
    this._studio = studio
    const bits: CoreBits = {
      projectsP: projectsSingleton.atom.pointer.projects,
      privateAPI: privateAPI,
      coreExports,
      getCoreRafDriver,
    }

    callback(bits)
    this._opts.onAttach(studio)
  }
}
