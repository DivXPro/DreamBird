import {createAsyncSharedAuthority, type AuthorityRecord} from './authority'
import {domainFixture} from './domainFixture'
import type {SharedActor, SharedLease, SharedResult} from './shared'

const scene = 'stage'
const actor: SharedActor = {scene, id: 'alice', session: 'a', type: 'human'}

function gate() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return {promise, resolve}
}

function ok(reply: SharedResult) {
  if (!reply.ok) throw new Error(reply.message)
  return reply
}

function setup() {
  let time = 1
  const notify = jest.fn()
  const persist = jest.fn(async (_record: AuthorityRecord) => {})
  const options = {
    scene,
    state: domainFixture(),
    now: () => time,
    ttl: 50,
    persist,
    notify,
  }
  const authority = createAsyncSharedAuthority(options)
  const acquire = {
    kind: 'acquire' as const,
    incarnation: authority.record().incarnation,
    base: 0,
    intent: {
      kind: 'edit' as const,
      edits: [{uid: 'box', source: 'target | position(2, 0, 0)'}],
    },
  }
  return {
    ...authority,
    acquire,
    options,
    persist,
    notify,
    at: (t: number) => {
      time = t
    },
  }
}

function commit({id, fence}: SharedLease) {
  return {kind: 'commit' as const, id, fence, requestId: 'move'}
}

test('a failed range write issues no lease and a slow reservation starts TTL on publication', async () => {
  const {handle, record, persist, acquire, at} = setup()
  persist.mockRejectedValueOnce(new Error('disk'))
  expect(await handle(actor, acquire)).toMatchObject({code: 'OFFLINE'})
  expect(record().reservedFence).toBe(0)
  expect(ok(await handle(actor, {kind: 'inspect'})).status!.leases).toEqual([])
  const started = gate(),
    release = gate()
  persist.mockImplementationOnce(async () => {
    started.resolve()
    await release.promise
  })
  const pending = handle(actor, acquire)
  await started.promise
  expect(record().reservedFence).toBe(0)
  at(101)
  release.resolve()
  expect(ok(await pending).lease).toMatchObject({fence: 1, expires: 151})
  expect(record().reservedFence).toBe(1024)
})

test('queued reads and retries observe one durable commit, including after restart', async () => {
  const {handle, record, snapshot, acquire, notify, persist, options} = setup()
  const request = commit(ok(await handle(actor, acquire)).lease!)
  const before = record()
  const started = gate(),
    release = gate()
  persist.mockImplementationOnce(async () => {
    started.resolve()
    await release.promise
  })
  const pending = handle(actor, request)
  await started.promise
  const retry = handle(actor, request)
  const receipt = handle(actor, {kind: 'receipt', requestId: request.requestId})
  request.requestId = 'changed'
  expect(record()).toEqual(before)
  expect(snapshot().revision).toBe(0)
  expect(notify).not.toHaveBeenCalled()
  release.resolve()
  const result = await pending
  expect(ok(result).receipt).toMatchObject({revision: 1, requestId: 'move'})
  expect(await retry).toEqual(result)
  expect(await receipt).toEqual(result)
  const restore = persist.mock.calls[1][0]
  expect(record()).toEqual(restore)
  const next = createAsyncSharedAuthority({...options, restore})
  expect(await next.handle(actor, {...request, requestId: 'move'})).toEqual(
    result,
  )
  expect(persist).toHaveBeenCalledTimes(2)
  expect(notify).toHaveBeenCalledTimes(1)
  expect(
    ok(await next.handle(actor, {...acquire, base: 1})).lease!.fence,
  ).toBeGreaterThan(restore.reservedFence)
})

test('commit rejection keeps history, snapshots and the live lease intact for retry', async () => {
  const {handle, record, snapshot, acquire, notify, persist} = setup()
  const lease = ok(await handle(actor, acquire)).lease!
  const request = commit(lease)
  const before = record()
  persist.mockImplementationOnce(async (candidate) => {
    candidate.audit.length = 0
    throw new Error('disk')
  })
  expect(await handle(actor, request)).toMatchObject({code: 'OFFLINE'})
  expect(record()).toEqual(before)
  expect(snapshot().revision).toBe(0)
  expect(
    await handle(actor, {kind: 'receipt', requestId: 'move'}),
  ).toMatchObject({code: 'UNKNOWN'})
  expect(ok(await handle(actor, {kind: 'inspect'})).status!.leases).toEqual([
    lease,
  ])
  expect(notify).not.toHaveBeenCalled()
  expect(ok(await handle(actor, request)).receipt!.revision).toBe(1)
  expect(notify).toHaveBeenCalledTimes(1)
})
