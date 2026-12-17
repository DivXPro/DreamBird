import {boxDocument, initialSize} from '../modeling/document'
import {createSceneWorkspace, createWorkbenchObservers} from './workspace'

function scene() {
  const procedural = {uid: 'wall-id', schema: 1}
  const Placements = {list: JSON.stringify([{key: 'Wall', procedural}])}
  const Wall = {modelingDocument: boxDocument, modelingParams: {...initialSize}}
  return {
    sheetsById: {Scene: {staticOverrides: {byObject: {Placements, Wall}}}},
  }
}

function workspace() {
  return createSceneWorkspace<ReturnType<typeof scene>, number>({
    initial: scene(),
    apply(state, width) {
      state.sheetsById.Scene.staticOverrides.byObject.Wall.modelingParams.width =
        width
      return {state, reads: ['wall-id'], writes: ['wall-id']}
    },
  })
}

test('same participant can observe and edit in distinct sessions without sharing drafts or views', async () => {
  const w = workspace()
  const a = w.openSession({actorId: 'artist'})
  const b = w.openSession({actorId: 'artist'})
  const observer = w.openObserver('review')
  expect(a.sessionId).not.toBe(b.sessionId)
  expect(observer).not.toHaveProperty('commit')
  const original = b.snapshot()
  a.view.update({
    camera: {x: 5},
    selection: ['wall-id'],
    playhead: 1,
    tool: 'resize',
    gesture: {width: 3},
  })
  b.view.update({
    camera: {z: 7},
    selection: ['floor-id'],
    playhead: 4,
    tool: 'select',
    brush: {radius: 1},
    precision: 2,
    cageVisible: false,
  })
  const view = b.view.getSnapshot()
  expect(b.snapshot()).toEqual(original)
  a.view.update({gesture: null})
  expect(w.history()).toEqual([])
  const notified: number[] = []
  b.subscribe(() => notified.push(b.geometry.resolve('wall-id').params.width))
  const request = {
    commitId: 'resize',
    baseRevision: original.revision,
    operation: 3,
  }
  const [first, late] = await Promise.all([
    a.commit(request),
    b.commit({...request, operation: 2}),
  ])
  expect(first.status).toBe('COMMITTED')
  expect(late.status).toBe('CONFLICT')
  expect(await a.commit(request)).toEqual(first)
  expect(a.receipt('resize')).toEqual(first)
  expect(observer.snapshot()).toEqual(b.snapshot())
  expect(notified).toEqual([3])
  expect(b.view.getSnapshot()).toBe(view)
  expect(b.snapshot().state).not.toHaveProperty('view')
  expect(JSON.stringify(w.history())).not.toContain('floor-id')
  const stale = b.geometry.resolve('wall-id')
  await a.undo({
    commitId: 'restore',
    undoOf: 'resize',
    baseRevision: b.snapshot().revision,
  })
  expect(b.snapshot().state).toEqual(original.state)
  expect(b.geometry.resolve('wall-id').version).toBeGreaterThan(stale.version)
  expect(notified).toEqual([3, 1])
  expect(b.view.getSnapshot()).toBe(view)
  expect(w.history()).toHaveLength(2)
  a.close()
  expect((await a.commit(request)).status).toBe('PERMISSION_DENIED')
  expect(() => a.snapshot()).toThrow()
  expect(b.snapshot().state).toEqual(original.state)
  w.dispose()
  expect(() => observer.snapshot()).toThrow()
})

test('an undo never revives a delayed projection and closing a borrower retains the shared handle', async () => {
  const w = workspace()
  const a = w.openSession({actorId: 'a'})
  const b = w.openObserver('b')
  const make = () => ({dispose: jest.fn(), controlFaces: [[12], [12, 13]]})
  const old = make()
  let finish!: (value: typeof old) => void
  const delayed = new Promise<typeof old>((r) => {
    finish = r
  })
  const pending = b.geometry.evaluate('wall-id', 'abi24', () => delayed)
  await a.commit({baseRevision: 0, operation: 4, commitId: 'edit'})
  await a.undo({baseRevision: 1, commitId: 'undo', undoOf: 'edit'})
  finish(old)
  expect(await pending).toBeUndefined()
  expect(old.dispose).toHaveBeenCalledTimes(1)
  const build = jest.fn(async () => make())
  const first = await a.geometry.evaluate('wall-id', 'abi24', build)
  const shared = await b.geometry.evaluate('wall-id', 'abi24', build)
  expect(shared).toBe(first)
  expect(build).toHaveBeenCalledTimes(1)
  a.close()
  expect(shared!.dispose).not.toHaveBeenCalled()
  expect(b.geometry.pick('wall-id', shared!, 0)).toBe(12)
  expect(b.geometry.pick('wall-id', shared!, 1)).toBeUndefined()
  b.view.update({precision: 3})
  expect(shared!.dispose).toHaveBeenCalledTimes(1)
  expect(b.geometry.pick('wall-id', shared!, 0)).toBeUndefined()
  await b.geometry.evaluate('wall-id', 'abi24', build)
  w.clearCache()
  expect(b.snapshot().state).toEqual(scene())
  w.dispose()
})

test('closing the last mounted observer detaches the feed and fences stale callbacks', () => {
  let width = 2
  const updates: Array<() => void> = []
  const stop = jest.fn()
  const hub = createWorkbenchObservers(
    () => ({width}),
    (fn) => {
      updates.push(fn)
      return stop
    },
  )
  const a = hub.openObserver('a')
  const b = hub.openObserver('b')
  a.close()
  a.close()
  expect(stop).not.toHaveBeenCalled()
  const beforeClose = b.snapshot()
  b.close()
  expect(stop).toHaveBeenCalledTimes(1)
  width = 3
  const c = hub.openObserver('c')
  const saved = c.snapshot()
  expect(saved.revision).toBeGreaterThan(beforeClose.revision)
  width = 4
  updates[0]()
  expect(c.snapshot()).toEqual(saved)
  updates[1]()
  expect(c.snapshot().state).toEqual({width: 4})
  hub.dispose()
  expect(stop).toHaveBeenCalledTimes(2)
  expect(() => hub.openObserver('old')).toThrow()
})
