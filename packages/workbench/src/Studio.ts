import Scrub from '@dreamerbird/workbench/Scrub'
import UI from '@dreamerbird/workbench/UI/UI'
import type {Pointer, Ticker} from '@dreamerbird/dataverse'
import {Atom, PointerProxy, pointerToPrism} from '@dreamerbird/dataverse'
import type {
  CommitOrDiscardOrRecapture,
  ITransactionPrivateApi,
} from './StudioStore/StudioStore'
import StudioStore from './StudioStore/StudioStore'
import type {
  IExtension,
  IWorkbench,
  IWorkspaceButtonConfig,
  PaneClassDefinition,
  InitOpts,
  WorkbenchLogo,
  WorkbenchPanelVisibility,
} from '@dreamerbird/core/types/public'
import TheatreStudio from './TheatreStudio'
import {nanoid} from 'nanoid/non-secure'
import type Project from '@dreamerbird/core/projects/Project'
import type {CoreBits} from '@dreamerbird/core/CoreBundle'
import SimpleCache from '@dreamerbird/utils/SimpleCache'
import type {IProject, ISheet, ProjectId} from '@dreamerbird/core'
import PaneManager from './PaneManager'
import type * as _coreExports from '@dreamerbird/core/coreExports'
import type {
  OnDiskState,
  ProjectEphemeralState,
} from '@dreamerbird/core/types/private/core'
import type {StudioState} from '@dreamerbird/core/types/private'
import type {Deferred} from '@dreamerbird/utils/defer'
import {defer} from '@dreamerbird/utils/defer'
import {DEFAULT_PERSISTENCE_KEY, sanitizeOpts} from './sanitizeOpts'
import shallowEqual from 'shallowequal'
import {
  registerFallback,
  registerMessages,
  setLanguage,
} from '@dreamerbird/workbench/i18n'
import {createStore} from './IDBStorage'
import {getAllPossibleAssetIDs} from '@dreamerbird/workbench/utils/assets'
import {notify} from './notify'
import type {RafDriverPrivateAPI} from '@dreamerbird/core/rafDrivers'
import {persistAtom} from '@dreamerbird/utils/persistAtom'
import produce from 'immer'
import Storno from './Storno/Storno'
import Auth from './Auth'
import type {$IntentionalAny} from '@dreamerbird/core/types/public'
import AppLink from './SyncStore/AppLink'
import SyncServerLink from './SyncStore/SyncServerLink'
import {wireDirectSyncServerLink} from './SyncStore/wireDirectSyncServerLink'
import {isDirectSyncServerUrl} from './SyncStore/syncServerUrl'
import type {TrpcClientWrapped} from './SyncStore/utils'
import {wrapTrpcClientWithAuth} from './SyncStore/utils'

export type CoreExports = typeof _coreExports

const STUDIO_NOT_INITIALIZED_MESSAGE =
  'Start the workspace with createWorkbench() or useWorkbench() from @dreamerbird/workbench. For animation-only projects, call startWorkbench() from @dreamerbird/workbench/animation.'

const STUDIO_INITIALIZED_LATE_MSG =
  'Start Studio before creating projects so their sequences can play as soon as the editor is ready.'

export type StudioOpts = {
  /**
   * The url of the cloud backend (app + sync server). When `undefined` (the
   * default), the studio runs fully offline: no AppLink/SyncServerLink/Auth
   * is constructed and no network requests are made.
   */
  serverUrl?: string
  persistenceKey: string
  usePersistentStorage: boolean
  rafDriver: RafDriverPrivateAPI
  workspaceButton?: IWorkspaceButtonConfig
}

export class Studio {
  readonly ui: UI
  // this._uiInitDeferred.promise will resolve once this._ui is set

  readonly publicApi: IWorkbench
  readonly address: {studioId: string}
  readonly _projectsProxy: PointerProxy<Record<ProjectId, Project>> =
    new PointerProxy(new Atom({}).pointer)

  readonly projectsP: Pointer<Record<ProjectId, Project>> =
    this._projectsProxy.pointer

  readonly _store: StudioStore
  /**
   * Only set when a `serverUrl` is provided (i.e. cloud sync is enabled).
   * `undefined` in the default offline mode.
   */
  auth: Auth | undefined
  private readonly _storno = new Storno()

