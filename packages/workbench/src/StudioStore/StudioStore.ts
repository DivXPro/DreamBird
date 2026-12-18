import type {
  StudioAhistoricState,
  StudioEphemeralState,
  StudioHistoricState,
  StudioState,
} from '@dreamerbird/core/types/private'
import type {
  $FixMe,
  $IntentionalAny,
  VoidFn,
} from '@dreamerbird/core/types/public'
import {Atom} from '@dreamerbird/dataverse'
import type {Pointer} from '@dreamerbird/dataverse'
import type {Draft} from 'immer'
import isEqual from 'lodash-es/isEqual'
import type {OnDiskState} from '@dreamerbird/core/types/private'
import * as Saaz from '@dreamerbird/saaz'
import type {ProjectId} from '@dreamerbird/core/types/public'
import {schema} from '@dreamerbird/sync-server/state/schema'
import type {
  IInvokableDraftEditors,
  IStateEditors,
  StateEditorsAPI,
} from '@dreamerbird/sync-server/state/schema'
import createTransactionPrivateApi from './createTransactionPrivateApi'
import {generateDiskStateRevision} from './generateDiskStateRevision'
import {deriveSaazNames} from './saazNames'
import {clearPersistentStorageFor} from './clearPersistentStorage'
import {SaazBack} from '@dreamerbird/saaz'
import type {Studio} from '@dreamerbird/workbench/Studio'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'

export type Drafts = {
  historic: Draft<StudioHistoricState>
  ahistoric: Draft<StudioAhistoricState>
  ephemeral: Draft<StudioEphemeralState>
}

export interface ITransactionPrivateApi {
  set<T>(pointer: Pointer<T>, value: T): void
  unset<T>(pointer: Pointer<T>): void
  stateEditors: IInvokableDraftEditors
}

export type CommitOrDiscardOrRecapture = {
  commit: (undoable?: boolean) => void
  discard: VoidFn
  recapture: (fn: (api: ITransactionPrivateApi) => void) => void
  reset: VoidFn
}

export default class StudioStore {
  private readonly _atom: Atom<StudioState>
  readonly atomP: Pointer<StudioState>
  private readonly _applyingProjectState = new Map<ProjectId, OnDiskState>()

  private _saaz: Saaz.SaazFront<
    {$schemaVersion: number},
    IStateEditors,
    StateEditorsAPI,
    StudioState
  >

  constructor(
    readonly studio: Studio,
    opts?: {
      /**
       * Called when persistence fails (e.g. IndexedDB is unavailable). The
       * studio degrades to in-memory-only and surfaces this to the user.
       */
      onPersistenceStatusChange?: (status: 'ok' | 'degraded') => void
    },
  ) {
    const optsPromise = this.studio._optsPromise

    const backend: Saaz.SaazBackInterface =
      typeof window === 'undefined'
        ? new SaazBack({
            storageAdapter: new Saaz.BackMemoryAdapter(),
            dbName: 'test',
            schema,
          })
        : Saaz.createDeferredBackend(
            optsPromise.then((opts) => {
              if (opts.serverUrl !== undefined) {
                return createTrpcBackend(Promise.resolve(opts.persistenceKey))
              }
              return new SaazBack({
                dbName: opts.persistenceKey,
                storageAdapter: opts.usePersistentStorage
                  ? new Saaz.BackIDBAdapter(
                      deriveSaazNames(opts.persistenceKey).backDbName,
                    )
                  : new Saaz.BackMemoryAdapter(),
                schema,
              })
            }),
          )

    const frontAdapter = optsPromise.then((opts) =>
      typeof window === 'undefined' ||
      process.env.NODE_ENV === 'test' ||
      !opts.usePersistentStorage
        ? new Saaz.FrontMemoryAdapter()
        : new Saaz.FrontIDBAdapter(
            deriveSaazNames(opts.persistenceKey).frontDbName,
          ),
    )

    const saaz = new Saaz.SaazFront({
      schema,
      dbName: 'studio',
      storageAdapter: {
        transaction: async (fn) => (await frontAdapter).transaction(fn),
        get: async (key, session) => (await frontAdapter).get(key, session),
        getList: async (key, session) =>
          (await frontAdapter).getList(key, session),
        close: async () => (await frontAdapter).close(),
      },
      backend,
      onStorageFailure: () => opts?.onPersistenceStatusChange?.('degraded'),
    })
    this._saaz = saaz as $IntentionalAny

    this._atom = new Atom({} as StudioState)
    this._atom.set(saaz.state.cell as $FixMe)

    saaz.subscribe((state) => {
      this._atom.set(state.cell as $IntentionalAny)
    })
    this.atomP = this._atom.pointer
  }

