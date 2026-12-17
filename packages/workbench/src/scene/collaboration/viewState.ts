/** Session-local state. None of these values are part of a scene transaction. */
export type ViewValue =
  | null
  | boolean
  | number
  | string
  | readonly ViewValue[]
  | {readonly [key: string]: ViewValue}

export interface SessionViewSnapshot {
  readonly camera: ViewValue
  readonly playhead: number
  readonly selection: readonly string[]
  readonly tool: string | null
  readonly brush: ViewValue
  readonly cageVisible: boolean
  readonly precision: number
  readonly gesture: ViewValue
}

export interface SessionView {
  getSnapshot(): SessionViewSnapshot
  update(patch: Partial<SessionViewSnapshot>): void
  subscribe(listener: (snapshot: SessionViewSnapshot) => void): () => void
  dispose(): void
}

const defaults: SessionViewSnapshot = {
  camera: null,
  playhead: 0,
  selection: [],
  tool: null,
  brush: null,
  cageVisible: true,
  precision: 1,
  gesture: null,
}

// Only plain, finite, acyclic data can cross the snapshot boundary.
function copy(value: unknown, ancestors = new Set<object>()): ViewValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean')
    return value
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value !== 'object' || value === null || ancestors.has(value))
    throw new TypeError('Invalid view value')
  if (
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) !== Object.prototype &&
    Object.getPrototypeOf(value) !== null
  )
    throw new TypeError('Invalid view value')
  ancestors.add(value)
  let result: ViewValue
  if (Array.isArray(value)) {
    result = Object.freeze(value.map((item) => copy(item, ancestors)))
  } else {
    const obj: {[key: string]: ViewValue} = Object.create(null)
    for (const key of Object.keys(value))
      obj[key] = copy((value as Record<string, unknown>)[key], ancestors)
    result = Object.freeze(obj)
  }
  ancestors.delete(value)
  return result
}

function makeSnapshot(
  patch: Partial<SessionViewSnapshot>,
  previous: SessionViewSnapshot,
): SessionViewSnapshot {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch))
    throw new TypeError('Invalid view patch')
  for (const key of Object.keys(patch))
    if (!Object.prototype.hasOwnProperty.call(defaults, key))
      throw new TypeError(`Unknown view field: ${key}`)
  const next = {...previous, ...patch}
  if (
    !Number.isFinite(next.playhead) ||
    next.playhead < 0 ||
    !Number.isFinite(next.precision) ||
    next.precision < 0 ||
    !Array.isArray(next.selection) ||
    !next.selection.every((id) => typeof id === 'string') ||
    (next.tool !== null && typeof next.tool !== 'string') ||
    typeof next.cageVisible !== 'boolean'
  )
    throw new TypeError('Invalid view state')
  return Object.freeze({
    ...next,
    camera: copy(next.camera),
    brush: copy(next.brush),
    gesture: copy(next.gesture),
    selection: Object.freeze([...next.selection]),
  })
}

export function createSessionView(
  initial: Partial<SessionViewSnapshot> = {},
): SessionView {
  let snapshot = makeSnapshot(initial, defaults)
  let disposed = false
  const listeners = new Set<(snapshot: SessionViewSnapshot) => void>()
  const active = () => {
    if (disposed) throw new Error('Session view is disposed')
  }
  return {
    getSnapshot: () => snapshot,
    update(patch) {
      active()
      snapshot = makeSnapshot(patch, snapshot)
      for (const listener of [...listeners])
        if (listeners.has(listener)) listener(snapshot)
    },
    subscribe(listener) {
      active()
      if (typeof listener !== 'function')
        throw new TypeError('Invalid listener')
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      listeners.clear()
      // Drop transient interaction data on disconnect while preserving the last view.
      snapshot = makeSnapshot({gesture: null}, snapshot)
    },
  }
}
