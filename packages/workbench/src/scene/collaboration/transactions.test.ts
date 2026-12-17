import {createLocalAuthority} from './transactions'
import type {Actor, HistoryEntry, LocalAuthorityOptions} from './transactions'

type Scene = {box: number}
type Operation = {id: string; value: number}
type Entry = HistoryEntry<Scene, Operation>
const move = {
  sessionId: 'a',
  commitId: 'move',
  baseRevision: 0,
  operation: {id: 'box', value: 1},
}
const undo = {sessionId: 'a', commitId: 'undo', baseRevision: 1, undoOf: 'move'}

function fixture(
  options: Partial<LocalAuthorityOptions<Scene, Operation>> = {},
) {
  const actors = new Map<string, Actor>([
    ['a', {actorId: 'agent', delegatorId: 'owner'}],
    ['b', {actorId: 'owner'}],
    ['c', {actorId: 'guest', readOnly: true}],
  ])
  const apply = jest.fn((draft: Scene, operation: Operation) => {
    draft.box = operation.value
    if (operation.id !== 'box')
      return {status: 'INVALID_REFERENCE' as const, reason: 'missing-box'}
    if (operation.value < 0) throw new Error('replay failed')
    return {state: draft, reads: ['mesh', 'box'], writes: ['box']}
  })
  const persist = jest.fn(async (_entry: Entry) => 'COMMITTED' as const)
  const onCommit = jest.fn()
  const authority = createLocalAuthority<Scene, Operation>({
    initial: {box: 0},
    authorize: (id) => actors.get(id),
    apply,
    persist,
    onCommit,
    ...options,
  })
  return {authority, actors, apply, persist, onCommit}
}

test('binds a receipt to trusted scope and exact payload without rolling back the head', async () => {
  const {authority, actors, apply, persist, onCommit} = fixture()
  const forged = {
    ...move,
    actor: {actorId: 'owner'},
    undoOf: 'forged',
    reads: [],
  }
  const first = await authority.commit(forged)
  expect(first).toEqual({status: 'COMMITTED', commitId: 'move', revision: 1})
  expect(authority.history()[0]).toEqual({
    ...move,
    actor: actors.get('a'),
    before: {box: 0},
    after: {box: 1},
    reads: [
      {resourceId: 'mesh', version: 0},
      {resourceId: 'box', version: 0},
    ],
    writes: [{resourceId: 'box', version: 1}],
    receipt: first,
  })
  expect(authority.receipt('b', 'move')).toBeUndefined()
  const second = {
    ...move,
    sessionId: 'b',
    baseRevision: 1,
    operation: {id: 'box', value: 2},
  }
  await expect(authority.commit(second)).resolves.toMatchObject({
    status: 'COMMITTED',
    revision: 2,
  })
  await expect(
    authority.commit({...move, operation: {value: 1, id: 'box'}}),
  ).resolves.toEqual(first)
  await expect(
    authority.commit({...move, baseRevision: 2}),
  ).resolves.toMatchObject({status: 'REJECTED'})
  await expect(
    authority.commit({...move, operation: second.operation}),
  ).resolves.toMatchObject({status: 'REJECTED'})
  expect(authority.snapshot()).toEqual({state: {box: 2}, revision: 2})
  expect(authority.receipt('a', 'move')).toEqual(first)
  expect(apply).toHaveBeenCalledTimes(2)
  expect(persist).toHaveBeenCalledTimes(2)
  expect(onCommit).toHaveBeenCalledTimes(2)
  actors.set('a', {actorId: 'agent', delegatorId: 'someone-else'})
  expect(authority.receipt('a', 'move')).toBeUndefined()
  actors.delete('a')
  expect(authority.receipt('a', 'move')).toMatchObject({
    status: 'PERMISSION_DENIED',
  })
  await expect(authority.commit(move)).resolves.toMatchObject({
    status: 'PERMISSION_DENIED',
  })
})

