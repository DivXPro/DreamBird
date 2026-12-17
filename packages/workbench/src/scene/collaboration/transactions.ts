export type Actor = {actorId: string; delegatorId?: string; readOnly?: boolean}
export type Receipt = {status: 'COMMITTED'; commitId: string; revision: number}
export type Failure = {
  status:
    | 'CONFLICT'
    | 'LOCKED'
    | 'INVALID_REFERENCE'
    | 'PERMISSION_DENIED'
    | 'REJECTED'
    | 'UNKNOWN'
  reason: string
}
export type CommitResult = Receipt | Failure

type Request = {sessionId: string; commitId: string; baseRevision: number}
export type CommitRequest<Op> = Request & {operation: Op}
export type UndoRequest = Request & {undoOf: string}
export type Change<T> = {
  state: T
  reads: readonly string[]
  writes: readonly string[]
}
export type ResourceVersion = {resourceId: string; version: number}
export type HistoryEntry<T, Op> = (CommitRequest<Op> | UndoRequest) & {
  actor: Actor
  before: T
  after: T
  reads: ResourceVersion[]
  writes: ResourceVersion[]
  receipt: Receipt
}

export type LocalAuthorityOptions<T, Op> = {
  initial: T
  authorize: (sessionId: string) => Actor | undefined
  apply: (
    draft: T,
    operation: Op,
    actor: Actor,
    sessionId: string,
  ) => Change<T> | Failure
  /** Atomically persist state, revision and receipt. An UNKNOWN retry passes
   * the identical entry; the adapter must return the original receipt if saved. */
  persist?: (
    entry: HistoryEntry<T, Op>,
  ) => Promise<'COMMITTED' | 'REJECTED' | 'UNKNOWN'>
  onCommit?: (entry: HistoryEntry<T, Op>) => void
}

export type LocalAuthority<T, Op> = {
  snapshot(): {state: T; revision: number}
  history(): HistoryEntry<T, Op>[]
  receipt(sessionId: string, commitId: string): CommitResult | undefined
  commit(request: CommitRequest<Op>): Promise<CommitResult>
  undo(request: UndoRequest): Promise<CommitResult>
}

function fail(status: Failure['status'], reason: string): Failure {
  return {status, reason}
}

function denied() {
  return fail('PERMISSION_DENIED', 'session-not-writable')
}

function unknown() {
  return fail('UNKNOWN', 'persistence-unconfirmed')
}

// Keep the canonical payload itself in this in-process adapter. Sorting object
// keys permits equivalent JSON retries without accepting lossy conversions.
export function canonical(value: unknown): string {
  if (
    value === null ||
    typeof value === 'boolean' ||
    typeof value === 'string' ||
    (typeof value === 'number' && Number.isFinite(value))
  ) {
    return JSON.stringify(value)
  }
  if (Array.isArray(value))
    return '[' + Array.from(value, canonical).join(',') + ']'
  if (
    typeof value !== 'object' ||
    Object.prototype.toString.call(value) !== '[object Object]'
  ) {
    throw new TypeError('Expected JSON operation')
  }
  return (
    '{' +
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => JSON.stringify(key) + ':' + canonical(item))
      .join(',') +
    '}'
  )
}

/** One authority per scene. Only the trusted host binds session IDs to actors
 * and derives read/write sets. Callers submit JSON operations, never authors,
 * replacement snapshots, or resource versions. */
