import {geometryCache} from './geometryTransport'
import {createSharedAuthority, type AuthorityRecord} from './authority'
import {domainFixture, extrusion} from './domainFixture'
import {applySnapshotDelta} from './snapshotDelta'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {configureSharedModeling, sharedTargets} from './domain'
import type {
  SharedActor,
  SharedEdit,
  SharedIntent,
  SharedLease,
  SharedReceipt,
  SharedRequest,
  SharedResult,
} from './shared'

const scene = 'stage'
const alice: SharedActor = {scene, id: 'alice', type: 'human', session: 'a'}
const bob: SharedActor = {scene, id: 'bob', type: 'human', session: 'b'}
const grant = {
  from: 'alice',
  expires: 200,
  operations: ['position'],
  resources: ['object:box', 'transform:box'],
  maxEdits: 1,
}
const agent: SharedActor = {
  scene,
  id: 'agent',
  type: 'agent',
  session: 'bot',
  delegation: grant,
}

function move(uid: string, x: number): SharedEdit {
  return {uid, source: 'target | position(' + x + ', 0, 0)'}
}

function edit(...edits: SharedEdit[]): SharedIntent {
  return {kind: 'edit', edits}
}

function ok(result: SharedResult) {
  if (!result.ok) throw new Error(result.code + ' ' + result.message)
  return result
}

function transaction({id, fence}: SharedLease, requestId: string) {
  return {kind: 'commit' as const, id, fence, requestId}
}

function setup() {
  let time = 100
  const options = {scene, state: domainFixture(), now: () => time, ttl: 50}
  const authority = createSharedAuthority(options)
  const {record, handle} = authority
  const current = () => record().revision
  const reserve = (actor: SharedActor, base: number, intent: SharedIntent) =>
    handle(actor, {
      kind: 'acquire',
      base,
      intent,
      incarnation: record().incarnation,
    })
  const lease = (actor: SharedActor, base: number, intent: SharedIntent) =>
    ok(reserve(actor, base, intent)).lease!
  const run = (actor: SharedActor, intent: SharedIntent) => {
    const token = lease(actor, current(), intent)
    return ok(handle(actor, transaction(token, String(token.fence)))).receipt!
  }
  const inspect = () => ok(handle(alice, {kind: 'inspect'})).status!
  const position = (uid: string) =>
    sharedTargets(record().state).find((target) => target.uid === uid)!.position
  return {
    ...authority,
    options,
    reserve,
    lease,
    run,
    inspect,
    position,
    at: (timestamp: number) => {
      time = timestamp
    },
  }
}

test('volatile restart never gives a previous lease control over a new edit', () => {
  const old = setup().lease(alice, 0, edit(move('box', 3)))
  const next = setup()
  const live = next.lease(alice, 0, edit(move('lamp', 7)))
  expect(old.fence).toBe(live.fence)
  expect(old.id).not.toBe(live.id)
  for (const kind of ['renew', 'release', 'commit'] as const) {
    const result = next.handle(alice, {...transaction(old, 'stale'), kind})
    expect(result.ok).toBe(false)
  }
  expect(next.record().revision).toBe(0)
  expect(next.inspect().leases).toEqual([live])
  ok(next.handle(alice, transaction(live, 'fresh')))
  expect(next.position('lamp')).toEqual([7, 0, 0])
})

test('disjoint leases from one baseline apply to the latest state and leave independent stamps', () => {
  const {lease, handle, position, record, reserve} = setup()
  const a = lease(alice, 0, edit(move('box', 1)))
  const b = lease(bob, 0, edit(move('lamp', 4)))
  ok(handle(bob, transaction(b, 'bob')))
  ok(handle(alice, transaction(a, 'alice')))
  expect(position('box')).toEqual([1, 0, 0])
  expect(position('lamp')).toEqual([4, 0, 0])
  expect(record().versions).toMatchObject({
    'transform:box': {generation: 1, revision: 2},
    'transform:lamp': {generation: 1, revision: 1},
  })
  expect(reserve(alice, 0, edit(move('box', 9)))).toMatchObject({
    code: 'CONFLICT',
  })
  expect(reserve(bob, 1, edit(move('lamp', 8)))).toMatchObject({ok: true})
})

