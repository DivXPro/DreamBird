import {bindEdit} from '../agent/editCommands'
import {editBridgeRegistry} from '../agent/editBridge'
import {createSharedClient} from './client'
import {createSharedAuthority} from './authority'
import {createLocalEditBus} from './editBus'
import {applySharedEdits} from './domain'
import {readScene} from './domainScene'
import {domainFixture} from './domainFixture'
import type {SharedActor, SharedEdit} from './shared'

const scene = 'outline'
const settings = {scene, actorId: 'alice'}
function command(id: string, ...args: unknown[]) {
  return bindEdit('collection:' + id, {operation: 'collection', args})
}
function data(state: unknown) {
  return JSON.parse(
    String(readScene(state).objects['Workbench / Outline'].data),
  )
}
const create = command('one', 'create', 'First', ['box', 'lamp'])
const second = command('two', 'create', 'Second', [])
const move = command('two', 'move', ['lamp', 'wall'])
const initial = [{id: 'one', name: 'First', members: ['Box', 'Lamp']}]
test('collection moves transfer ownership atomically and preserve names, order and undo after reopening', async () => {
  const state = domainFixture()
  const bus = createLocalEditBus({...settings, state})
  const rename = bindEdit('box', {operation: 'display_name', args: ['My Box']})
  expect(await bus.submit([create, rename], 0)).toMatchObject({ok: true})
  expect(await bus.submit([second, move], 1)).toMatchObject({ok: true})
  expect(data(bus.snapshot().state)).toEqual({
    names: {Box: 'My Box'},
    collections: [
      {...initial[0], members: ['Box']},
      {id: 'two', name: 'Second', members: ['Lamp', 'Wall']},
    ],
  })
  const reopened = createLocalEditBus({
    ...settings,
    state,
    restore: JSON.parse(JSON.stringify(bus.record())),
  })
  expect(await reopened.undo()).toMatchObject({ok: true})
  expect(data(reopened.snapshot().state).collections).toEqual(initial)
  expect(await reopened.redo()).toMatchObject({ok: true})
  expect(
    await reopened.submit(
      [
        command('one', 'delete'),
        command('two', 'remove', ['wall']),
        command('two', 'rename', 'Moved'),
      ],
      4,
    ),
  ).toMatchObject({ok: true})
  expect(data(reopened.snapshot().state).collections).toEqual([
    {id: 'two', name: 'Moved', members: ['Lamp']},
  ])
  expect(await reopened.undo()).toMatchObject({ok: true})
  expect(data(reopened.snapshot().state)).toEqual(data(bus.snapshot().state))
})
test('invalid membership and locked objects cannot be changed, even indirectly', () => {
  const state = applySharedEdits(domainFixture(), [create, second]).state
  for (const edit of [
    create,
    command('two', 'replace', ['box']),
    command('two', 'remove', ['lamp']),
    command('two', 'move', ['missing']),
    bindEdit('box', {operation: 'delete', args: []}),
  ])
    expect(() => applySharedEdits(state, [edit])).toThrow()
  expect(() => command('two', 'move', ['lamp', 'lamp'])).toThrow()
  expect(() => command('two', 'rename', ' ')).toThrow()
  const {objects} = readScene(state)
  objects.Box.locked = true
  expect(() => applySharedEdits(state, [move])).toThrow()
  expect(() => applySharedEdits(state, [command('one', 'delete')])).toThrow()
  objects['Workbench / Outline'].locked = true
  expect(() =>
    applySharedEdits(state, [command('two', 'rename', 'Empty')]),
  ).toThrow()
})
test('transfer leases cover both collections and every referenced member', () => {
  const state = applySharedEdits(domainFixture(), [create, second]).state
  const host = createSharedAuthority({scene, state, now: () => 5, ttl: 30})
  const alice: SharedActor = {scene, type: 'human', id: 'alice', session: 'a'}
  const bob: SharedActor = {...alice, id: 'bob', session: 'b'}
  const acquire = (actor: SharedActor, edit: SharedEdit) =>
    host.handle(actor, {
      kind: 'acquire',
      base: 0,
      incarnation: host.record().incarnation,
      intent: {kind: 'edit', edits: [edit]},
    })
  const agent: SharedActor = {
    scene,
    type: 'agent',
    id: 'bot',
    session: 'c',
    delegation: {
      from: 'alice',
      operations: ['collection'],
      resources: [
        'collection:two',
        'object:box',
        'outline:box',
        'object:lamp',
        'outline:lamp',
        'object:wall',
        'outline:wall',
      ],
      maxEdits: 1,
      expires: 500,
    },
  }
  expect(acquire(agent, move)).toMatchObject({code: 'DENIED'})
  expect(
    acquire(
      agent,
      command('two', 'assign', [
        ['two', ['lamp']],
        ['one', ['box']],
      ]),
    ),
  ).toMatchObject({code: 'DENIED'})
  const reservation = acquire(alice, move)
  if (!reservation.ok || !reservation.lease)
    throw Error(JSON.stringify(reservation))
  expect(acquire(bob, command('one', 'rename', 'Renamed'))).toMatchObject({
    code: 'LOCKED',
  })
  const {id, fence} = reservation.lease
  expect(
    host.handle(alice, {kind: 'commit', id, fence, requestId: 'transfer'}),
  ).toMatchObject({ok: true})
  expect(acquire(bob, command('one', 'rename', 'Renamed'))).toMatchObject({
    code: 'CONFLICT',
  })
})
test('delegated collection adapters use typed object IDs and model key tracks', async () => {
  const actor: SharedActor = {
    scene,
    type: 'agent',
    id: 'bot',
    session: 'c',
    delegation: {
      from: 'alice',
      operations: ['collection', 'transform_key'],
      resources: ['*'],
      maxEdits: 2,
      expires: 500,
    },
  }
  const host = createSharedAuthority({
    scene,
    state: domainFixture(),
    now: () => 5,
    ttl: 30,
  })
  const client = createSharedClient({
    transport: {
      async send(request) {
        return host.handle(actor, request)
      },
    },
  })
  try {
    await client.join()
    const registry = editBridgeRegistry(client)
    const run = (
      name: string,
      expectedRevision: number,
      args: Record<string, unknown>,
    ) =>
      registry.execute(
        name,
        {expectedRevision, ...args},
        {requestId: name, signal: new AbortController().signal},
      )
    const {id} = (await run('collections.create', 0, {
      name: 'Group',
      objectIds: ['model:Box', 'model:Wall'],
    })) as {id: string}
    await run('collections.update', 1, {
      id,
      name: 'Left',
      objectIds: ['model:Lamp'],
    })
    expect(data(host.record().state).collections).toEqual([
      {id, name: 'Left', members: ['Lamp']},
    ])
    expect(await run('collections.list', 2, {})).toEqual([
      {id, name: 'Left', objectIds: ['model:Lamp']},
    ])
    await run('collections.delete', 2, {id})
    const track = {objectId: 'model:Box', propPath: ['position', 'x']}
    await run('keyframes.set', 3, {...track, at: 1, value: 4})
    await run('keyframes.set', 4, {...track, at: 2, value: 9})
    await run('keyframes.set', 5, {...track, at: 1, value: 5})
    await run('keyframes.setCurve', 6, {
      ...track,
      from: 1,
      to: 2,
      curve: 'hold',
    })
    expect(await run('keyframes.list', 7, track)).toEqual([
      {position: 1, value: 5},
      {position: 2, value: 9},
    ])
  } finally {
    await client.close()
  }
})

