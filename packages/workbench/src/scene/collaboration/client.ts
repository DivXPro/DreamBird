import {expiredSpatial, spatialCurrent, type SpatialGuard} from './spatialGuard'
import {hasRetainedDocument} from './geometryAssets'
import {encodeImportRequest, importMime} from './importTransport'
import {geometryCache, geometryMime} from './geometryTransport'
import {applySnapshotDelta, validSnapshot, validRevision} from './snapshotDelta'
import type {
  SharedCode,
  SharedEdit,
  SharedFailure,
  SharedIntent,
  SpatialIntent,
  SharedCursor,
  SharedLease,
  SharedRequest,
  SharedResult,
  SharedSnapshot,
  SharedStatus,
  SharedTransport,
  SharedReceipt,
} from './shared'

export type SharedView = {
  online: boolean
  snapshot?: SharedSnapshot
  status?: SharedStatus
  lease?: SharedLease
  pending?: string
  receipt?: SharedReceipt
  error?: SharedFailure
}
type Commit = Extract<SharedRequest, {kind: 'commit'}>
type Options = {transport: SharedTransport; pollMs?: number}
export type SharedClient = ReturnType<typeof createSharedClient>

const failure = (
  code: SharedCode,
  message: string,
): {ok: false} & SharedFailure => ({
  ok: false,
  code,
  message,
})

export function sharedHttp(
  url: string,
  token: string,
  clientKey: string = crypto.randomUUID(),
  timeoutMs = 10000,
): SharedTransport {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0)
    throw new RangeError('Expected a positive request timeout in milliseconds')
  const cache = geometryCache()
  return {
    async send(request, signal) {
      if (request.kind === 'leave') cache.clear()
      const geometry = request.kind === 'snapshot' ? cache() : undefined
      const controller = new AbortController()
      const abort = () => controller.abort()
      if (signal?.aborted) abort()
      signal?.addEventListener('abort', abort, {once: true})
      const timeout = setTimeout(() => controller.abort(), timeoutMs)
      try {
        const frame = encodeImportRequest(request)
        const response = await fetch(url, {
          method: 'POST',
          redirect: 'error',
          keepalive: request.kind === 'leave',
          headers: {
            'Content-Type': frame ? importMime : 'application/json',
            Authorization: 'Bearer ' + token,
            'X-Scene-Client': clientKey,
          },
          signal: controller.signal,
          body:
            frame?.buffer ??
            JSON.stringify({
              protocol: 4,
              request,
              geometry: geometry?.known,
            }),
        })
        if (response.status === 401 || response.status === 403) {
          cache.clear()
          return failure('DENIED', 'Check membership or delegation')
        }
        if (response.status === 423)
          return failure(
            'LOCKED',
            'Resource busy. Inspect leases before retrying.',
          )
        if (response.status === 413)
          return failure('INVALID', 'Reduce the request size before retrying')
        if (response.status === 400)
          return failure('INVALID', 'Check the protocol version and request')
        if (!response.ok) throw new Error('Unavailable')
        if (geometry && response.headers.get('content-type') === geometryMime) {
          return geometry.decode(await response.arrayBuffer())
        }
        return await response.json()
      } finally {
        clearTimeout(timeout)
        signal?.removeEventListener('abort', abort)
      }
    },
    subscribe(notify) {
      if (typeof WebSocket === 'undefined') return () => {}
      const endpoint = new URL(url, globalThis.location?.href)
      endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:'
      let socket: WebSocket
      let retry: ReturnType<typeof setTimeout>
      let stopped = false
      function connect() {
        socket = new WebSocket(endpoint)
        socket.onopen = () => socket.send(token)
        socket.onmessage = ({data}) => {
          if (stopped || typeof data !== 'string' || !/^\d+$/.test(data)) return
          const revision = Number(data)
          if (validRevision(revision)) notify(revision)
        }
        socket.onclose = () => {
          if (!stopped) retry = setTimeout(connect, 2000)
        }
      }
      connect()
      return () => {
        stopped = true
        clearTimeout(retry)
        socket.close()
      }
    },
  }
}