test('multi-target leases are atomic and neither user-supplied scopes nor changed targets can bypass them', () => {
  const {lease, reserve, handle, inspect, record, position} = setup()
  const intent = {
    ...edit(move('box', 1)),
    writes: ['transform:lamp'],
    reads: [],
  }
  const a = lease(alice, 0, intent)
  expect(a.writes).toContain('transform:box')
  expect(reserve(bob, 0, edit(move('lamp', 4), move('box', 1)))).toMatchObject({
    code: 'LOCKED',
  })
  expect(inspect().leases).toEqual([a])
  expect(
    reserve(bob, 0, edit(move('lamp', 4), move('missing', 4))),
  ).toMatchObject({code: 'INVALID'})
  const b = lease(bob, 0, edit(move('lamp', 4)))
  const request = transaction(a, 'move')
  expect(handle(alice, {...request, edits: [move('lamp', 3)]})).toMatchObject({
    code: 'INVALID',
  })
  expect(record().revision).toBe(0)
  ok(handle(alice, {...request, edits: [move('box', 7)]}))
  ok(handle(bob, transaction(b, 'move')))
  expect(position('box')).toEqual([7, 0, 0])
  expect(position('lamp')).toEqual([4, 0, 0])
})

test('renewal and takeover use the authority clock and bind the fence to an authenticated session', () => {
  const {lease, handle, at, inspect, reserve} = setup()
  const other = {...alice, session: 'other'}
  const intent = edit(move('box', 1))
  const a = lease(alice, 0, intent)
  const renew = {
    kind: 'renew' as const,
    id: a.id,
    fence: a.fence,
    expires: 100000,
  }
  expect(handle(other, renew)).toMatchObject({code: 'DENIED'})
  expect(handle(other, transaction(a, 'wrong'))).toMatchObject({code: 'DENIED'})
  expect(handle(other, {...renew, kind: 'release'})).toMatchObject({
    code: 'DENIED',
  })
  at(140)
  expect(ok(handle(alice, renew)).lease!.expires).toBe(190)
  at(189)
  expect(reserve(other, 0, intent)).toMatchObject({code: 'LOCKED'})
  at(190)
  const b = lease(other, 0, intent)
  expect(b.fence).toBeGreaterThan(a.fence)
  expect(handle(alice, renew)).toMatchObject({code: 'EXPIRED'})
  expect(handle(alice, transaction(a, 'old'))).toMatchObject({code: 'EXPIRED'})
  expect(inspect().leases).toEqual([b])
  ok(handle(other, {kind: 'leave'}))
  expect(inspect().leases).toEqual([])
})

test('fence reservation and scoped idempotency survive a restart, while active leases do not', () => {
  const {options} = setup()
  let saved: AuthorityRecord | undefined
  const notifications: SharedReceipt[] = []
  function start() {
    return createSharedAuthority({
      ...options,
      restore: saved,
      persist(record) {
        saved = record
      },
      notify(receipt) {
        notifications.push(receipt)
        throw new Error('subscriber unavailable')
      },
    })
  }
  const intent = edit(move('box', 1))
  const first = start()
  const acquire: SharedRequest = {
    kind: 'acquire',
    base: 0,
    intent,
    incarnation: first.record().incarnation,
  }
  const since = ok(first.handle(alice, {kind: 'snapshot'})).snapshot!
  const a = ok(first.handle(alice, acquire)).lease!
  const request = {...transaction(a, 'request'), edits: [move('box', 3)]}
  const result = ok(first.handle(alice, request))
  const next = {...acquire, base: 1}
  const outstanding = ok(first.handle(alice, next)).lease!
  expect(
    ok(first.handle(alice, {kind: 'snapshot', since})).delta,
  ).toMatchObject({base: 0, revision: 1})
  const second = start()
  expect(ok(second.handle(alice, {kind: 'snapshot', since})).snapshot).toEqual(
    ok(first.handle(alice, {kind: 'snapshot'})).snapshot,
  )
  expect(ok(second.handle(alice, {kind: 'inspect'})).status!.leases).toEqual([])
  const b = ok(second.handle(alice, next)).lease!
  expect(b.fence).toBeGreaterThan(outstanding.fence)
  expect(second.handle(alice, transaction(outstanding, 'stale'))).toMatchObject(
    {code: 'EXPIRED'},
  )
  const lookup: SharedRequest = {kind: 'receipt', requestId: 'request'}
  expect(second.handle(bob, lookup)).toMatchObject({code: 'UNKNOWN'})
  expect(second.handle(alice, lookup)).toEqual(result)
  expect(second.handle(alice, request)).toEqual(result)
  expect(
    second.handle(alice, {...request, edits: [move('box', 4)]}),
  ).toMatchObject({code: 'INVALID'})
  expect(second.record().audit).toEqual([result.receipt])
  expect(notifications).toEqual([result.receipt])
})