  private _corePrivateApi: CoreBits['privateAPI'] | undefined

  private readonly _cache = new SimpleCache()
  readonly paneManager: PaneManager

  /**
   * An atom holding the exports of '\@dreamerbird/core'. Will be undefined if '\@dreamerbird/core' is never imported
   */
  private _coreAtom = new Atom<{core?: CoreExports}>({})

  readonly ephemeralAtom = new Atom<{
    // reflects the value of _initializedDeferred.promise. Since it's in an atom, it can be accessed via a pointer
    initialized: boolean
    // internal signal: set to 'degraded' when persistence (IndexedDB) is
    // unavailable and the studio falls back to in-memory-only editing
    persistenceStatus: 'ok' | 'degraded'
    // internal signal: connection state of the direct-ws sync link. Only set in
    // direct self-host mode; always 'connected' otherwise (local/offline).
    connectionStatus: 'connected' | 'reconnecting'
    // UI config for the global toolbar's workspace button, sanitized from
    // InitOpts.workspaceButton at initialize() time. Undefined = default look.
    workspaceButton?: IWorkspaceButtonConfig
    toolbarLogo?: WorkbenchLogo
    // LeftStrip(logo + 工作区按钮)显隐槽:ui.setLeftStripHidden 写入,
    // LeftStrip 组件订阅;undefined/false = 显示
    leftStripHidden?: boolean
    hiddenPanels?: WorkbenchPanelVisibility
    coreByProject: {[projectId in string]: ProjectEphemeralState}
    extensions: {
      byId: {[extensionId in string]?: IExtension}
      paneClasses: {
        [paneClassName in string]?: {
          extensionId: string
          classDefinition: PaneClassDefinition
        }
      }
    }
  }>({
    initialized: false,
    persistenceStatus: 'ok',
    connectionStatus: 'connected',
    coreByProject: {},
    extensions: {
      byId: {},
      paneClasses: {},
    },
  })

  readonly ahistoricAtom = new Atom<{}>({})
  /**
   * Tracks receipt of the Core initialization options.
   */
  private _initializeFnCalled = false
  /**
   * Tracks whether the startup warning has been shown.
   */
  private _didWarnAboutNotInitializing = false

  /**
   * This will be set as soon as `@dreamerbird/core` registers itself on `@dreamerbird/workbench`
   */
  private _coreBits: CoreBits | undefined

  private _optsDeferred: Deferred<StudioOpts>

  private readonly _initializedPromise: Promise<void>

  readonly _rawLinks: {
    app: Promise<AppLink | null>
    syncServer: Promise<SyncServerLink | null>
  }

  /**
   * Only set when a `serverUrl` is provided (i.e. cloud sync is enabled).
   * `undefined` in the default offline mode.
   */
  authedLinks:
    | {
        app: TrpcClientWrapped<AppLink['api']>
        syncServer: TrpcClientWrapped<SyncServerLink['api']>
      }
    | undefined

  /**
   * Teardown for the direct-ws connection-state subscription, set when a
   * `ws://`/`wss://` serverUrl is wired (see the constructor). Kept instead of
   * discarded so the 1s poll in SyncServerLink can be stopped on teardown.
   */
  private _disconnectDirectSyncServerLink: (() => void) | undefined

  get ticker(): Ticker {
    if (!this._rafDriver) {
      throw new Error('`studio.ticker` was read before Studio was initialized.')
    }
    return this._rafDriver.ticker
  }

  private _rafDriver: RafDriverPrivateAPI | undefined

  get atomP(): Pointer<StudioState> {
    return this._store.atomP
  }

  get _optsPromise() {
    return this._optsDeferred.promise
  }

