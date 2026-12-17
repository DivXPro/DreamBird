import {canonical} from './transactions'
import {projectSnapshot} from './localSync'
import {parseDelegatedMove} from './delegatedPipe'
import {
  staticTargets,
  moveStaticTarget,
  type StaticPosition,
  type StaticTarget,
} from './staticMove'
import type {CommitResult, HistoryEntry, Receipt} from './transactions'
import {createSceneWorkspace, type SceneObserver} from './workspace'

type Intent = {uid: string; position: StaticPosition}
type Operation = {content: unknown} | Intent
type Entry = HistoryEntry<unknown, Operation>
type Ticket = {commitId: string; baseRevision: number}
type Editor = {
  isUserEditing(): boolean
  getCommittedSceneState(): unknown
  applySceneState(content: unknown): void
}
export interface LocalCoeditingOptions {
  initial: unknown
  actorId: string
  /** Optional slow preflight. Never reserve a writer or save here. */
  prepare?(request: Ticket & Intent): Promise<void>
  /** Single synchronous local transaction, including the receipt. */
  persist(entry: Entry): 'COMMITTED' | 'REJECTED'
  lookup(sessionId: string, commitId: string): Receipt | undefined
}
export interface DelegatedAgent
  extends Pick<SceneObserver, 'sessionId' | 'view' | 'subscribe' | 'close'> {
  observe(): {state: unknown; revision: number; targets: StaticTarget[]}
  capabilities(): readonly string[]
  move(request: Ticket & Intent): Promise<CommitResult>
  pipe(request: Ticket & {source: string; uid: string}): Promise<CommitResult>
  receipt(commitId: string): CommitResult | undefined
}
export interface LocalCoediting {
  state: {
    initialState: unknown
    throttleMs: number
    onStateChange(content: unknown): Promise<void>
  }
  openAgent(actorId: string, editor: Editor): DelegatedAgent
  needsReload(): boolean
  history(): Entry[]
  dispose(): void
}
const denied = (): CommitResult => ({
  status: 'PERMISSION_DENIED',
  reason: 'session-closed',
})
const invalid = (): CommitResult => ({
  status: 'REJECTED',
  reason: 'invalid-request',
})
const locked = () => ({status: 'LOCKED' as const, reason: 'human-editing'})

/** One trusted editor and one revocable local capability. No global bridge or
 * takeover. Bind state at mount and issue a fresh capability after each mount. */