test('failed persistence leaves the state, history, receipt, and active lease ready to retry atomically', () => {
  const {options} = setup()
  const notifications: SharedReceipt[] = []
  let writable = false
  const {handle, record} = createSharedAuthority({
    ...options,
    persist(next) {
      if (next.revision && !writable) throw new Error('disk full')
    },
    notify(receipt) {
      notifications.push(receipt)
    },
  })
  const lease = ok(
    handle(alice, {
      kind: 'acquire',
      intent: edit(move('box', 1)),
      base: 0,
      incarnation: record().incarnation,
    }),
  ).lease!
  const before = record()
  const since = ok(handle(alice, {kind: 'snapshot'})).snapshot!
  const request = transaction(lease, 'retry')
  expect(handle(alice, request)).toMatchObject({code: 'OFFLINE'})
  expect(record()).toEqual(before)
  expect(notifications).toEqual([])
  expect(ok(handle(alice, {kind: 'snapshot', since})).delta).toMatchObject({
    base: 0,
    revision: 0,
    put: {},
    remove: [],
    versions: {},
  })
  writable = true
  const receipt = ok(handle(alice, request)).receipt
  expect(notifications).toEqual([receipt])
  expect(record().revision).toBe(1)
  const tracked = ok(handle(alice, {kind: 'snapshot', since}))
  expect(tracked.delta).toMatchObject({base: 0, revision: 1})
  expect(handle(alice, request)).toEqual({ok: true, receipt})
  expect(handle(alice, {kind: 'snapshot', since})).toEqual(tracked)
  expect(notifications).toEqual([receipt])
})

test('personal undo and redo preserve unrelated work across multiple steps and clear redo after a new edit', () => {
  const {run, position, reserve, record} = setup()
  const original = run(alice, edit(move('box', 1)))
  run(alice, edit(move('box', 2)))
  run(bob, edit(move('lamp', 5)))
  run(alice, {kind: 'undo'})
  expect(position('box')).toEqual([1, 0, 0])
  expect(run(alice, {kind: 'undo'}).linked).toBe(original.requestId)
  expect(position('box')).toEqual([0, 0, 0])
  run(bob, edit(move('lamp', 6)))
  run(alice, {kind: 'redo'})
  run(alice, {kind: 'redo'})
  expect(position('box')).toEqual([2, 0, 0])
  expect(position('lamp')).toEqual([6, 0, 0])
  run(alice, {kind: 'undo'})
  run(alice, edit(move('box', 7)))
  expect(reserve(alice, record().revision, {kind: 'redo'})).toMatchObject({
    code: 'BOUNDARY',
  })
})

test('issuer can undo a delegated batch after restart without granting access to personal history', () => {
  const {run, options, record, reserve, position} = setup()
  const delegated: SharedActor = {
    ...agent,
    delegation: {...grant, issuerHistory: true, maxEdits: 2},
  }
  run(alice, edit(move('box', 1)))
  expect(reserve(delegated, 1, {kind: 'undo'})).toMatchObject({code: 'DENIED'})
  const receipt = run(delegated, edit(move('box', 2), move('box', 3)))
  expect(receipt).toMatchObject({
    actor: {id: agent.id, type: 'agent'},
    from: alice.id,
    issuerHistory: true,
  })
  expect(position('box')).toEqual([3, 0, 0])
  expect(reserve(bob, 2, {kind: 'undo'})).toMatchObject({code: 'BOUNDARY'})
  const reopened = createSharedAuthority({...options, restore: record()})
  for (const kind of ['undo', 'redo'] as const) {
    const {revision, incarnation} = reopened.record()
    const lease = ok(
      reopened.handle(alice, {
        kind: 'acquire',
        base: revision,
        incarnation,
        intent: {kind},
      }),
    ).lease!
    const result = ok(reopened.handle(alice, transaction(lease, kind)))
    expect(result.receipt?.linkedRevision).toBe(2)
    const box = sharedTargets(reopened.record().state).find(
      (target) => target.uid === 'box',
    )
    expect(box?.position).toEqual([kind === 'undo' ? 1 : 3, 0, 0])
  }
  expect(
    createSharedAuthority({...options, restore: reopened.record()}).record(),
  ).toEqual(reopened.record())
})

test('placement and transform are a single reversible delegated edit', () => {
  const {run, record, options, position} = setup()
  const delegated: SharedActor = {
    ...agent,
    delegation: {
      ...grant,
      issuerHistory: true,
      maxEdits: 2,
      operations: ['place_primitive', 'position'],
      resources: ['*'],
    },
  }
  const before = record().state
  const receipt = run(
    delegated,
    edit(
      {
        uid: 'fresh',
        source: 'target | place_primitive("box", [0,0,0], name="Fresh")',
      },
      move('fresh', 3),
    ),
  )
  expect(receipt.reversible).toBe(true)
  expect(position('fresh')).toEqual([3, 0, 0])
  const placed = record().state
  run(alice, {kind: 'undo'})
  expect(record().state).toEqual(before)
  run(alice, {kind: 'redo'})
  expect(record().state).toEqual(placed)
  expect(
    createSharedAuthority({...options, restore: record()}).record().state,
  ).toEqual(placed)
})