export function createLocalAuthority<T, Op>(
  options: LocalAuthorityOptions<T, Op>,
): LocalAuthority<T, Op> {
  type Entry = HistoryEntry<T, Op>
  type Submission = CommitRequest<Op> | UndoRequest
  type Prepared = {key: string; payload: string; entry: Entry}
  const saved = new Map<string, Prepared>()
  const versions = new Map<string, number>()
  let state = structuredClone(options.initial)
  let head: Entry | undefined
  let pending: Prepared | undefined
  let queue = Promise.resolve()

  function identify(sessionId: string, commitId: string) {
    const actor = options.authorize(sessionId)
    if (!actor?.actorId || actor.readOnly) return
    const {actorId, delegatorId} = actor
    const key = JSON.stringify([sessionId, actorId, delegatorId, commitId])
    return {actor: structuredClone(actor), key}
  }

  function prepare(request: Submission, actor: Actor): Entry | Failure {
    const {baseRevision, commitId, sessionId} = request
    if (baseRevision !== saved.size) return fail('CONFLICT', 'stale-revision')

    let change: Change<T> | Failure
    if ('undoOf' in request) {
      // P1 restores a whole snapshot. Never step over another commit, even if
      // the caller supplies a fresh base revision for an old inverse.
      if (!head || head.commitId !== request.undoOf)
        return fail('CONFLICT', 'undo-not-at-head')
      if (
        head.sessionId !== sessionId ||
        head.actor.actorId !== actor.actorId ||
        head.actor.delegatorId !== actor.delegatorId
      )
        return denied()
      if ('undoOf' in head) return fail('REJECTED', 'cannot-undo-inverse')
      change = {
        state: head.before,
        reads: [...head.reads, ...head.writes].map((r) => r.resourceId),
        writes: head.writes.map((r) => r.resourceId),
      }
    } else {
      change = options.apply(
        structuredClone(state),
        structuredClone(request.operation),
        structuredClone(actor),
        sessionId,
      )
      if ('status' in change) return change
    }
    const revision = baseRevision + 1
    return {
      ...request,
      actor,
      before: state,
      after: structuredClone(change.state),
      reads: Array.from(new Set(change.reads), (resourceId) => ({
        resourceId,
        version: versions.get(resourceId) ?? 0,
      })),
      writes: Array.from(new Set(change.writes), (resourceId) => ({
        resourceId,
        version: revision,
      })),
      receipt: {status: 'COMMITTED', commitId, revision},
    }
  }

  async function save(next: Prepared): Promise<CommitResult> {
    pending = next
    const {entry, key} = next
    if (options.persist) {
      let result
      try {
        result = await options.persist(structuredClone(entry))
      } catch {
        return unknown()
      }
      if (result === 'REJECTED') {
        pending = undefined
        return fail('REJECTED', 'persistence-rejected')
      }
      if (result !== 'COMMITTED') return unknown()
    }
    pending = undefined
    state = entry.after
    head = entry
    saved.set(key, next)
    for (const write of entry.writes)
      versions.set(write.resourceId, write.version)
    try {
      options.onCommit?.(structuredClone(entry))
    } catch {
      // Observation cannot undo a confirmed save. Re-read snapshot/receipt.
    }
    return {...entry.receipt}
  }

  function enqueue(input: Submission): Promise<CommitResult> {
    let request: Submission
    let key: string
    try {
      const principal = identify(input.sessionId, input.commitId)
      if (!principal) return Promise.resolve(denied())
      key = principal.key
      request = structuredClone(input)
    } catch {
      return Promise.resolve(fail('REJECTED', 'invalid-request'))
    }
    const result = queue
      .then(() => {
        const {sessionId, commitId} = request
        // Session closure, revocation and identity changes while queued must
        // take effect before looking up even an already committed receipt.
        const current = identify(sessionId, commitId)
        if (!current || key !== current.key) return denied()
        if (!sessionId.trim() || !commitId.trim())
          return fail('REJECTED', 'missing-id')
        const payload = canonical(request)
        const original =
          saved.get(key) ?? (pending?.key === key ? pending : undefined)
        if (original) {
          if (payload !== original.payload)
            return fail('REJECTED', 'commit-id-reused')
          return original === pending
            ? save(original)
            : {...original.entry.receipt}
        }
        if (pending) return fail('LOCKED', 'pending-commit')
        const entry = prepare(request, current.actor)
        if ('status' in entry) return entry
        return save({key, payload, entry})
      })
      .catch(() => fail('REJECTED', 'invalid-operation'))
    queue = result.then(() => undefined)
    return result
  }

  return {
    snapshot: () => ({state: structuredClone(state), revision: saved.size}),
    history: () =>
      Array.from(saved.values(), ({entry}) => structuredClone(entry)),
    receipt(sessionId, commitId) {
      const principal = identify(sessionId, commitId)
      if (!principal) return denied()
      const previous = saved.get(principal.key)
      if (previous) return {...previous.entry.receipt}
      return pending?.key === principal.key ? unknown() : undefined
    },
    // Whitelist protocol fields. A caller cannot smuggle an undo into commit
    // or override trusted metadata by adding fields to the request.
    commit: ({sessionId, commitId, baseRevision, operation}) =>
      enqueue({sessionId, commitId, baseRevision, operation}),
    undo: ({sessionId, commitId, baseRevision, undoOf}) =>
      enqueue({sessionId, commitId, baseRevision, undoOf}),
  }
}
