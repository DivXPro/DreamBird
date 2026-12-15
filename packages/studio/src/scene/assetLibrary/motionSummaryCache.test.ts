import type * as MotionCache from './motionSummaryCache'
import type {AnimationEntry} from './types'

const load = jest.fn()
jest.mock('./gltfLoader', () => ({createGLTFLoader: () => ({loadAsync: load})}))
jest.mock('./library', () => ({
  getLibrary: () => ({getBlobUrl: async (id: string) => id}),
}))
jest.mock('./motionSummary', () => ({
  motionFingerprint: (entry: AnimationEntry) => entry.contentHash,
  storedMotionSummary: () => undefined,
  summarizeMotion: (entry: AnimationEntry) => ({
    fingerprint: entry.contentHash,
    horizontal: true,
  }),
}))
const {getCachedMotionSummary, loadMotionSummary} =
  require('./motionSummaryCache') as typeof MotionCache
const entry = (id: string) =>
  ({contentHash: id, blobId: id, rig: 'rig'}) as AnimationEntry

test('deduplicates sources and limits concurrent loads', async () => {
  const resolvers: Array<(value: unknown) => void> = []
  load.mockImplementation(
    () => new Promise((resolve) => resolvers.push(resolve)),
  )
  const a = loadMotionSummary(entry('a'))
  const alias = loadMotionSummary(entry('a'))
  const b = loadMotionSummary(entry('b'))
  const c = loadMotionSummary(entry('c'))
  await Promise.resolve()
  expect(load).toHaveBeenCalledTimes(2)
  resolvers[0]({scene: {}, animations: []})
  await a
  await alias
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(load).toHaveBeenCalledTimes(3)
  resolvers[1]({scene: {}, animations: []})
  resolvers[2]({scene: {}, animations: []})
  await Promise.all([b, c])
  expect(getCachedMotionSummary(entry('a'))?.horizontal).toBe(true)
  await loadMotionSummary(entry('a'))
  expect(load).toHaveBeenCalledTimes(3)
})

test('cancels queued work when its only observer leaves', async () => {
  load.mockReset()
  const resolvers: Array<(value: unknown) => void> = []
  load.mockImplementation(
    () => new Promise((resolve) => resolvers.push(resolve)),
  )
  const first = loadMotionSummary(entry('cancel-first'))
  const second = loadMotionSummary(entry('cancel-second'))
  const controller = new AbortController()
  const queued = loadMotionSummary(entry('cancel-queued'), controller.signal)
  const cancelled = expect(queued).rejects.toThrow('Cancelled')
  controller.abort()
  await cancelled
  await Promise.resolve()
  expect(load).toHaveBeenCalledTimes(2)
  resolvers[0]({scene: {}, animations: []})
  resolvers[1]({scene: {}, animations: []})
  await Promise.all([first, second])
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(load).toHaveBeenCalledTimes(2)
  expect(getCachedMotionSummary(entry('cancel-queued'))).toBeUndefined()
})