test('a remote ABA change blocks multi-resource undo even after a more recent personal edit is undone', () => {
  const {run, position, reserve, record} = setup()
  run(alice, edit(move('box', 1), move('lamp', 7)))
  run(bob, edit(move('box', 2)))
  run(bob, edit(move('box', 1)))
  run(alice, edit(move('box', 3)))
  run(alice, {kind: 'undo'})
  expect(reserve(alice, record().revision, {kind: 'undo'})).toMatchObject({
    code: 'CONFLICT',
  })
  expect(position('box')).toEqual([1, 0, 0])
  expect(position('lamp')).toEqual([7, 0, 0])
})

test('agent grants constrain operations, dependencies, target count and commit-time permissions', () => {
  const {lease, handle, reserve, inspect, revoke, at, record} = setup()
  const intent = edit(move('box', 1))
  const narrowed = {
    ...agent,
    delegation: {...grant, resources: ['transform:box']},
  }
  const removed = {...agent, delegation: {...grant, operations: []}}
  for (const actor of [
    undefined,
    {...alice, scene: 'elsewhere'},
    {...agent, delegation: undefined},
    narrowed,
    removed,
  ])
    expect(
      handle(actor, {
        kind: 'acquire',
        intent,
        base: 0,
        incarnation: record().incarnation,
      }),
    ).toMatchObject({
      code: 'DENIED',
    })
  expect(reserve(agent, 0, edit(move('lamp', 1)))).toMatchObject({
    code: 'DENIED',
  })
  expect(reserve(agent, 0, edit(move('box', 1), move('box', 2)))).toMatchObject(
    {code: 'DENIED'},
  )
  const a = lease(agent, 0, intent)
  expect(handle(removed, transaction(a, 'denied'))).toMatchObject({
    code: 'DENIED',
  })
  revoke(agent)
  expect(inspect().leases).toEqual([])
  at(180)
  const b = lease(agent, 0, intent)
  expect(b.expires).toBe(grant.expires)
  at(200)
  expect(handle(agent, transaction(b, 'expired'))).toMatchObject({
    code: 'DENIED',
  })
  expect(inspect().leases).toEqual([])
})

test('preflight enforces the scene lifetime, access and current contention without reserving anything', () => {
  const {handle, record, lease, inspect} = setup()
  const before = record()
  const check = {
    kind: 'preflight' as const,
    base: 0,
    incarnation: before.incarnation,
    intent: edit(move('box', 2)),
  }
  expect(handle(agent, check)).toMatchObject({
    ok: true,
    scope: {writes: ['transform:box']},
  })
  expect(
    handle(agent, {...check, intent: edit(move('lamp', 3))}),
  ).toMatchObject({code: 'DENIED'})
  expect(
    handle(agent, {
      ...check,
      kind: 'acquire',
      incarnation: setup().record().incarnation,
    }),
  ).toMatchObject({code: 'CONFLICT'})
  expect(record()).toEqual(before)
  expect(inspect().leases).toEqual([])
  const held = lease(alice, 0, check.intent)
  expect(handle(agent, check)).toMatchObject({code: 'LOCKED'})
  const reader = {...alice, canEdit: false}
  expect(handle(reader, transaction(held, 'revoked'))).toMatchObject({
    code: 'DENIED',
  })
  expect(ok(handle(reader, {kind: 'inspect'})).status).toMatchObject({
    canEdit: false,
    leases: [],
  })
  expect(handle(reader, {...check, kind: 'acquire'})).toMatchObject({
    code: 'DENIED',
  })
  expect(record().revision).toBe(0)
})

test('a new delegator cannot inherit a previous lease, history or receipt for the same agent ID', () => {
  const {lease, handle, reserve, record} = setup()
  const next = {...agent, delegation: {...grant, from: 'bob'}}
  const a = lease(agent, 0, edit(move('box', 3)))
  expect(handle(next, transaction(a, 'same'))).toMatchObject({code: 'DENIED'})
  ok(handle(agent, transaction(a, 'same')))
  expect(handle(next, {kind: 'receipt', requestId: 'same'})).toMatchObject({
    code: 'UNKNOWN',
  })
  expect(reserve(next, 1, {kind: 'undo'})).toMatchObject({code: 'BOUNDARY'})
  const b = lease(next, 1, edit(move('box', 4)))
  ok(handle(next, transaction(b, 'same')))
  expect(reserve(agent, 2, {kind: 'undo'})).toMatchObject({code: 'CONFLICT'})
  const undo = lease(next, 2, {kind: 'undo'})
  ok(handle(next, transaction(undo, 'reverse')))
  expect(record().audit[2]).toMatchObject({
    from: 'bob',
    linked: 'same',
    linkedRevision: 2,
  })
})

