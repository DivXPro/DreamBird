import {
  moveStaticTarget,
  namedStaticTargets as staticTargets,
  type StaticPosition,
  type StaticTarget,
} from './staticMove'

export type RemoteStatus = {
  phase:
    | 'ready'
    | 'saving'
    | 'offline'
    | 'conflict'
    | 'denied'
    | 'pending'
    | 'rejected'
    | 'disabled'
  revision: number
  draft?: StaticTarget
  targets: StaticTarget[]
}

type Snapshot = {state: unknown; revision: number}

export type RemoteOptions = {
  url: string
  initial: Snapshot
  isBusy(): boolean
  apply(state: unknown): void
  onChange(status: RemoteStatus): void
  fetch?: typeof fetch
  pollMs?: number
}

export type RemoteScene = {
  refresh(): Promise<void>
  move(
    uid: string,
    position: StaticPosition,
    baseRevision?: number,
  ): Promise<void>
  retry(): Promise<void>
  discard(): Promise<void>
  close(): void
  status(): RemoteStatus
}

type Phase = RemoteStatus['phase']

function randomId() {
  return crypto.getRandomValues(new Uint32Array(4)).join('-')
}

function denied(status: number) {
  return status === 401 || status === 403 || status === 404
}

/** One editor instance, one visible baseline and at most one unconfirmed move. */
export function createRemoteScene(options: RemoteOptions): RemoteScene {
  const request = options.fetch ?? fetch
  const sessionId = randomId()
  let visible = options.initial
  let newestRevision = visible.revision
  let current: RemoteStatus = {
    phase: 'ready',
    revision: visible.revision,
    targets: staticTargets(visible.state),
  }
  let operation:
    | {draft: StaticTarget; body: string; key: string; state: unknown}
    | undefined
  let active: AbortController | undefined
  let closed = false

  function publish(phase: Phase, draft = operation?.draft) {
    if (closed) return
    const changed = visible.revision !== current.revision
    if (!changed && phase === current.phase && current.draft === draft) return
    current = {
      phase,
      revision: visible.revision,
      targets: changed ? staticTargets(visible.state) : current.targets,
      draft,
    }
    options.onChange(current)
  }

  function receive(next: Snapshot) {
    newestRevision = next.revision
    if (next.revision > visible.revision) {
      // The user may have started typing while this request was in flight.
      if (options.isBusy()) return publish('pending')
      options.apply(next.state)
      visible = next
    }
    publish('ready')
  }

  // A move supersedes a background read, even if fetch ignores cancellation.
  async function run(action: (signal: AbortSignal) => Promise<void>) {
    active?.abort()
    const controller = new AbortController()
    active = controller
    const timer = setTimeout(() => {
      if (active !== controller || closed) return
      active = undefined
      controller.abort()
      publish('offline')
    }, 15000)
    controller.signal.addEventListener('abort', () => clearTimeout(timer), {
      once: true,
    })
    try {
      await action(controller.signal)
    } catch {
      if (active === controller) publish('offline')
    } finally {
      clearTimeout(timer)
      if (active === controller) active = undefined
    }
  }

  async function poll() {
    if (closed || active) return
    if (current.phase === 'pending' && options.isBusy()) return
    if (current.phase !== 'ready') return refresh()
    // Only transfer the complete scene when its ETag has changed.
    let changed = false
    await run(async (signal) => {
      const response = await request(options.url, {
        method: 'HEAD',
        cache: 'no-store',
        signal,
      })
      if (signal.aborted) return
      if (denied(response.status)) return publish('denied')
      if (!response.ok) return publish('offline')
      changed = response.headers.get('ETag') !== '"' + visible.revision + '"'
    })
    if (changed) await refresh()
  }

  async function refresh() {
    if (closed || active) return
    // A lost acknowledgement is resolved before we read a newer baseline.
    if (current.draft) {
      if (current.phase === 'offline') await submit()
      return
    }
    await run(async (signal) => {
      const response = await request(options.url, {cache: 'no-store', signal})
      if (signal.aborted) return
      if (denied(response.status)) return publish('denied')
      if (!response.ok) return publish('offline')
      const {scene, collaboration} = await response.json()
      if (signal.aborted) return
      if (!Number.isSafeInteger(scene?.revision) || !('state' in scene))
        return publish('offline')
      if (scene.revision < newestRevision) return
      if (collaboration !== true) return publish('disabled')
      receive(scene)
    })
  }

  async function submit() {
    const move = operation
    if (!move || closed || current.phase === 'saving') return
    const replay = current.phase === 'offline'
    publish('saving')
    if (closed) return
    await run(async (signal) => {
      const response = await request(options.url + '/moves', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'If-Match': '"' + visible.revision + '"',
          'Idempotency-Key': move.key,
        },
        body: move.body,
        signal,
      })
      if (signal.aborted) return
      if (denied(response.status)) return publish('denied')
      if (response.status === 409) {
        const body = await response.json().catch(() => null)
        if (signal.aborted) return
        return publish(
          body?.error?.code === 'COLLABORATION_DISABLED'
            ? 'disabled'
            : 'conflict',
        )
      }
      if (response.status === 412) return publish('conflict')
      if (!response.ok)
        return publish(response.status >= 500 ? 'offline' : 'rejected')
      const {revision} = await response.json()
      if (signal.aborted) return
      if (revision !== visible.revision + 1) return publish('offline')
      operation = undefined
      receive({state: move.state, revision})
    })
    if (replay && !operation) await refresh()
  }

  const pollMs = options.pollMs ?? 5000
  const interval =
    pollMs > 0 ? setInterval(() => void poll(), pollMs) : undefined

  return {
    status: () => current,
    refresh,
    retry: refresh,
    async move(uid, position, baseRevision) {
      if (closed || operation || !['ready', 'pending'].includes(current.phase))
        return
      active?.abort()
      active = undefined
      const draft: StaticTarget = {uid, position: [...position]}
      if (baseRevision !== undefined && baseRevision !== visible.revision)
        return publish('conflict', draft)
      try {
        const state = moveStaticTarget(visible.state, uid, draft.position)
        operation = {
          draft,
          state,
          key: randomId(),
          body: JSON.stringify({sessionId, ...draft}),
        }
      } catch {
        publish('rejected', draft)
        return
      }
      await submit()
    },
    async discard() {
      if (closed || current.phase === 'saving') return
      if (current.draft) {
        operation = undefined
        publish('pending')
      }
      await refresh()
    },
    close() {
      closed = true
      clearInterval(interval)
      active?.abort()
    },
  }
}
