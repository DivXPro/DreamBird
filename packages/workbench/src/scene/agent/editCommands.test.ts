import {createAgentEditApi, bindEdit, type EditCommand} from './editCommands'
import {domainFixture} from '../collaboration/domainFixture'
import {createLocalEditBus, createSharedEditBus} from '../collaboration/editBus'
import {createSharedAuthority} from '../collaboration/authority'
import {createHeadlessSession} from '../collaboration/headless'
import {createLocalEditClient} from '../collaboration/localEditClient'
import type {SharedActor} from '../collaboration/shared'

const move: EditCommand = {uid: 'box', operation: 'position', args: [3, 2, 1]}
const strip: EditCommand = {
  uid: 'film',
  operation: 'move_strip',
  args: ['slide', 'main'],
  options: {start: 2},
}
const settings = {scene: 'stage', actorId: 'alice'}

test('each concurrent local edit publishes its own revision and receipt', async () => {
  const client = createLocalEditClient({...settings, state: domainFixture()})
  const seen: number[][] = []
  client.subscribe(({snapshot, receipt}) => {
    if (snapshot && receipt) seen.push([snapshot.revision, receipt.revision])
  })
  const requests = ['box', 'panel'].map((uid) =>
    client.submit([bindEdit(uid, move)], 0),
  )
  const results = await Promise.all(requests)
  expect(seen).toEqual([
    [1, 1],
    [2, 2],
  ])
  for (const result of results) {
    if (!result.ok || !result.receipt) throw new Error('Expected a receipt')
    expect(await client.receipt(result.receipt.requestId)).toEqual({
      ok: true,
      receipt: result.receipt,
    })
  }
  await client.close()
  expect(await client.submit([bindEdit(move.uid, move)], 2)).toMatchObject({
    ok: false,
    code: 'DISABLED',
  })
})

test('Agent commands and Pipe produce identical tracks, poses and transforms after reopening', async () => {
  const local = createLocalEditBus({...settings, state: domainFixture()})
  const agent = createAgentEditApi(local)
  const pose: EditCommand = {
    uid: 'actor',
    operation: 'fk',
    args: ['Head', [1, 0, 0, 1]],
  }
  const edits = [move, strip, pose]
  expect(await agent.preview(edits, 0)).toMatchObject({ok: true})
  expect(local.snapshot().revision).toBe(0)
  expect(await agent.submit(edits, 0)).toMatchObject({ok: true})
  const reopened = createLocalEditBus({
    ...settings,
    state: domainFixture(),
    restore: local.record(),
  })
  const other = createLocalEditBus({...settings, state: domainFixture()})
  const pipe = createAgentEditApi(other)
  for (const [base, edit] of [
    {uid: 'box', source: 'target | position(3,2,1)'},
    {uid: 'film', source: 'target | move_strip("slide","main",start=2)'},
    {uid: 'actor', source: 'target | fk("Head",[1,0,0,1])'},
  ].entries())
    expect(await pipe.pipe(edit, base)).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toEqual(other.snapshot().state)
})

test('invalid options and a missing target cannot partially apply a batch', async () => {
  const bus = createLocalEditBus({...settings, state: domainFixture()})
  const before = bus.record()
  const api = createAgentEditApi(bus)
  expect(
    await api.submit([move, {...strip, options: {'start=2)': 1}}], 0),
  ).toMatchObject({ok: false, code: 'INVALID'})
  expect(await api.submit([move, {...strip, uid: 'absent'}], 0)).toMatchObject({
    ok: false,
  })
  expect(bus.record()).toEqual(before)
  expect(
    bindEdit('new', {operation: 'mesh', args: [], options: {name: 'Other'}})
      .source,
  ).toBe('target = mesh(name="Other")')
})

test('Agent edits retain the delegated identity and cannot expand the host grant', async () => {
  const actor: SharedActor = {
    scene: 'stage',
    id: 'bot',
    session: 'session',
    type: 'agent',
    delegation: {
      from: 'alice',
      expires: 200,
      operations: ['position', 'fk'],
      resources: ['object:box', 'transform:box', 'object:actor'],
      maxEdits: 1,
    },
  }
  const authority = createSharedAuthority({
    scene: actor.scene,
    state: domainFixture(),
    now: () => 100,
    ttl: 50,
  })
  const session = createHeadlessSession({
    transport: {
      async send(request) {
        return authority.handle(actor, request)
      },
    },
  })
  try {
    expect(await session.join()).toMatchObject({ok: true})
    expect(session.targets().map((target) => target.uid)).toEqual(['box'])
    const agent = createAgentEditApi(createSharedEditBus(session))
    expect(await agent.submit([strip], 0)).toMatchObject({
      ok: false,
      code: 'DENIED',
    })
    expect(await agent.submit([move], 0)).toMatchObject({
      ok: true,
      receipt: {actor: {id: 'bot'}, from: 'alice', revision: 1},
    })
    expect(await agent.submit([move], 0)).toMatchObject({
      ok: false,
      code: 'CONFLICT',
    })
    expect(authority.record().audit).toHaveLength(1)
  } finally {
    await session.close()
  }
})