test('agent undo is independent of its delegator, and remote related edits block redo', () => {
  const {run, reserve, record, position} = setup()
  const receipt = run(agent, edit(move('box', 1)))
  expect(receipt).toMatchObject({
    actor: {id: 'agent', session: 'bot', type: 'agent'},
    from: 'alice',
    operations: ['position'],
  })
  expect(receipt.actor).not.toHaveProperty('delegation')
  expect(reserve(alice, 1, {kind: 'undo'})).toMatchObject({code: 'BOUNDARY'})
  expect(run(agent, {kind: 'undo'}).linked).toBe(receipt.requestId)
  run(alice, edit(move('box', 5)))
  expect(reserve(agent, record().revision, {kind: 'redo'})).toMatchObject({
    code: 'CONFLICT',
  })
  expect(position('box')).toEqual([5, 0, 0])
})

test('presence and returned values stay isolated from persisted authority state', () => {
  const {handle, record, inspect, at} = setup()
  const before = record()
  ok(handle(agent, {kind: 'presence', selection: ['box'], action: 'position'}))
  const status = inspect()
  expect(status.peers).toEqual([
    {
      id: 'agent',
      session: 'bot',
      type: 'agent',
      selection: ['box'],
      action: 'position',
    },
  ])
  status.peers[0].selection.pop()
  expect(inspect().peers[0].selection).toEqual(['box'])
  const snapshot = ok(handle(alice, {kind: 'snapshot'})).snapshot!
  snapshot.versions['transform:box'] = {generation: 9, revision: 9}
  at(150)
  expect(inspect().peers).toEqual([])
  expect(record()).toEqual(before)
})

test('an undo cannot switch targets if another session advances the same author history', () => {
  const {lease, handle, run, position} = setup()
  run(alice, edit(move('box', 1)))
  const pending = lease(alice, 1, {kind: 'undo'})
  run({...alice, session: 'desktop'}, edit(move('lamp', 4)))
  expect(handle(alice, transaction(pending, 'stale'))).toMatchObject({
    code: 'CONFLICT',
  })
  expect(position('lamp')).toEqual([4, 0, 0])
  expect(position('box')).toEqual([1, 0, 0])
})

test('multi-resource history survives a restart and a lost undo lease does not advance the stack', () => {
  const {lease, handle, run, at, options, record} = setup()
  const first = run(alice, edit(move('box', 1), move('lamp', 7)))
  const pending = lease(alice, 1, {kind: 'undo'})
  at(150)
  expect(handle(alice, transaction(pending, 'late'))).toMatchObject({
    code: 'EXPIRED',
  })
  const second = createSharedAuthority({...options, restore: record()})
  const acquired = ok(
    second.handle(alice, {
      kind: 'acquire',
      base: 1,
      intent: {kind: 'undo'},
      incarnation: record().incarnation,
    }),
  ).lease!
  const undone = ok(second.handle(alice, transaction(acquired, 'undo')))
    .receipt!
  expect(undone.linked).toBe(first.requestId)
  expect(undone.writes.slice().sort()).toEqual(first.writes.slice().sort())
  expect(sharedTargets(second.record().state)).toEqual(
    sharedTargets(options.state),
  )
})

test('exclusive deletion and recreation fence stale revisions and personal undo across generations', () => {
  const {lease, handle, run, reserve, record} = setup()
  run(alice, edit(move('box', 1)))
  const remove = edit({uid: 'box', source: 'target | delete()'})
  const create = edit({uid: 'box', source: 'target = mesh(name="Box")'})
  const held = lease(bob, 1, remove)
  expect(reserve(alice, 1, edit(move('lamp', 2)))).toMatchObject({
    code: 'LOCKED',
  })
  ok(handle(bob, transaction(held, 'remove')))
  expect(record().versions['object:box'].generation).toBe(2)
  run(bob, create)
  expect(record().versions['object:box']).toEqual({generation: 3, revision: 3})
  expect(reserve(alice, 1, edit(move('box', 2)))).toMatchObject({
    code: 'CONFLICT',
  })
  expect(reserve(alice, 3, {kind: 'undo'})).toMatchObject({code: 'BOUNDARY'})
  expect(reserve(bob, 3, {kind: 'undo'})).toMatchObject({code: 'BOUNDARY'})
})

test('a dependency read conflicts with both ongoing and already committed transform writes', () => {
  const wasm = readFileSync(resolve(__dirname, '../modeling/kernel.wasm'))
  configureSharedModeling(
    new WebAssembly.Instance(new WebAssembly.Module(wasm)),
  )
  const {lease, handle, reserve} = setup()
  const editGeometry = edit({uid: 'box', source: 'target | bevel(0.1)'})
  const held = lease(alice, 0, edit(move('box', 1)))
  expect(reserve(bob, 0, editGeometry)).toMatchObject({code: 'LOCKED'})
  ok(handle(alice, transaction(held, 'position')))
  expect(reserve(bob, 0, editGeometry)).toMatchObject({code: 'CONFLICT'})
})

