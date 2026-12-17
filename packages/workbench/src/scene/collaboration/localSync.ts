import type {SceneSyncAdapter} from '../sceneSync'
import {
  SceneCommitRejectedError,
  SceneRevisionConflictError,
} from '../sceneSync'
import type {
  CommitResult,
  HistoryEntry,
  LocalAuthorityOptions,
} from './transactions'
import type {SceneObserver} from './workspace'
import {createSceneWorkspace} from './workspace'

type SnapshotOperation = {content: unknown}
export type LocalScenePersist = NonNullable<
  LocalAuthorityOptions<unknown, SnapshotOperation>['persist']
>

export interface LocalSceneSync {
  adapter: SceneSyncAdapter
  openObserver(actorId: string): SceneObserver<unknown>
  history(): HistoryEntry<unknown, SnapshotOperation>[]
  receipt(commitId: string): CommitResult | undefined
  dispose(): void
}

// Workbench can leave optional fields set to undefined. Match a JSON save
// before comparing retry payloads, without silently replacing bad data with null.
export function projectSnapshot(content: unknown): unknown {
  try {
    const text = JSON.stringify(content, function (_, value: unknown) {
      if (
        (typeof value === 'number' && !Number.isFinite(value)) ||
        (value === undefined && Array.isArray(this)) ||
        typeof value === 'function' ||
        typeof value === 'symbol' ||
        (value !== null &&
          typeof value === 'object' &&
          !Array.isArray(value) &&
          Object.prototype.toString.call(value) !== '[object Object]')
      )
        throw new TypeError()
      return value
    })
    return JSON.parse(text)
  } catch {
    throw new SceneCommitRejectedError('invalid-scene-snapshot')
  }
}

/**
 * Give the adapter only to the trusted Workbench editor. It replaces the
 * entire project from committed saves. Other participants get observers.
 * Revisions and receipts belong to this workspace's lifetime.
 */
export function createLocalSceneSync(
  initial: unknown,
  actorId: string,
  persist?: LocalScenePersist,
): LocalSceneSync {
  const workspace = createSceneWorkspace<unknown, SnapshotOperation>({
    initial: initial === undefined ? undefined : projectSnapshot(initial),
    persist,
    apply: (_, {content}) => ({
      state: content,
      reads: ['scene'],
      writes: ['scene'],
    }),
  })
  const editor = workspace.openSession({actorId})
  const adapter: SceneSyncAdapter = {
    async load() {
      const {state, revision} = editor.snapshot()
      return {content: state, revision: String(revision)}
    },
    async commit({content, commitId, baseRevision}) {
      // A local workspace always has an initial snapshot, even at revision 0.
      const revision = Number(baseRevision)
      if (
        !Number.isSafeInteger(revision) ||
        revision < 0 ||
        String(revision) !== baseRevision
      ) {
        throw new SceneRevisionConflictError(
          String(workspace.snapshot().revision),
        )
      }
      const result = await editor.commit({
        commitId,
        baseRevision: revision,
        operation: {content: projectSnapshot(content)},
      })
      switch (result.status) {
        case 'COMMITTED':
          return {revision: String(result.revision)}
        case 'CONFLICT':
          throw new SceneRevisionConflictError(
            String(workspace.snapshot().revision),
          )
        case 'UNKNOWN':
          // loadSceneSyncState retries unconfirmed writes with the original ID.
          throw new Error(result.reason)
        default:
          throw new SceneCommitRejectedError(result.reason)
      }
    },
  }
  return {
    adapter,
    openObserver: (id) => workspace.openObserver(id),
    history: () => workspace.history(),
    receipt: (id) => editor.receipt(id),
    dispose: () => workspace.dispose(),
  }
}