  /**
   * Resolves when the saaz front has finished restoring any persisted state
   * (from IndexedDB or the memory adapter). `Studio._init` awaits this before
   * marking the studio initialized, so that a project attached right after
   * `studio.initialized` resolves reads the restored snapshot instead of an
   * empty one (which would clobber the persisted project back to empty).
   */
  get ready(): Promise<unknown> {
    return this._saaz.ready
  }

  getState(): StudioState {
    return this._atom.get()
    // return this._reduxStore.getState()
  }

  /** 是否存在尚未 commit/discard 的临时事务（拖拽等编辑预览）。 */
  hasTemporaryChanges(): boolean {
    return this._saaz.tempTransactions.length > 0
  }

  getCommittedProjectState(projectId: ProjectId): OnDiskState | undefined {
    return this._saaz.committedState.cell.historic?.coreByProject[projectId]
  }

  private readonly sharedProjects = new Map<string, symbol>()
  private readonly projections = new Map<string, unknown>()

  // Only the connected client can authorize the exact snapshot handed to
  // applySceneState. Never use a global "applying" flag during notifications.
  protectProject(projectId: ProjectId) {
    const connection = Symbol()
    this.sharedProjects.set(projectId, connection)
    this.discardProjectHistory(projectId)
    return (state: unknown, apply: () => void) => {
      if (this.sharedProjects.get(projectId) !== connection)
        throw new Error('Shared project connection has been replaced')
      this.projections.set(projectId, state)
      try {
        apply()
      } finally {
        this.projections.delete(projectId)
      }
    }
  }

  private readonly validateWrites: NonNullable<
    Parameters<typeof this._saaz.tx>[3]
  > = (ops) => {
    if (!this.sharedProjects.size) return
    for (const {path} of ops) {
      const [area, section, key] = path
      if (area && area[1] !== 'historic') continue
      if (section && section[1] !== 'coreByProject') continue
      if (!key || this.sharedProjects.has(key[1]))
        throw new Error('Shared project changes require an authorized edit bus')
    }
  }

  private discardProjectHistory(projectId: ProjectId): void {
    this._saaz.discardHistoryMatching(([area, section, key, id], value) => {
      if (area !== 'historic') return false
      if (section === 'coreByProject') return key === projectId
      if (section === 'projects')
        return key === 'stateByProjectId' && id === projectId
      return (
        section === 'panels' &&
        key === 'outlinePanel' &&
        id === 'selection' &&
        Array.isArray(value) &&
        value.some((entry) => entry?.projectId === projectId)
      )
    })
  }

  releaseProject(projectId: ProjectId): void {
    const selection = this.getState().historic?.panels?.outlinePanel?.selection
    this.runTransaction(({stateEditors}) => {
      if (selection?.some((item) => item.projectId === projectId)) {
        stateEditors.studio.historic.panels.outline.selection.set(
          selection.filter((item) => item.projectId !== projectId),
        )
      }
      stateEditors.deleteProject({projectId})
    }, false)
    this.discardProjectHistory(projectId)
    this.sharedProjects.delete(projectId)
  }