  constructor() {
    this.address = {studioId: nanoid(10)}
    this._optsDeferred = defer()

    const syncServerLinkDeferred = defer<SyncServerLink | null>()
    const syncServerLink = syncServerLinkDeferred.promise
    // Direct-ws mode (`ws://`/`wss://` serverUrl) never needs the app: the
    // serverUrl IS the sync-server address. AppLink is only built for the
    // app-backed path.
    const appLink = this._optsPromise.then(({serverUrl}): AppLink | null =>
      typeof window === 'undefined' ||
      serverUrl === undefined ||
      isDirectSyncServerUrl(serverUrl)
        ? null
        : new AppLink(serverUrl),
    )

    if (typeof window !== 'undefined') {
      void this._optsPromise.then(({serverUrl}) => {
        if (serverUrl === undefined) {
          syncServerLinkDeferred.resolve(null)
          return
        }
        if (isDirectSyncServerUrl(serverUrl)) {
          syncServerLinkDeferred.resolve(new SyncServerLink(serverUrl))
          return
        }
        // app-backed: the app resolves the sync-server ws url. appLink is
        // non-null here (serverUrl is defined and not a ws url).
        void appLink
          .then((link) => {
            return link!.api.syncServerUrl.query().then((url) => {
              syncServerLinkDeferred.resolve(new SyncServerLink(url))
            })
          })
          .catch((err) => {
            syncServerLinkDeferred.reject(err)
            console.error(err)
          })
      })
    } else {
      syncServerLinkDeferred.resolve(null)
    }

    this._rawLinks = {app: appLink, syncServer: syncServerLink}

    if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'test') {
      // Auth and the authed tRPC links only make sense when a cloud backend is
      // configured. In the default offline mode (`serverUrl === undefined`) we
      // skip constructing them entirely, so no network activity can occur.
      void this._optsPromise.then((opts) => {
        if (opts.serverUrl === undefined) return
        if (isDirectSyncServerUrl(opts.serverUrl)) {
          // Direct-ws self-host: no Auth, no auth wrapper. The server runs with
          // AUTH_DISABLED and ignores tokens, so authedLinks.syncServer is the
          // bare sync-server client. `app` is meaningless here.
          void this._rawLinks.syncServer.then((link) => {
            if (!link) return
            this._disconnectDirectSyncServerLink = wireDirectSyncServerLink(
              this,
              link,
            )
          })
          return
        }
        const auth = new Auth(this)
        this.auth = auth
        this.authedLinks = {
          syncServer: wrapTrpcClientWithAuth(
            this._rawLinks.syncServer.then((s) => s!.api),
            (fn: any, args: any[], path): any => {
              return auth.wrapTrpcProcedureWithAuth(
                fn,
                args as $IntentionalAny,
                path,
              )
            },
          ),

          app: wrapTrpcClientWithAuth(
            this._rawLinks.app.then((s) => s!.api),
            (fn: any, args: any[], path): any =>
              auth.wrapTrpcProcedureWithAuth(fn, args as $IntentionalAny, path),
          ),
        }
      })
    }

    this._store = new StudioStore(this, {
      onPersistenceStatusChange: (status) => {
        this.ephemeralAtom.setByPointer((p) => p.persistenceStatus, status)
      },
    })
    this.publicApi = new TheatreStudio(this)

    this.ui = new UI(this)

    this._attachToIncomingProjects()
    this.paneManager = new PaneManager(this)

    // check whether Core has supplied initialization options, but only if we're in the browser
    if (typeof window !== 'undefined') {
      setTimeout(() => {
        if (!this._initializeFnCalled) {
          console.error(STUDIO_NOT_INITIALIZED_MESSAGE)
          this._didWarnAboutNotInitializing = true
        }
      }, 100)
    }

    this._initializedPromise = this._init()