test('denial, invalid references, replay exceptions and definite failure publish nothing', async () => {
  const persist = jest.fn(async () => 'REJECTED' as const)
  const {authority, apply, onCommit} = fixture({persist})
  await expect(
    authority.commit({...move, sessionId: 'c'}),
  ).resolves.toMatchObject({status: 'PERMISSION_DENIED'})
  await expect(
    authority.commit({...move, operation: {id: 'box', value: NaN}}),
  ).resolves.toMatchObject({status: 'REJECTED'})
  expect(apply).not.toHaveBeenCalled()
  await expect(
    authority.commit({...move, operation: {id: 'missing', value: 1}}),
  ).resolves.toMatchObject({status: 'INVALID_REFERENCE'})
  await expect(
    authority.commit({...move, operation: {id: 'box', value: -1}}),
  ).resolves.toMatchObject({status: 'REJECTED'})
  expect(persist).not.toHaveBeenCalled()
  await expect(authority.commit(move)).resolves.toMatchObject({
    status: 'REJECTED',
  })
  expect(persist).toHaveBeenCalledTimes(1)
  expect(authority.receipt('a', 'move')).toBeUndefined()
  expect(authority.history()).toEqual([])
  expect(authority.snapshot()).toEqual({state: {box: 0}, revision: 0})
  expect(onCommit).not.toHaveBeenCalled()
})

test('serializes persistence, rechecking permissions and versions after waiting', async () => {
  let release!: (value: 'COMMITTED') => void
  const gate = new Promise<'COMMITTED'>((resolve) => {
    release = resolve
  })
  const persist = jest.fn(() => gate)
  const {authority, actors, apply, onCommit} = fixture({persist})
  const request = structuredClone(move)
  const first = authority.commit(request)
  request.operation.value = 99
  const retry = authority.commit(move)
  const stale = authority.commit({...move, commitId: 'stale'})
  const closed = authority.commit({...move, sessionId: 'b', baseRevision: 1})
  await Promise.resolve()
  actors.delete('b')
  expect(persist).toHaveBeenCalledTimes(1)
  expect(authority.snapshot()).toEqual({state: {box: 0}, revision: 0})
  expect(authority.history()).toEqual([])
  expect(onCommit).not.toHaveBeenCalled()
  release('COMMITTED')
  expect(await first).toEqual(await retry)
  expect(await stale).toMatchObject({status: 'CONFLICT'})
  expect(await closed).toMatchObject({status: 'PERMISSION_DENIED'})
  expect(authority.snapshot()).toEqual({state: {box: 1}, revision: 1})
  expect(apply).toHaveBeenCalledTimes(1)
  expect(persist).toHaveBeenCalledTimes(1)
  expect(onCommit).toHaveBeenCalledTimes(1)
})

test('lost acknowledgement pins one prepared entry until an exact retry resolves it', async () => {
  const disk = new Map<string, Entry>()
  const persist = jest.fn(async (entry: Entry) => {
    if (disk.has(entry.commitId)) return 'COMMITTED' as const
    disk.set(entry.commitId, entry)
    throw new Error('ack lost')
  })
  const {authority, apply, onCommit} = fixture({persist})
  await expect(authority.commit(move)).resolves.toMatchObject({
    status: 'UNKNOWN',
  })
  expect(authority.receipt('a', 'move')).toMatchObject({status: 'UNKNOWN'})
  expect(authority.snapshot().revision).toBe(0)
  expect(authority.history()).toEqual([])
  expect(onCommit).not.toHaveBeenCalled()
  await expect(
    authority.commit({...move, commitId: 'new'}),
  ).resolves.toMatchObject({status: 'LOCKED'})
  await expect(
    authority.commit({...move, baseRevision: 1}),
  ).resolves.toMatchObject({status: 'REJECTED'})
  await expect(authority.commit(move)).resolves.toMatchObject({
    status: 'COMMITTED',
    revision: 1,
  })
  expect(persist.mock.calls).toEqual([[disk.get('move')], [disk.get('move')]])
  expect(apply).toHaveBeenCalledTimes(1)
  expect(onCommit).toHaveBeenCalledTimes(1)
  expect(authority.history()).toEqual([disk.get('move')])
})