  applyCommittedProjectState(projectId: ProjectId, state: OnDiskState): void {
    if (this.sharedProjects.has(projectId)) {
      if (
        !this.projections.has(projectId) ||
        this.projections.get(projectId) !== state
      )
        throw new Error('Shared snapshots require an authorized edit bus')
      this.projections.delete(projectId)
    }
    const previous = this._applyingProjectState.get(projectId)
    this._applyingProjectState.set(projectId, state)
    try {
      this.runTransaction(({stateEditors}) => {
        stateEditors.coreByProject.historic.setProjectState({projectId, state})
      }, false)
      this.discardProjectHistory(projectId)
    } finally {
      if (previous) this._applyingProjectState.set(projectId, previous)
      else this._applyingProjectState.delete(projectId)
    }
  }

  subscribeToProjectState(
    projectId: ProjectId,
    listener: (state: OnDiskState) => void,
    {includeExternalChanges = true}: {includeExternalChanges?: boolean} = {},
  ): () => void {
    let previous = this.getCommittedProjectState(projectId)
    return this._saaz.subscribe(
      ({cell}) => {
        const state = cell.historic?.coreByProject[projectId]
        const changed = state !== previous && !isEqual(state, previous)
        previous = state
        if (
          changed &&
          state &&
          (includeExternalChanges ||
            !isEqual(state, this._applyingProjectState.get(projectId)))
        ) {
          listener(state)
        }
      },
      {includeTemporaryChanges: false},
    )
  }

  clearPersistentStorage(persistenceKey: string): StudioState {
    void clearPersistentStorageFor(persistenceKey)
    return this.getState()
  }

  transaction(
    fn: (api: ITransactionPrivateApi) => void,
    undoable: boolean = true,
  ) {
    this.runTransaction(fn, undoable, this.validateWrites)
  }

  private runTransaction(
    fn: (api: ITransactionPrivateApi) => void,
    undoable: boolean,
    validateWrites?: typeof this.validateWrites,
  ) {
    this._saaz.tx(
      () => {},
      (draft) => {
        let running = true

        let ensureRunning = () => {
          if (!running) {
            throw new Error(
              `You seem to have called the transaction api after studio.transaction() has finished running`,
            )
          }
        }
        const transactionApi = createTransactionPrivateApi(ensureRunning, draft)
        const ret = fn(transactionApi)
        running = false
        return ret
      },
      undoable,
      validateWrites,
    )
    return
  }

  tempTransaction(
    fn: (api: ITransactionPrivateApi) => void,
    existingTransaction: CommitOrDiscardOrRecapture | undefined = undefined,
  ): CommitOrDiscardOrRecapture {
    if (existingTransaction) {
      existingTransaction.recapture(fn)
      return existingTransaction
    }

    const t = this._saaz.tempTx(
      () => {},
      (draft) => {
        let running = true

        let ensureRunning = () => {
          if (!running) {
            throw new Error(
              `You seem to have called the transaction api after studio.transaction() has finished running`,
            )
          }
        }
        const transactionApi = createTransactionPrivateApi(ensureRunning, draft)
        const ret = fn(transactionApi)
        running = false
        return ret
      },
      undefined,
      this.validateWrites,
    )

    return {
      commit: t.commit,
      discard: t.discard,
      reset: t.reset,
      recapture: (fn: (api: ITransactionPrivateApi) => void): void => {
        t.recapture(
          () => {},
          (draft) => {
            let running = true

            let ensureRunning = () => {
              if (!running) {
                throw new Error(
                  `You seem to have called the transaction api after studio.transaction() has finished running`,
                )
              }
            }
            const transactionApi = createTransactionPrivateApi(
              ensureRunning,
              draft,
            )
            const ret = fn(transactionApi)
            running = false
          },
        )
      },
    }
  }

  undo() {
    this._saaz.undo()
  }

  redo() {
    this._saaz.redo()
  }