test.each(['rotate', 'scale'])(
  'final %s parameters cannot switch transform operations',
  (operation) => {
    const {lease, handle, record} = setup()
    const transform = (x: number) => ({
      uid: 'box',
      source: 'target | ' + operation + '(' + x + ', 1, 1)',
    })
    const held = lease(alice, 0, edit(transform(1)))
    const commit = transaction(held, 'final')
    expect(handle(alice, {...commit, edits: [move('box', 2)]})).toMatchObject({
      code: 'INVALID',
    })
    ok(handle(alice, {...commit, edits: [transform(3)]}))
    const state = record().state as ReturnType<typeof domainFixture>
    const props = state.sheetsById.Scene.staticOverrides.byObject.Box
    const value = operation === 'rotate' ? Math.PI / 60 : 3
    const transformValue = props[
      operation === 'rotate' ? 'rotation' : 'scale'
    ] as {x: number}
    expect(transformValue.x).toBeCloseTo(value, 8)
  },
)

test('one-step and combined deltas reconstruct domain transactions, including rename and replacement generations', () => {
  const wasm = readFileSync(resolve(__dirname, '../modeling/kernel.wasm'))
  configureSharedModeling(
    new WebAssembly.Instance(new WebAssembly.Module(wasm)),
  )
  const authority = setup()
  const full = () => ok(authority.handle(alice, {kind: 'snapshot'})).snapshot!
  const delta = (revision: number) =>
    ok(
      authority.handle(alice, {kind: 'snapshot', since: {...cursor, revision}}),
    ).delta!
  const initial = full()
  const {scene, incarnation, revision} = initial
  const cursor = {scene, incarnation, revision}
  const a = authority.lease(alice, 0, edit(move('box', 4)))
  const b = authority.lease(bob, 0, edit(move('lamp', 6)))
  ok(authority.handle(alice, transaction(a, 'independent-a')))
  ok(authority.handle(bob, transaction(b, 'independent-b')))
  expect(applySnapshotDelta(initial, delta(0))).toStrictEqual(full())
  for (const intent of [
    edit({uid: 'box', source: 'target | material("#fff111",roughness=0.2)'}),
    edit({uid: 'panel', source: extrusion}),
    edit({uid: 'actor', source: 'target | fk("Head",[0,0,3,4])'}),
    edit({uid: 'film', source: 'target | move_strip("slide","main",start=2)'}),
    edit({uid: 'box', source: 'target | name("Renamed")'}, move('lamp', 8)),
    edit({uid: 'box', source: 'target | delete()'}),
    edit({uid: 'box', source: 'target = mesh(name="Renamed")'}),
    edit(
      {uid: 'box', source: 'target | delete()'},
      {uid: 'box', source: 'target = mesh(name="Box")'},
    ),
  ]) {
    const before = full()
    const receipt = authority.run(alice, intent)
    const patch = delta(before.revision)
    expect(patch).toBeDefined()
    expect(Object.keys(patch.versions)).toEqual(receipt.writes)
    expect(applySnapshotDelta(before, patch)).toStrictEqual(full())
  }
  const combined = delta(0)
  expect(applySnapshotDelta(initial, combined)).toStrictEqual(full())
  expect(combined.versions['object:box'].generation).toBe(5)
  expect(combined.remove).toContain('Renamed')
  expect(combined.put.Box).toBeDefined()
  combined.put.Box.position = 'local mutation'
  combined.versions['object:box'].generation = 8
  expect(applySnapshotDelta(initial, delta(0))).toStrictEqual(full())
})