    this._initializedPromise.catch((reason) => {
      console.error(reason)
      return Promise.reject(reason)
    })
  }

  async _init() {
    const storeOpts = await this._optsDeferred.promise

    const ahistoricAtomInitializedD = defer<void>()
    if (storeOpts.usePersistentStorage) {
      persistAtom(
        this.ahistoricAtom,
        this.ahistoricAtom.pointer,
        () => {
          ahistoricAtomInitializedD.resolve()
        },
        'theatrejs-studio-ahistoric',
      )
    } else {
      ahistoricAtomInitializedD.resolve()
    }

    this._rafDriver = storeOpts.rafDriver

    if (process.env.NODE_ENV !== 'test' && typeof window !== 'undefined') {
      await this.ui.ready
    }

    await ahistoricAtomInitializedD.promise

    // Wait for the saaz front to finish restoring persisted state before the
    // studio is considered initialized. Otherwise a project attached right
    // after `studio.initialized` resolves (Project.attachToStudio →
    // initialiseProjectState, which reads the store after a single `delay(0)`)
    // could read the pre-restore empty snapshot and clobber the restored
    // project back to empty.
    await this._store.ready

    this.ephemeralAtom.setByPointer((p) => p.initialized, true)

    if (process.env.NODE_ENV !== 'test') {
      this.ui.render()
    }
  }

  async initialize(opts?: InitOpts) {
    if (!this._coreBits) {
      throw new Error(
        'Studio has no Core connection. Start the editor through createWorkbench() or startWorkbench().',
      )
    }

    if (this._initializeFnCalled) {
      return this._initializedPromise
    }
    this._initializeFnCalled = true

    if (this._didWarnAboutNotInitializing) {
      console.warn(STUDIO_INITIALIZED_LATE_MSG)
    }

    if (this._optsDeferred.status === 'pending') {
      const sanitizedOpts = sanitizeOpts(opts, this._coreBits)
      this._optsDeferred.resolve(sanitizedOpts)
      // workspaceButton 配置同步进 ephemeralAtom,UI 组件用 useVal 订阅
      this.ephemeralAtom.setByPointer(
        (p) => p.workspaceButton,
        sanitizedOpts.workspaceButton,
      )
    }

    return this._initializedPromise
  }

  get initialized(): Promise<void> {
    return this._initializedPromise
  }

  get initializedP(): Pointer<boolean> {
    return this.ephemeralAtom.pointer.initialized
  }

  _attachToIncomingProjects() {
    const projectsD = pointerToPrism(this.projectsP)

    const attachToProjects = (projects: Record<string, Project>) => {
      for (const project of Object.values(projects)) {
        if (!project.isAttachedToStudio) {
          project.attachToStudio(this)
        }
      }
    }
    projectsD.onStale(() => {
      attachToProjects(projectsD.getValue())
    })
    attachToProjects(projectsD.getValue())
  }

  setCoreBits(coreBits: CoreBits) {
    this._coreBits = coreBits
    this._corePrivateApi = coreBits.privateAPI
    this._coreAtom.setByPointer((p) => p.core, coreBits.coreExports)
    this._setProjectsP(coreBits.projectsP)
  }

  private _setProjectsP(projectsP: Pointer<Record<ProjectId, Project>>) {
    this._projectsProxy.setPointer(projectsP)
  }

  scrub() {
    return new Scrub(this)
  }

  tempTransaction(
    fn: (api: ITransactionPrivateApi) => void,
    existingTransaction: CommitOrDiscardOrRecapture | undefined = undefined,
  ): CommitOrDiscardOrRecapture {
    return this._store.tempTransaction(fn, existingTransaction)
  }

  transaction(
    fn: (api: ITransactionPrivateApi) => void,
    undoable: boolean = true,
  ): unknown {
    return this._store.transaction(fn, undoable)
  }

  releaseProject(projectId: ProjectId): void {
    this._store.releaseProject(projectId)
    this.ephemeralAtom.reduceByPointer(
      (p) => p.coreByProject,
      (projects) => {
        const next = {...projects}
        delete next[projectId]
        return next
      },
    )
  }

  get corePrivateAPI() {
    return this._corePrivateApi
  }

  get core() {
    return this._coreAtom.get().core
  }

  get coreP() {
    return this._coreAtom.pointer.core
  }

  extend(extension: IExtension, opts?: {reconfigure?: boolean}) {
    if (!extension || typeof extension !== 'object') {
      throw new Error(`Extensions must be JS objects`)
    }

    if (typeof extension.id !== 'string') {
      throw new Error(`extension.id must be a string`)
    }

    const reconfigure = opts?.reconfigure === true

    const extensionId = extension.id

    // i18n 扩展:注册词条/回退链先行于语言指定(语言匹配依赖词典);
    // 显式 language 是最高优先级,但不写用户持久化偏好
    if (extension.i18n) {
      const {messages, language, fallbacks} = extension.i18n
      for (const [lang, dict] of Object.entries(messages ?? {})) {
        registerMessages(lang, dict)
      }
      for (const [from, to] of Object.entries(fallbacks ?? {})) {
        registerFallback(from, to)
      }
      if (language) setLanguage(language, {explicit: true})
    }

    const prevExtension = this.ephemeralAtom.get().extensions.byId[extensionId]
    if (prevExtension) {
      if (reconfigure) {
      } else {
        if (
          extension === prevExtension ||
          shallowEqual(extension, prevExtension)
        ) {
          // probably running studio.extend() several times because of hot reload.
          // as long as it's the same extension, we can safely ignore.
          return
        }
        throw new Error(
          `Extension id "${extension.id}" is already defined. If you mean to re-configure the extension, do it like this: studio.extend(extension, {reconfigure: true})})`,
        )
      }
    }

    this.ephemeralAtom.reduceByPointer(
      (p) => p.extensions,
      (extensions) => {
        return produce(extensions, (draft) => {
          draft.byId[extension.id] = extension

          const allPaneClasses = draft.paneClasses

          if (reconfigure && prevExtension) {
            // remove all pane classes that were set by the previous version of the extension
            prevExtension.panes?.forEach((classDefinition) => {
              delete allPaneClasses[classDefinition.class]
            })
          }

          // if the extension defines pane classes, add them to the list of all pane classes
          extension.panes?.forEach((classDefinition) => {
            if (typeof classDefinition.class !== 'string') {
              throw new Error(`pane.class must be a string`)
            }

            if (classDefinition.class.length < 3) {
              throw new Error(
                `pane.class should be a string with 3 or more characters`,
              )
            }

            const existing = allPaneClasses[classDefinition.class]
            if (existing) {
              if (reconfigure && existing.extensionId === extension.id) {
                // well this should never happen because we already deleted the pane class above
                console.warn(
                  `Pane class "${classDefinition.class}" already exists. This is a bug in Theatre.js. Please report it at https://github.com/theatre-js/theatre/issues/new`,
                )
              } else {
                throw new Error(
                  `Pane class "${classDefinition.class}" already exists and is supplied by extension ${existing}`,
                )
              }
            }

            allPaneClasses[classDefinition.class] = {
              extensionId: extension.id,
              classDefinition: classDefinition,
            }
          })
        })
      },
    )
  }

  getWorkbenchProject(core: CoreExports): IProject {
    // The internal project ID is a persistence key shared with previous releases.
    return this._cache.get('getWorkbenchProject', () =>
      core.getProject('Studio'),
    )
  }

  getExtensionSheet(extensionId: string, core: CoreExports): ISheet {
    return this._cache.get('extensionSheet-' + extensionId, () =>
      this.getWorkbenchProject(core)!.sheet('Extension ' + extensionId),
    )
  }

  undo() {
    this._store.undo()
  }

  redo() {
    this._store.redo()
  }

  createContentOfSaveFile(projectId: string): OnDiskState {
    return this._store.createContentOfSaveFile(projectId as ProjectId)
  }

  /** A function that returns a promise to an object containing asset storage methods for a project to be used by studio. */
  async createAssetStorage(project: Project, baseUrl?: string) {
    if (project.config.assets?.storage) return project.config.assets.storage

    // in SSR we bail out and return a dummy asset manager
    if (typeof window === 'undefined') {
      return {
        getAssetUrl: () => '',
        createAsset: () => Promise.resolve(null),
      }
    }

    if (!(await this._optsPromise).usePersistentStorage) {
      return {
        getAssetUrl: (assetId: string) => `${baseUrl ?? ''}/${assetId}`,
        createAsset: async () => {
          notify.error(
            'Failed to save asset',
            'Configure project.assets.storage to upload project assets.',
          )
          return null
        },
      }
    }

    // Check for support.
    if (!('indexedDB' in window)) {
      if (process.env.NODE_ENV !== 'test')
        console.log("This browser doesn't support IndexedDB.")

      return {
        getAssetUrl: (assetId: string) => {
          throw new Error(
            `IndexedDB is required by the default asset manager, but it's not supported by this browser. To use assets, please provide your own asset manager to the project config.`,
          )
        },
        createAsset: (asset: Blob) => {
          throw new Error(
            `IndexedDB is required by the default asset manager, but it's not supported by this browser. To use assets, please provide your own asset manager to the project config.`,
          )
        },
      }
    }

    const idb = createStore(`${project.address.projectId}-assets`)

    // get all possible asset ids referenced by either static props or keyframes
    const possibleAssetIDs = getAllPossibleAssetIDs(project)

    // Clean up assets not referenced by the project. We can only do this at the start because otherwise
    // we'd break undo/redo.
    const idbKeys = await idb.keys<string>()
    await Promise.all(
      idbKeys.map(async (key) => {
        if (!possibleAssetIDs.includes(key)) {
          await idb.del(key)
        }
      }),
    )

    // Clean up idb entries exported to disk
    await Promise.all(
      idbKeys.map(async (key) => {
        const assetUrl = `${baseUrl}/${key}`

        try {
          const response = await fetch(assetUrl, {method: 'HEAD'})
          if (response.ok) {
            await idb.del(key)
          }
        } catch (e) {
          notify.error(
            'Failed to access assets',
            `Failed to access assets at ${
              project.config.assets?.baseUrl ?? '/'
            }. This is likely due to a CORS issue.`,
          )
        }
      }),
    )

    // A map for caching the assets outside of the db. We also need this to be able to retrieve idb asset urls synchronously.
    const assetsMap = new Map(await idb.entries<string, Blob>())

    // A map for caching the object urls created from idb assets.
    const urlCache = new Map<Blob, string>()

    /** Gets idb aset url from asset blob */
    const getUrlForAsset = (asset: Blob) => {
      if (urlCache.has(asset)) {
        return urlCache.get(asset)!
      } else {
        const url = URL.createObjectURL(asset)
        urlCache.set(asset, url)
        return url
      }
    }

    /** Gets idb asset url from id */
    const getUrlForId = (assetId: string) => {
      const asset = assetsMap.get(assetId)
      if (!asset) {
        throw new Error(`Asset with id ${assetId} not found`)
      }
      return getUrlForAsset(asset)
    }

    return {
      getAssetUrl: (assetId: string) => {
        return assetsMap.has(assetId)
          ? getUrlForId(assetId)
          : `${baseUrl}/${assetId}`
      },
      createAsset: async (asset: File) => {
        const existingIDs = getAllPossibleAssetIDs(project)

        let sameSame = false

        if (existingIDs.includes(asset.name)) {
          let existingAsset: Blob | undefined
          try {
            existingAsset =
              assetsMap.get(asset.name) ??
              (await fetch(`${baseUrl}/${asset.name}`).then((r) =>
                r.ok ? r.blob() : undefined,
              ))
          } catch (e) {
            notify.error(
              'Failed to access assets',
              `Failed to access assets at ${
                project.config.assets?.baseUrl ?? '/'
              }. This is likely due to a CORS issue.`,
            )

            return Promise.resolve(null)
          }

          if (existingAsset) {
            const blobCompare = (await import('blob-compare')).default

            // @ts-ignore
            sameSame = await blobCompare.isEqual(asset, existingAsset)

            // if same same, we do nothing
            if (sameSame) {
              return asset.name
              // if different, we ask the user to pls rename
            } else {
              /** Initiates rename using a dialog. Returns a boolean indicating if the rename was succesful. */
              const renameAsset = (text: string): boolean => {
                const newAssetName = prompt(text, asset.name)

                if (newAssetName === null) {
                  // asset creation canceled
                  return false
                } else if (newAssetName === '') {
                  return renameAsset(
                    'Asset name cannot be empty. Please choose a different file name for this asset.',
                  )
                } else if (existingIDs.includes(newAssetName)) {
                  console.log(existingIDs)
                  return renameAsset(
                    'An asset with this name already exists. Please choose a different file name for this asset.',
                  )
                }

                // rename asset
                asset = new File([asset], newAssetName, {type: asset.type})
                return true
              }

              // rename asset returns false if the user cancels the rename
              const success = renameAsset(
                'An asset with this name already exists. Please choose a different file name for this asset.',
              )

              if (!success) {
                return null
              }
            }
          }
        }

        assetsMap.set(asset.name, asset)
        await idb.set(asset.name, asset)
        return asset.name
      },
    }
  }

  clearPersistentStorage(persistenceKey = DEFAULT_PERSISTENCE_KEY) {
    this._store.clearPersistentStorage(persistenceKey)
  }
}