test('a new axis track can be undone without dropping existing state', async () => {
  const state = domainFixture()
  const bus = createLocalEditBus({...settings, state})
  const first = bindEdit('box', {
    operation: 'transform_key',
    args: ['add_key', 'position.z', 'first', 1, 3],
  })
  expect(await bus.submit([first], 0)).toMatchObject({
    ok: true,
    receipt: {reversible: true},
  })
  expect(await bus.undo()).toMatchObject({ok: true})
  expect(bus.snapshot().state).toEqual(state)
  expect(await bus.redo()).toMatchObject({ok: true})
  expect(readScene(bus.snapshot().state).tracks.Box).toBeDefined()
})

test('tree visibility and order persist together, support undo and clean up deleted keys', async () => {
  const tree = (field: string, keys: string[]) =>
    bindEdit('scene:tree', {operation: 'tree_layout', args: [field, keys]})
  const bus = createLocalEditBus({...settings, state: domainFixture()})
  const view = () =>
    JSON.parse(
      String(
        readScene(bus.snapshot().state).objects['Workbench / Tree'].layout,
      ),
    )
  expect(
    await bus.submit(
      [tree('order', ['Lamp', 'Box']), tree('hidden', ['Box'])],
      0,
    ),
  ).toMatchObject({ok: true})
  expect(view()).toEqual({order: ['Lamp', 'Box'], hidden: ['Box']})
  expect(await bus.undo()).toMatchObject({ok: true})
  expect(view()).toEqual({order: [], hidden: []})
  expect(await bus.redo()).toMatchObject({ok: true})
  expect(await bus.submit([tree('hidden', ['Ghost'])], 3)).toMatchObject({
    ok: false,
  })
  expect(await bus.submit([tree('order', ['Box', 'Box'])], 3)).toMatchObject({
    ok: false,
  })
  expect(
    await bus.submit([bindEdit('box', {operation: 'delete', args: []})], 3),
  ).toMatchObject({ok: true})
  expect(view()).toEqual({order: ['Lamp'], hidden: []})
})