test('cursor validation, history eviction and oversized changes use the proper response path', () => {
  const authority = setup()
  const snapshot = () =>
    ok(authority.handle(alice, {kind: 'snapshot'})).snapshot!
  const initial = snapshot()
  const {scene, incarnation, revision} = initial
  const since = {scene, incarnation, revision}
  expect(authority.handle(alice, {kind: 'snapshot', since})).toStrictEqual({
    ok: true,
    delta: {...since, base: 0, put: {}, remove: [], versions: {}},
  })
  for (const cursor of [
    {...since, revision: 1},
    {...since, scene: 'another-scene'},
    {...since, incarnation: 'another-incarnation'},
  ]) {
    expect(
      authority.handle(alice, {kind: 'snapshot', since: cursor}),
    ).toStrictEqual({ok: true, snapshot: initial})
  }
  for (const cursor of [
    {...since, revision: -1},
    {...since, incarnation: ''},
    {...since, revision: Number.MAX_SAFE_INTEGER + 1},
  ]) {
    expect(
      authority.handle(alice, {kind: 'snapshot', since: cursor}),
    ).toMatchObject({code: 'INVALID'})
  }
  for (let i = 1; i <= 129; i++) authority.run(alice, edit(move('box', i)))
  expect(authority.handle(alice, {kind: 'snapshot', since})).toStrictEqual({
    ok: true,
    snapshot: snapshot(),
  })
  const available = {...since, revision: 1}
  expect(
    ok(authority.handle(alice, {kind: 'snapshot', since: available})).delta
      ?.revision,
  ).toBe(129)

  const oversized = domainFixture()
  const objects = oversized.sheetsById.Scene.staticOverrides.byObject
  const placements = JSON.parse(String(objects.Placements.list)) as unknown[]
  for (let i = 0; i < 1400; i++) {
    const key = 'Additional Mesh ' + '界'.repeat(230) + i
    placements.push({
      key,
      position: {x: i, y: 0, z: 0},
      procedural: {schema: 1, uid: 'additional-mesh-' + i},
    })
    objects[key] = objects.Box
  }
  objects.Placements.list = JSON.stringify(placements)
  const host = createSharedAuthority({...authority.options, state: oversized})
  const big = ok(host.handle(alice, {kind: 'snapshot'})).snapshot!
  const lease = ok(
    host.handle(alice, {
      kind: 'acquire',
      incarnation: big.incarnation,
      base: 0,
      intent: edit({uid: 'new-mesh', source: 'target = mesh(name="New Mesh")'}),
    }),
  ).lease!
  ok(host.handle(alice, transaction(lease, 'oversized')))
  const {incarnation: generation} = big
  expect(
    ok(
      host.handle(alice, {
        kind: 'snapshot',
        since: {...since, incarnation: generation},
      }),
    ).snapshot?.revision,
  ).toBe(1)
})

test('structured rejection and audit expose the observation context without credentials', () => {
  const authority = setup()
  const secret = 'credential-must-never-appear'
  const human = {...alice, token: secret}
  const delegated = {...agent, token: secret}
  const {incarnation} = authority.record()
  const lease = authority.lease(delegated, 0, edit(move('box', 3)))
  const locked = authority.reserve(human, 0, edit(move('box', 4)))
  expect(locked).toMatchObject({
    ok: false,
    code: 'LOCKED',
    nextAction: 'inspect',
    details: {
      revision: 0,
      incarnation,
      resources: expect.arrayContaining(['transform:box']),
      targets: ['box'],
    },
  })
  if (locked.ok || !locked.details) throw new Error('Missing refusal details')
  const reportedTargets = locked.details.targets as string[]
  reportedTargets.push('foreign target')
  expect(authority.inspect().leases[0].targets).toEqual(['box'])
  expect(authority.reserve(human, 0, edit(move('box', 4)))).toMatchObject({
    code: 'LOCKED',
    details: {targets: ['box']},
  })
  const receipt = ok(
    authority.handle(delegated, transaction(lease, 'auditable')),
  ).receipt
  expect(receipt).toEqual({
    requestId: 'auditable',
    reversible: true,
    revision: 1,
    base: 0,
    actor: {id: 'agent', type: 'agent', scene, session: 'bot'},
    from: 'alice',
    time: 100,
    operations: ['position'],
    reads: expect.arrayContaining(['object:box']),
    writes: ['transform:box'],
    result: 'COMMITTED',
  })
  expect(JSON.stringify(authority.record().audit)).not.toMatch(
    /credential-must-never-appear|token|delegation/,
  )
  expect(authority.reserve(human, 0, edit(move('box', 4)))).toMatchObject({
    code: 'CONFLICT',
    nextAction: 'observe',
    details: {
      base: 0,
      revision: 1,
      incarnation,
      resources: ['transform:box'],
      targets: ['box'],
    },
  })
  expect(authority.handle(human, transaction(lease, 'late'))).toMatchObject({
    code: 'EXPIRED',
    nextAction: 'acquire',
    details: {revision: 1, incarnation},
  })
})

test('restart rejects torn audit, request, version and personal history indices', () => {
  const {options, run, record} = setup()
  run(alice, edit(move('box', 1)))
  run(bob, edit(move('lamp', 2)))
  run(alice, {kind: 'undo'})
  const restart = (restore: AuthorityRecord) =>
    createSharedAuthority({...options, restore})
  expect(restart(record()).record()).toEqual(record())
  const mutations: ((data: AuthorityRecord) => void)[] = [
    (data) => data.revision--,
    (data) => data.audit.pop(),
    (data) => Object.values(data.requests)[0].revision++,
    (data) => Object.values(data.versions)[0].revision--,
    (data) => (Object.values(data.histories)[0].redo[0].revision = 2),
    (data) => (data.audit[2].linkedRevision = 2),
    (data) => (data.reservedFence = -1),
  ]
  for (const mutate of mutations) {
    const copy = record()
    mutate(copy)
    expect(() => restart(copy)).toThrow('Inconsistent authority record')
  }
})