export function createLocalCoediting(
  options: LocalCoeditingOptions,
): LocalCoediting {
  const {actorId} = options
  const initial =
    options.initial === undefined ? undefined : projectSnapshot(options.initial)
  let active: {sessionId: string; editor: Editor} | undefined
  let recoveryRequired = false
  let uncertain: string | undefined
  let saving = 0
  let serial = 0
  let retry:
    | {commitId: string; baseRevision: number; operation: {content: unknown}}
    | undefined

  function ready(editor: Editor, before: unknown) {
    try {
      return (
        !saving &&
        !recoveryRequired &&
        !editor.isUserEditing() &&
        canonical(projectSnapshot(editor.getCommittedSceneState())) ===
          canonical(before)
      )
    } catch {
      return false
    }
  }

  function persist(entry: Entry) {
    if (!uncertain) {
      try {
        const status = options.persist(structuredClone(entry))
        if (status === 'COMMITTED' || status === 'REJECTED') return status
      } catch {
        // Only an authoritative read may resolve a lost acknowledgement.
      }
      uncertain = entry.sessionId
    }
    try {
      const receipt = options.lookup(entry.sessionId, entry.commitId)
      if (receipt && canonical(receipt) !== canonical(entry.receipt))
        return 'UNKNOWN'
      uncertain = undefined
      return receipt ? 'COMMITTED' : 'REJECTED'
    } catch {
      return 'UNKNOWN'
    }
  }

  const workspace = createSceneWorkspace<unknown, Operation>({
    initial,
    apply(draft, op, actor, sessionId) {
      if ('content' in op && !actor.delegatorId)
        return {state: op.content, reads: ['scene'], writes: ['scene']}
      if ('content' in op || !active || active.sessionId !== sessionId)
        return {status: 'PERMISSION_DENIED', reason: 'invalid-delegation'}
      if (!ready(active.editor, draft)) return locked()
      try {
        const state = moveStaticTarget(draft, op.uid, op.position)
        return {state, reads: ['scene'], writes: ['scene', 'object:' + op.uid]}
      } catch {
        return {status: 'INVALID_REFERENCE', reason: 'not-static-or-missing'}
      }
    },
    async persist(entry) {
      const status = persist(entry)
      if (status === 'COMMITTED' && entry.actor.delegatorId) {
        try {
          if (
            !active ||
            active.sessionId !== entry.sessionId ||
            !ready(active.editor, entry.before)
          ) {
            recoveryRequired = true
          } else active.editor.applySceneState(structuredClone(entry.after))
        } catch {
          recoveryRequired = true
        }
      }
      return status
    },
  })
  const human = workspace.openSession({actorId})
  async function onStateChange(content: unknown) {
    saving++
    try {
      if (recoveryRequired)
        throw new Error('Reload confirmed scene before saving')
      const next = projectSnapshot(content)
      if (retry) {
        const result = await human.commit(retry)
        if (result.status === 'UNKNOWN') throw new Error(result.reason)
        retry = undefined
      }
      const current = human.snapshot()
      if (
        current.state !== undefined &&
        canonical(current.state) === canonical(next)
      )
        return
      const request = {
        commitId: 'human-' + ++serial,
        baseRevision: current.revision,
        operation: {content: next},
      }
      const result = await human.commit(request)
      if (result.status === 'UNKNOWN') retry = request
      if (result.status !== 'COMMITTED') throw new Error(result.reason)
    } finally {
      saving--
    }
  }
  function openAgent(id: string, editor: Editor): DelegatedAgent {
    if (recoveryRequired)
      throw new Error('Reload confirmed scene before delegation')
    if (active || id.trim() === actorId.trim())
      throw new Error('Expected one distinct delegated agent')
    const session = workspace.openSession({actorId: id, delegatorId: actorId})
    const {sessionId, view, subscribe, receipt} = session
    active = {sessionId, editor}
    async function move(input: Ticket & Intent): Promise<CommitResult> {
      if (active?.sessionId !== sessionId) return denied()
      if (
        !input ||
        typeof input.uid !== 'string' ||
        !input.uid.trim() ||
        typeof input.commitId !== 'string' ||
        !input.commitId.trim() ||
        !Number.isSafeInteger(input.baseRevision) ||
        input.baseRevision < 0 ||
        !Array.isArray(input.position) ||
        input.position.length !== 3 ||
        !Array.from(input.position).every(Number.isFinite)
      )
        return invalid()
      const {uid, commitId, baseRevision} = input
      const position: StaticPosition = [...input.position]
      if (!receipt(commitId)) {
        const current = session.snapshot()
        if (baseRevision !== current.revision)
          return {status: 'CONFLICT', reason: 'stale-revision'}
        if (!ready(editor, current.state)) return locked()
        if (options.prepare) {
          try {
            await options.prepare({
              uid,
              position: [...position],
              commitId,
              baseRevision,
            })
          } catch {
            return {status: 'REJECTED', reason: 'preflight-failed'}
          }
        }
      }
      const result = await session.commit({
        commitId,
        baseRevision,
        operation: {uid, position},
      })
      if (recoveryRequired && result.status === 'COMMITTED')
        return {status: 'UNKNOWN', reason: 'reload-confirmed-scene'}
      return result
    }
    return {
      sessionId,
      view,
      subscribe,
      receipt,
      move,
      capabilities: () => ['observe', 'move', 'pipe.position', 'receipt'],
      observe() {
        const snapshot = session.snapshot()
        return {...snapshot, targets: staticTargets(snapshot.state)}
      },
      async pipe({source, commitId, baseRevision, uid}) {
        let intent: Intent
        try {
          intent = parseDelegatedMove(source)
        } catch {
          return invalid()
        }
        if (intent.uid !== 'target') return invalid()
        return move({uid, position: intent.position, commitId, baseRevision})
      },
      close() {
        // Once revoked, only reopening the authoritative journal can
        // disambiguate an unconfirmed write from this particular session.
        if (uncertain === sessionId) recoveryRequired = true
        if (active?.sessionId === sessionId) active = undefined
        session.close()
      },
    }
  }
  return {
    state: {initialState: initial, throttleMs: 0, onStateChange},
    openAgent,
    needsReload: () => recoveryRequired,
    history: workspace.history,
    dispose() {
      active = undefined
      workspace.dispose()
    },
  }
}
