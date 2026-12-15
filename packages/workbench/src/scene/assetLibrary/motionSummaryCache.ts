import {createGLTFLoader} from './gltfLoader'
import {getLibrary} from './library'
import {
  motionFingerprint,
  storedMotionSummary,
  summarizeMotion,
} from './motionSummary'
import type {MotionSummary} from './motionSummary'
import type {AnimationEntry} from './types'

const cache = new Map<string, MotionSummary>()
type Job = {
  promise: Promise<MotionSummary>
  consumers: number
  started: boolean
  cancelled: boolean
}
const pending = new Map<string, Job>()
const listeners = new Set<() => void>()
export function subscribeMotionSummaries(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
let active = 0
const queue: Array<() => void> = []

/** Read only: never fetches an asset. */
export function getCachedMotionSummary(
  entry: AnimationEntry,
): MotionSummary | undefined {
  return storedMotionSummary(entry) ?? cache.get(motionFingerprint(entry))
}

/** Shared source analysis. Callers may stop observing without affecting other consumers. */
export function loadMotionSummary(
  entry: AnimationEntry,
  signal?: AbortSignal,
): Promise<MotionSummary> {
  const existing = getCachedMotionSummary(entry)
  if (existing) return Promise.resolve(existing)
  const key = motionFingerprint(entry)
  let job = pending.get(key)
  if (!job) {
    const next: Job = {
      promise: undefined as unknown as Promise<MotionSummary>,
      consumers: 0,
      started: false,
      cancelled: false,
    }
    next.promise = new Promise<MotionSummary>((resolve, reject) => {
      queue.push(() => {
        if (next.cancelled) {
          reject(new Error('Cancelled'))
          return
        }
        next.started = true
        active++
        void (async () => {
          const url = await getLibrary().getBlobUrl(entry.blobId)
          const gltf = await createGLTFLoader().loadAsync(url)
          const result = summarizeMotion(entry, gltf.scene, gltf.animations[0])
          if (!next.cancelled) {
            cache.set(key, result)
            listeners.forEach((listener) => listener())
          }
          return result
        })()
          .then(resolve, reject)
          .finally(() => {
            active--
            if (pending.get(key) === next) pending.delete(key)
            pump()
          })
      })
    })
    void next.promise.catch(() => {})
    job = next
    pending.set(key, next)
  }
  const selected = job
  selected.consumers++
  const result = new Promise<MotionSummary>((resolve, reject) => {
    let done = false
    const finish = () => {
      if (done) return false
      done = true
      signal?.removeEventListener('abort', cancel)
      selected.consumers--
      if (!selected.consumers) {
        selected.cancelled = true
        if (pending.get(key) === selected) pending.delete(key)
      }
      return true
    }
    const cancel = () => {
      if (finish()) reject(new Error('Cancelled'))
    }
    if (signal?.aborted) cancel()
    else {
      signal?.addEventListener('abort', cancel, {once: true})
      selected.promise.then(
        (value) => {
          if (finish()) resolve(value)
        },
        (error) => {
          if (finish()) reject(error)
        },
      )
    }
  })
  pump()
  return result
}
function pump() {
  while (active < 2 && queue.length) queue.shift()?.()
}