test('restart checks the order of undo and redo against the author audit', () => {
  const {options, run, record} = setup()
  run(alice, edit(move('box', 1)))
  run(alice, edit(move('box', 2)))
  for (const side of ['undo', 'redo'] as const) {
    const restore = record()
    Object.values(restore.histories)[0][side].reverse()
    expect(() => createSharedAuthority({...options, restore})).toThrow(
      'Inconsistent authority record',
    )
    if (side === 'undo') {
      run(alice, {kind: 'undo'})
      run(alice, {kind: 'undo'})
    }
  }
})

test('material history preserves missing overrides across restart and refuses another owner’s later edit', () => {
  const {options, run, record} = setup()
  const original = record().state
  const paint = (color: string) =>
    edit({
      uid: 'box',
      source: 'target | material("' + color + '",roughness=0.35,opacity=0.5)',
    })
  expect(run(alice, paint('#123456')).reversible).toBe(true)
  const colored = record().state
  const restarted = createSharedAuthority({...options, restore: record()})
  function apply(kind: 'undo' | 'redo') {
    const {revision: base, incarnation} = restarted.record()
    const token = ok(
      restarted.handle(alice, {
        kind: 'acquire',
        base,
        incarnation,
        intent: {kind},
      }),
    ).lease!
    return ok(restarted.handle(alice, transaction(token, kind)))
  }
  apply('undo')
  expect(restarted.record().state).toStrictEqual(original)
  apply('redo')
  expect(restarted.record().state).toStrictEqual(colored)
  expect(restarted.record().revision).toBe(3)
  const other = setup()
  other.run(alice, paint('#123456'))
  other.run(bob, paint('#bb0000'))
  expect(other.reserve(alice, 2, {kind: 'undo'})).toMatchObject({
    code: 'CONFLICT',
  })
})

test('restart checks stored inverse payloads and permits legacy steps without a checksum', () => {
  const {run, record, options} = setup()
  run(alice, edit(move('lamp', 12), move('box', 9)))
  run(alice, {kind: 'undo'})
  const stored = record()
  const [step] = Object.values(stored.histories)[0].redo
  const original = step.inverse[0]
  step.inverse[0] = move('box', 88)
  expect(() => createSharedAuthority({...options, restore: stored})).toThrow()
  step.inverse[0] = original
  delete step.digest
  expect(createSharedAuthority({...options, restore: stored}).record()).toEqual(
    stored,
  )
  step.inverse[0] = move('lamp', 0)
  expect(() => createSharedAuthority({...options, restore: stored})).toThrow()
})

test('binary replies authenticate before returning detached full and incremental frames', () => {
  const {handle, snapshotReply, run, at} = setup()
  const cache = geometryCache()
  const viewer = {...alice, canEdit: false}
  const full = ok(handle(viewer, {kind: 'snapshot'}))
  const initial = full.snapshot!
  const first = snapshotReply(viewer, undefined, [])
  if (!(first instanceof Uint8Array)) throw Error('Expected a binary snapshot')
  expect(cache().decode(new Uint8Array(first).buffer)).toEqual(full)
  first.fill(0)
  const hot = cache()
  const fresh = snapshotReply(viewer, undefined, hot.known)
  if (!(fresh instanceof Uint8Array)) throw Error('Expected a packed snapshot')
  expect(fresh.length).toBeLessThan(first.length)
  expect(hot.decode(new Uint8Array(fresh).buffer)).toEqual(full)
  expect(snapshotReply(undefined, undefined, [])).toMatchObject({
    code: 'DENIED',
  })
  expect(
    snapshotReply({...alice, scene: 'other'}, undefined, []),
  ).toMatchObject({code: 'DENIED'})
  expect(snapshotReply(viewer, {...initial, revision: -1}, [])).toMatchObject({
    code: 'INVALID',
  })
  expect(snapshotReply(viewer, initial, [])).toEqual(
    handle(viewer, {kind: 'snapshot', since: initial}),
  )
  run(bob, edit(move('panel', 7)))
  const changed = snapshotReply(viewer, initial, hot.known)
  if (!(changed instanceof Uint8Array)) throw Error('Expected a binary delta')
  const delta = ok(hot.decode(new Uint8Array(changed).buffer)).delta
  expect(delta).toBeDefined()
  expect(applySnapshotDelta(initial, delta)).toEqual(
    ok(handle(viewer, {kind: 'snapshot'})).snapshot,
  )
  at(grant.expires)
  expect(snapshotReply(agent, undefined, [])).toMatchObject({code: 'DENIED'})
})