export function createSharedClient({transport, pollMs = 1500}: Options) {
  let current: SharedView = Object.freeze({online: false})
  let guard: SpatialGuard | undefined
  let pending: Commit | undefined
  let pendingIncarnation: string | undefined
  let joining = false
  let closed = false
  let acquiring = false
  let writing = false
  let epoch = 0
  let timer: ReturnType<typeof setInterval> | undefined
  let unsubscribe: (() => void) | undefined
  let polling = false
  let heartbeat: {selection: string[]; action: string} = {
    selection: [],
    action: '',
  }
  let inspection: Promise<SharedResult> | undefined
  let queuedInspection: Promise<SharedResult> | undefined
  let sentHeartbeat: typeof heartbeat | undefined
  let presenceController: AbortController | undefined
  let refreshTask:
    | {
        controller: AbortController
        target?: number
        promise: Promise<SharedResult>
      }
    | undefined
  let supportsDelta = true
  let readSequence = 0
  let authenticatedRead = 0
  let accessEpoch = 0
  let notificationTimer: ReturnType<typeof setTimeout> | undefined
  let notifiedRevision: number | undefined
  let unconfirmedRevision: number | undefined
  let pauseRecovery = false
  const frozen = new WeakSet<object>()
  const listeners = new Set<(value: SharedView) => unknown>()
  const ok: SharedResult = {ok: true}
  const busy = () =>
    failure('LOCKED', 'Finish or recover the active transaction')
  function deliver(
    listener: (value: SharedView) => unknown,
    value: SharedView,
  ) {
    try {
      const completion = listener(value)
      if (completion !== undefined)
        void Promise.resolve(completion).catch(() => undefined)
    } catch {
      // A subscriber must not interrupt a transaction or another subscriber.
    }
  }
  function publish(value: SharedView) {
    current = Object.freeze(value)
    for (const listener of listeners) deliver(listener, current)
  }
  function update(delta: Partial<SharedView>) {
    if ('lease' in delta && !delta.lease && !pending) guard = undefined
    if (!closed) publish({...current, ...delta})
  }
  function freeze<T>(value: T): T {
    if (value === null || typeof value !== 'object' || frozen.has(value))
      return value
    frozen.add(value)
    for (const key of Object.keys(value)) {
      if (key === 'modelingDocument' && hasRetainedDocument(value)) continue
      freeze((value as Record<string, unknown>)[key])
    }
    return Object.freeze(value)
  }
  function cancelRefresh() {
    const task = refreshTask
    refreshTask = undefined
    task?.controller.abort()
  }
  function report(result: SharedResult) {
    if (!result.ok) {
      const denied = result.code === 'DENIED' || result.code === 'DISABLED'
      if (denied) {
        accessEpoch++
        cancelRefresh()
        if (pending) pauseRecovery = true
      }
      const {code, message, details, nextAction} = result
      const error: SharedFailure = {
        code,
        message,
        ...(details !== undefined && {details}),
        ...(nextAction !== undefined && {nextAction}),
      }
      update({
        ...(denied ? {lease: undefined} : {}),
        error,
        online: !['OFFLINE', 'UNKNOWN', 'DENIED', 'DISABLED'].includes(
          result.code,
        ),
      })
    }
    return result
  }
  function latestSnapshot(): SharedResult {
    if (closed) return failure('DISABLED', 'Session closed')
    if (!current.online && current.error) return {ok: false, ...current.error}
    return {ok: true, snapshot: current.snapshot}
  }
  async function send(
    request: SharedRequest,
    signal?: AbortSignal,
  ): Promise<SharedResult> {
    if (closed) return failure('DISABLED', 'Session closed')
    try {
      return await transport.send(request, signal)
    } catch {
      if (request.kind === 'commit' && globalThis.navigator?.onLine !== false)
        return failure('UNKNOWN', 'Recover the original request before editing')
      return failure('OFFLINE', 'Reconnect to the host')
    }
  }
  function refresh(target?: number) {
    if (closed) return Promise.resolve(failure('DISABLED', 'Session closed'))
    if (refreshTask) return refreshTask.promise
    const controller = new AbortController()
    const {signal} = controller
    const order = ++readSequence
    const previous = current.snapshot
    const since =
      previous && supportsDelta
        ? {
            scene: previous.scene,
            incarnation: previous.incarnation,
            revision: previous.revision,
          }
        : undefined

    async function requestSnapshot(): Promise<SharedResult> {
      let result = await send({kind: 'snapshot', ...(since && {since})}, signal)
      if (signal.aborted) return refreshTask?.promise ?? latestSnapshot()
      let next =
        result.ok && result.delta && previous && !result.snapshot
          ? applySnapshotDelta(previous, result.delta)
          : undefined
      if (
        since &&
        ((!result.ok && result.code === 'INVALID') ||
          (result.ok && result.delta && !next))
      ) {
        if (!result.ok) supportsDelta = false
        result = await send({kind: 'snapshot'}, signal)
        if (signal.aborted) return refreshTask?.promise ?? latestSnapshot()
        next = undefined
      }
      if (!result.ok)
        return order < authenticatedRead ? latestSnapshot() : report(result)
      const complete = result.delta ? undefined : result.snapshot
      const snapshot = next ?? (validSnapshot(complete) ? complete : undefined)
      if (!snapshot) return report(failure('INVALID', 'Missing scene snapshot'))
      const local = current.snapshot
      if (
        local &&
        (snapshot.scene !== local.scene ||
          snapshot.incarnation !== local.incarnation)
      )
        return report(
          failure('DISABLED', 'Scene replaced. Join a new session.'),
        )
      if (local && snapshot.revision < local.revision) return latestSnapshot()
      authenticatedRead = Math.max(authenticatedRead, order)
      const reconnected = !current.online
      if (!local || snapshot.revision > local.revision || reconnected)
        update({
          snapshot:
            snapshot.revision === local?.revision ? local : freeze(snapshot),
          online: true,
          ...(reconnected ? {error: undefined} : {}),
        })
      return {ok: true, snapshot: current.snapshot}
    }

    const promise = requestSnapshot().finally(() => {
      if (refreshTask?.controller === controller) refreshTask = undefined
    })
    refreshTask = {controller, target, promise}
    return promise
  }
  async function ensureRevision(
    target: number,
    source: 'status' | 'receipt' | 'notification',
  ) {
    const reached = () =>
      current.online && (current.snapshot?.revision ?? -1) >= target
    if (reached()) return latestSnapshot()
    if (
      source === 'status' &&
      refreshTask &&
      (refreshTask.target ?? -1) < target
    )
      cancelRefresh()
    const flight = refreshTask
    let result = await refresh(target)
    if (result.ok && !reached() && flight && source !== 'status')
      result = await refresh(target)
    if (source !== 'notification' && result.ok && !reached())
      return report(failure('INVALID', 'Missing confirmed scene revision'))
    return result
  }
  function notify(revision: number) {
    if (
      closed ||
      !validRevision(revision) ||
      revision <= (current.snapshot?.revision ?? -1) ||
      revision === unconfirmedRevision
    )
      return
    notifiedRevision = Math.max(revision, notifiedRevision ?? -1)
    if (notificationTimer) return
    notificationTimer = setTimeout(() => {
      notificationTimer = undefined
      const target = notifiedRevision!
      notifiedRevision = undefined
      void ensureRevision(target, 'notification').then((result) => {
        if (result.ok && (current.snapshot?.revision ?? -1) < target)
          unconfirmedRevision = target
      })
    }, 2)
  }
  function inspect() {
    if (closed) return Promise.resolve(failure('DISABLED', 'Session closed'))
    if (inspection) return inspection
    const controller = new AbortController()
    presenceController = controller

    async function readPresence(): Promise<SharedResult> {
      const sent = heartbeat
      sentHeartbeat = sent
      const order = ++readSequence
      const access = accessEpoch
      const result = await send({kind: 'presence', ...sent}, controller.signal)
      if (closed || access !== accessEpoch) return latestSnapshot()
      if (!result.ok)
        return order < authenticatedRead ? latestSnapshot() : report(result)
      const {status} = result
      if (
        !status ||
        !validRevision(status.revision) ||
        typeof status.canEdit !== 'boolean' ||
        !status.access ||
        !Array.isArray(status.leases) ||
        !Array.isArray(status.peers)
      )
        return report(failure('INVALID', 'Missing session status'))
      if (
        current.snapshot &&
        status.incarnation !== current.snapshot.incarnation
      )
        return report(
          failure('DISABLED', 'Scene replaced. Join a new session.'),
        )

      const reconnecting = !current.online
      if (status.revision >= (current.status?.revision ?? 0)) {
        const previous = current.status
        if (
          !previous ||
          status.canEdit !== previous.canEdit ||
          JSON.stringify(status.access) !== JSON.stringify(previous.access)
        ) {
          accessEpoch++
        }
        const revoked = !status.canEdit && current.lease
        authenticatedRead = Math.max(authenticatedRead, order)
        update({
          status,
          ...(revoked && {
            lease: undefined,
            error: {code: 'DENIED', message: 'Edit permission removed.'},
          }),
        })
      }
      const confirmedAccess = accessEpoch
      if (
        reconnecting ||
        status.revision > (current.snapshot?.revision ?? -1)
      ) {
        const refreshed = await ensureRevision(status.revision, 'status')
        if (!refreshed.ok) return refreshed
      }
      return closed || confirmedAccess !== accessEpoch
        ? latestSnapshot()
        : result
    }

    inspection = readPresence().finally(() => {
      inspection = undefined
      presenceController = undefined
    })
    return inspection
  }
  function inspectFresh() {
    if (queuedInspection) return queuedInspection
    async function start() {
      queuedInspection = undefined
      const result = await inspect()
      if (!result.ok || result.status) return result
      const fresh = await inspect()
      return fresh.ok && !fresh.status
        ? failure('INVALID', 'Missing session status')
        : fresh
    }
    queuedInspection = Promise.resolve(inspection).then(start, start)
    return queuedInspection
  }
  async function renew() {
    const lease = current.lease
    if (!lease || pending) return busy()
    const access = accessEpoch
    const result = await send({kind: 'renew', id: lease.id, fence: lease.fence})
    if (current.lease !== lease || access !== accessEpoch || pending)
      return failure(
        closed ? 'DISABLED' : 'EXPIRED',
        closed ? 'Session closed' : 'Lease changed',
      )
    if (result.ok && result.lease) update({lease: result.lease})
    else if (!result.ok && result.code !== 'OFFLINE') update({lease: undefined})
    return report(result)
  }
  async function poll() {
    if (polling || closed) return
    polling = true
    try {
      if (pending && !writing && !pauseRecovery) await recover()
      if (current.lease && !pending) await renew()
      await inspect()
    } finally {
      polling = false
    }
  }
  async function join() {
    if (joining) return busy()
    joining = true
    try {
      const result = await refresh()
      if (result.ok && !closed && !timer) {
        const joined = await inspectFresh()
        if (!joined.ok) return joined
        if (!joined.status)
          return report(failure('INVALID', 'Missing session status'))
        if (closed) return failure('DISABLED', 'Session closed')
        timer = setInterval(poll, pollMs)
        unsubscribe = transport.subscribe?.(notify)
      }
      return result.ok ? latestSnapshot() : result
    } finally {
      joining = false
    }
  }
  async function release(lease: SharedLease) {
    return send({kind: 'release', id: lease.id, fence: lease.fence})
  }
  async function preflight(edits: SharedEdit[], base: number) {
    if (!current.snapshot) return failure('OFFLINE', 'Join the scene first')
    return send({
      kind: 'preflight',
      intent: {kind: 'edit', edits},
      base,
      incarnation: current.snapshot.incarnation,
    })
  }
  async function acquire(
    intent: SharedIntent | SpatialIntent,
    base: number,
    check?: SpatialGuard,
  ): Promise<SharedResult> {
    if (acquiring || pending || writing || current.lease) return busy()
    if (!current.snapshot)
      return report(failure('OFFLINE', 'Join the scene first'))
    acquiring = true
    const version = ++epoch
    const access = accessEpoch
    try {
      const result = await send({
        kind: 'acquire',
        intent,
        base,
        incarnation: current.snapshot.incarnation,
      })
      if (version !== epoch || access !== accessEpoch) {
        if (result.ok && result.lease) {
          const {id, fence} = result.lease
          await Promise.resolve()
            .then(() => transport.send({kind: 'release', id, fence}))
            .catch(() => undefined)
        }
        if (access !== accessEpoch && current.error?.code === 'DENIED')
          return {ok: false, ...current.error}
        return failure('EXPIRED', 'Edit cancelled')
      }
      if (result.ok && result.lease) {
        guard = check
        update({lease: result.lease, error: undefined, online: true})
      }
      return report(result)
    } finally {
      acquiring = false
    }
  }
  async function cancel() {
    if (pending || writing) return busy()
    const version = ++epoch
    const access = accessEpoch
    const lease = current.lease
    update({lease: undefined, error: undefined})
    if (!lease) return ok
    const result = await release(lease)
    if (closed) return failure('DISABLED', 'Session closed')
    return version === epoch && access === accessEpoch ? report(result) : ok
  }
  async function finish(result: SharedResult) {
    if (closed) return failure('DISABLED', 'Session closed')
    if (!result.ok && ['UNKNOWN', 'OFFLINE'].includes(result.code)) {
      pauseRecovery = result.code === 'UNKNOWN'
      return report(result)
    }
    if (result.ok && !result.receipt) {
      pauseRecovery = true
      return report(failure('UNKNOWN', 'Check the missing receipt'))
    }
    pending = undefined
    pendingIncarnation = undefined
    pauseRecovery = false
    const lease = current.lease
    update({
      pending: undefined,
      lease: undefined,
      error: undefined,
      receipt: result.ok ? result.receipt : undefined,
    })
    if (!result.ok && lease) await release(lease)
    if (result.ok && result.receipt)
      await ensureRevision(result.receipt.revision, 'receipt')
    return report(result)
  }
  async function recover() {
    if (writing) return busy()
    if (!pending) {
      const result = await refresh()
      if (result.ok) update({error: undefined})
      return result
    }
    writing = true
    try {
      const lookup = await send({kind: 'receipt', requestId: pending.requestId})
      if (closed) return failure('DISABLED', 'Session closed')
      if (lookup.ok) return await finish(lookup)
      if (lookup.code !== 'UNKNOWN') {
        pauseRecovery = lookup.code !== 'OFFLINE'
        return report(lookup)
      }
      const verified = await inspectFresh()
      if (!verified.ok) return verified
      if (
        !pendingIncarnation ||
        current.snapshot?.incarnation !== pendingIncarnation
      )
        return report(
          failure('DISABLED', 'Scene replaced. Join a new session.'),
        )
      if (!spatialCurrent(guard)) return await finish(expiredSpatial)
      return await finish(await send(pending))
    } finally {
      writing = false
    }
  }
  async function commit(edits?: SharedEdit[]) {
    const lease = current.lease
    if (pending || writing) return busy()
    if (!lease) return report(failure('EXPIRED', 'Acquire a new lease'))
    if (!spatialCurrent(guard)) {
      await cancel()
      return report(expiredSpatial)
    }
    writing = true
    try {
      const requestId = crypto.randomUUID()
      pending = {
        kind: 'commit',
        id: lease.id,
        fence: lease.fence,
        requestId,
        ...(edits ? {edits: structuredClone(edits)} : {}),
      }
      pendingIncarnation = current.snapshot?.incarnation
      update({pending: requestId})
      return await finish(await send(pending))
    } finally {
      writing = false
    }
  }
  async function run(intent: SharedIntent | SpatialIntent, base: number) {
    const result = await acquire(intent, base)
    return result.ok ? commit() : result
  }
  async function close() {
    if (closed) return ok
    epoch++
    clearInterval(timer)
    clearTimeout(notificationTimer)
    cancelRefresh()
    presenceController?.abort()
    unsubscribe?.()
    const result = send({kind: 'leave'})
    closed = true
    guard = undefined
    publish({online: false, ...(pending && {pending: pending.requestId})})
    listeners.clear()
    return result
  }
  return {
    join,
    preflight,
    async spatial(
      edits: SharedEdit[],
      cursor: SharedCursor,
      mode: 'preflight' | 'begin' | 'submit',
      check?: SpatialGuard,
    ) {
      if (!spatialCurrent(check)) return expiredSpatial
      const intent: SpatialIntent = {
        kind: 'spatial',
        spatialRevision: check?.revision,
        edits,
        cursor: {
          scene: cursor.scene,
          incarnation: cursor.incarnation,
          revision: cursor.revision,
        },
      }
      if (!current.snapshot) return failure('OFFLINE', 'Join the scene first')
      if (mode === 'preflight')
        return send({
          kind: 'preflight',
          intent,
          base: cursor.revision,
          incarnation: cursor.incarnation,
        })
      if (mode === 'begin') return acquire(intent, cursor.revision, check)
      if (mode === 'submit') {
        const result = await acquire(intent, cursor.revision, check)
        return result.ok ? commit() : result
      }
      return failure('INVALID', 'Unknown spatial operation')
    },
    receipt: (requestId: string) => send({kind: 'receipt', requestId}),
    refresh: () => refresh(),
    inspect,
    inspectFresh,
    isClosed: () => closed,
    renew,
    commit,
    cancel,
    recover,
    close,
    begin: (edits: SharedEdit[], base: number) =>
      acquire({kind: 'edit', edits}, base),
    submit: (edits: SharedEdit[], base: number) =>
      run({kind: 'edit', edits}, base),
    undo: () => run({kind: 'undo'}, current.snapshot?.revision ?? -1),
    redo: () => run({kind: 'redo'}, current.snapshot?.revision ?? -1),
    presence(selection: string[], action: string) {
      if (
        heartbeat.action !== action ||
        heartbeat.selection.length !== selection.length ||
        heartbeat.selection.some((key, index) => key !== selection[index])
      )
        heartbeat = {selection: [...selection], action}
      return inspection && sentHeartbeat !== heartbeat
        ? inspectFresh()
        : inspect()
    },
    view: () => current,
    subscribe(listener: (view: SharedView) => unknown) {
      if (!closed) listeners.add(listener)
      deliver(listener, current)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