  createContentOfSaveFile(projectId: ProjectId): OnDiskState {
    // `historic` may be missing if the saaz front has not finished restoring
    // persisted state yet (`_atom` is seeded with `{}` in the constructor).
    const protectedProject = this.sharedProjects.has(projectId)
    const projectState = protectedProject
      ? this.getCommittedProjectState(projectId)
      : this._atom.get().historic?.coreByProject[projectId]

    if (!projectState) {
      throw new Error(`Project ${projectId} has not been initialized.`)
    }

    if (protectedProject) return structuredClone(projectState)
    const revision = generateDiskStateRevision()

    // 读存档的副作用:不可撤销——否则每次导出/读取都往撤销栈顶压一条
    // 无视觉效果的 revisionHistory 条目,把真改动埋在下面
    this.tempTransaction(({stateEditors}) => {
      stateEditors.coreByProject.historic.revisionHistory.add({
        projectId,
        revision,
      })
    }).commit(false)

    return {
      ...projectState,
      revisionHistory: [revision, ...projectState.revisionHistory],
    }
  }

  // get appApi(): TrpcClientWrapped<AppLink['api']> {
  //   return this.auth.appApi
  // }

  // get syncServerApi(): TrpcClientWrapped<SyncServerLink['api']> {
  //   return this.auth.syncServerApi
  // }
}

function createTrpcBackend(
  dbNamePromise: Promise<string>,
): Saaz.SaazBackInterface {
  // This backend is only selected when a `serverUrl` is configured, in which
  // case the studio constructs `authedLinks`. Guard anyway so a programming
  // error fails loudly instead of with an obscure undefined access.
  const getSyncServerApi = () => {
    const links = getWorkbench().authedLinks
    if (!links) {
      throw new Error(
        'The sync-server backend requires studio.authedLinks, which only exist when a `serverUrl` is provided.',
      )
    }
    return links.syncServer
  }
  const applyUpdates: Saaz.SaazBackInterface['applyUpdates'] = async (opts) => {
    const syncServerApi = getSyncServerApi()
    const dbName = await dbNamePromise
    return await syncServerApi.projectState.saaz_applyUpdates.mutate({
      dbName,
      opts,
    })
  }

  const updatePresence: Saaz.SaazBackInterface['updatePresence'] = async (
    opts,
  ) => {
    const dbName = await dbNamePromise
    const syncServerApi = getSyncServerApi()

    return await syncServerApi.projectState.saaz_updatePresence.mutate({
      dbName,
      opts,
    })
  }

  const getUpdatesSinceClock: Saaz.SaazBackInterface['getUpdatesSinceClock'] =
    async (opts) => {
      const dbName = await dbNamePromise
      const syncServerApi = getSyncServerApi()

      return await syncServerApi.projectState.saaz_getUpdatesSinceClock.query({
        dbName,
        opts,
      })
    }

  const getLastIncorporatedPeerClock: Saaz.SaazBackInterface['getLastIncorporatedPeerClock'] =
    async (opts) => {
      const dbName = await dbNamePromise
      const syncServerApi = getSyncServerApi()

      return await syncServerApi.projectState.saaz_getLastIncorporatedPeerClock.query(
        {
          dbName,
          opts,
        },
      )
    }

  const closePeer: Saaz.SaazBackInterface['closePeer'] = async (opts) => {
    const dbName = await dbNamePromise
    const syncServerApi = getSyncServerApi()

    return await syncServerApi.projectState.saaz_closePeer.mutate({
      dbName,
      opts,
    })
  }

  const subscribe: Saaz.SaazBackInterface['subscribe'] = async (
    opts,
    onUpdate,
  ) => {
    const dbName = await dbNamePromise
    const syncServerApi = getSyncServerApi()

    const subscription = syncServerApi.projectState.saaz_subscribe.subscribe(
      {
        dbName,
        opts,
      },
      {
        onData(d) {
          onUpdate(d as $FixMe)
        },
      },
    )

    return subscription.unsubscribe
  }
  return {
    applyUpdates,
    getUpdatesSinceClock,
    subscribe,
    updatePresence,
    closePeer,
    getLastIncorporatedPeerClock,
  }
}