test('a definite refusal resolves an unknown undo without rolling back the scene', async () => {
  let uncertain = true
  const {authority, onCommit} = fixture({
    persist: async (entry) => {
      if (!('undoOf' in entry)) return 'COMMITTED'
      return uncertain ? 'UNKNOWN' : 'REJECTED'
    },
  })
  await authority.commit(move)
  await expect(authority.undo(undo)).resolves.toMatchObject({status: 'UNKNOWN'})
  uncertain = false
  await expect(authority.undo(undo)).resolves.toMatchObject({
    status: 'REJECTED',
  })
  expect(authority.receipt('a', 'undo')).toBeUndefined()
  expect(authority.snapshot()).toEqual({state: {box: 1}, revision: 1})
  expect(authority.history()).toHaveLength(1)
  expect(onCommit).toHaveBeenCalledTimes(1)
  await expect(
    authority.commit({...move, sessionId: 'b', baseRevision: 1}),
  ).resolves.toMatchObject({status: 'COMMITTED', revision: 2})
})

test('undo is a separate guarded commit and cannot cross another edit', async () => {
  const {authority} = fixture({persist: undefined})
  await authority.commit(move)
  await expect(
    authority.undo({...undo, sessionId: 'b'}),
  ).resolves.toMatchObject({status: 'PERMISSION_DENIED'})
  await expect(
    authority.undo({...undo, commitId: 'move'}),
  ).resolves.toMatchObject({status: 'REJECTED'})
  const receipt = await authority.undo(undo)
  expect(receipt).toEqual({status: 'COMMITTED', revision: 2, commitId: 'undo'})
  expect(await authority.undo(undo)).toEqual(receipt)
  expect(authority.snapshot()).toEqual({state: {box: 0}, revision: 2})
  expect(authority.history()[1]).toMatchObject({
    ...undo,
    before: {box: 1},
    after: {box: 0},
    reads: [
      {resourceId: 'mesh', version: 0},
      {resourceId: 'box', version: 1},
    ],
    writes: [{resourceId: 'box', version: 2}],
    receipt,
  })
  await authority.commit({...move, commitId: 'again', baseRevision: 2})
  await authority.commit({
    ...move,
    sessionId: 'b',
    baseRevision: 3,
    operation: {id: 'box', value: 2},
  })
  await expect(
    authority.undo({
      ...undo,
      commitId: 'late',
      undoOf: 'again',
      baseRevision: 4,
    }),
  ).resolves.toMatchObject({status: 'CONFLICT'})
  expect(authority.snapshot()).toEqual({state: {box: 2}, revision: 4})
})

test('external mutations or a failed observer cannot alter an acknowledged revision', async () => {
  const initial = {box: 0}
  const {authority} = fixture({
    initial,
    persist: async (entry) => {
      entry.after.box = 8
      return 'COMMITTED'
    },
    onCommit: (entry) => {
      entry.receipt.revision = 99
      throw new Error('observer failed')
    },
  })
  initial.box = 8
  const receipt = await authority.commit(move)
  expect(receipt).toMatchObject({status: 'COMMITTED', revision: 1})
  if (receipt.status === 'COMMITTED') receipt.revision = 8
  authority.snapshot().state.box = 8
  authority.history()[0].after.box = 8
  expect(authority.history()[0]).toMatchObject({
    before: {box: 0},
    after: {box: 1},
  })
  expect(authority.snapshot()).toEqual({state: {box: 1}, revision: 1})
  expect(authority.receipt('a', 'move')).toMatchObject({revision: 1})
})
