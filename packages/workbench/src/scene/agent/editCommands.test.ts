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
    expect(agent.describeEdits()).toEqual(session.describeEdits())
    expect(agent.describeEdits().map(({operation}) => operation)).toEqual([
      'position',
      'fk',
    ])
    const script = {script: 'part | position(3,2,1)', bindings: {part: 'box'}}
    expect(await session.preflightScript(script, 0)).toMatchObject({ok: true})
    expect(await agent.submit([strip], 0)).toMatchObject({
      ok: false,
      code: 'DENIED',
    })
    expect(await session.submitScript(script, 0)).toMatchObject({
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

test('preflight resolves permissions, history and dependencies without committing', async () => {
  const local = createLocalEditBus({...settings, state: domainFixture()})
  const agent = createAgentEditApi(local)
  expect(agent.describeEdits()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        operation: 'position',
        concurrency: 'parallel',
        history: 'conditional',
      }),
      expect.objectContaining({
        operation: 'delete',
        concurrency: 'scene',
        history: 'boundary',
      }),
    ]),
  )
  const batch = [
    move,
    {...move, operation: 'scale' as const},
    {...move, uid: 'panel'},
  ]
  expect(await agent.preflight(batch, 0)).toMatchObject({
    ok: true,
    reversible: true,
    scope: {writes: ['transform:box', 'transform:panel']},
  })
  const before = local.snapshot()
  expect(await agent.begin(batch, 0)).toMatchObject({ok: true})
  expect(await agent.cancel()).toEqual({ok: true})
  expect(local.snapshot()).toEqual(before)
  expect(await agent.begin(batch, 0)).toMatchObject({ok: true})
  const result = await agent.commit()
  if (!result.ok || !result.receipt) throw new Error('Missing receipt')
  expect(await agent.receipt(result.receipt.requestId)).toEqual({
    ok: true,
    receipt: result.receipt,
  })
  expect(await agent.undo()).toMatchObject({ok: true})
  expect(await agent.redo()).toMatchObject({ok: true})
  expect(local.snapshot().state).toEqual(result.snapshot!.state)
})

test('a failed asynchronous save retries the same request exactly once', async () => {
  const attempts: string[] = []
  const local = createLocalEditBus({
    ...settings,
    state: domainFixture(),
    async persistAsync(record) {
      attempts.push(record.audit[0].requestId)
      if (attempts.length === 1) throw new Error('Storage full')
    },
  })
  const agent = createAgentEditApi(local)
  expect(await agent.submit([move], 0)).toMatchObject({
    ok: false,
    code: 'OFFLINE',
  })
  expect(local.snapshot().revision).toBe(0)
  expect(await agent.receipt(attempts[0])).toMatchObject({
    ok: false,
    code: 'UNKNOWN',
  })
  expect(await agent.retry()).toMatchObject({
    ok: true,
    receipt: {requestId: attempts[0]},
  })
  expect(await agent.recover()).toMatchObject({
    ok: true,
    snapshot: {revision: 1},
  })
  expect(attempts).toEqual([attempts[0], attempts[0]])
  expect(local.record().audit).toHaveLength(1)
})

test('legacy static patches bind complete vectors in radians and reject unknown axes', async () => {
  const local = createLocalEditBus({...settings, state: domainFixture()})
  const agent = createAgentEditApi(local)
  const position = {x: 3, y: 2, z: 1}
  const rotation = {x: 0, y: Math.PI / 2, z: 0}
  for (const props of [
    {position, rotation: {w: 0}},
    {position, modelingDocument: 'forged'},
  ]) {
    expect(await agent.patch('box', props, 0)).toMatchObject({
      ok: false,
      code: 'INVALID',
    })
    expect(local.snapshot().revision).toBe(0)
  }
  expect(await agent.patch('box', {position, rotation}, 0)).toMatchObject({
    ok: true,
    receipt: {operations: ['position', 'rotate'], revision: 1},
  })
  const other = createLocalEditBus({...settings, state: domainFixture()})
  await createAgentEditApi(other).submit(
    [move, {uid: 'box', operation: 'rotate', args: [0, 90, 0]}],
    0,
  )
  expect(local.snapshot().state).toEqual(other.snapshot().state)
})

test('bound Scene Pipe scripts preflight and commit atomically without legacy resolution', async () => {
  const bus = createLocalEditBus({...settings, state: domainFixture()})
  const api = createAgentEditApi(bus)
  const bindings = {part: 'box', other: 'panel'}
  const before = bus.record()
  for (const script of [
    'part | position(3,2,1); missing | scale(2,2,2)',
    'part | position(3,2,1) | scale(2,-1,2)',
    'part | position(3,2,1); other | scale(2,2,part)',
    'part | position(3,2,1); inspect_context()',
    'part | position(3,2,1); other | arbitrary_patch("unsafe")',
    'part | position(1,2,3);'.repeat(65),
  ]) {
    expect(await api.submitScript({script, bindings}, 0)).toMatchObject({
      ok: false,
      code: 'INVALID',
    })
    expect(bus.record()).toEqual(before)
  }
  const input = {
    script: 'part | position(3,2,1) | rotate(0,90,0); other | scale(2,2,2)',
    bindings,
  }
  expect(await api.preflightScript(input, 0)).toMatchObject({
    ok: true,
    scope: {writes: ['transform:box', 'transform:panel']},
  })
  expect(bus.record()).toEqual(before)
  expect(await api.submitScript(input, 0)).toMatchObject({
    ok: true,
    receipt: {revision: 1, operations: ['position', 'rotate', 'scale']},
  })
  expect(await api.undo()).toMatchObject({ok: true})
  expect(bus.snapshot().state).toEqual(before.state)
})

test('typed Studio patches preserve other axes and reject invalid compound writes atomically', async () => {
  const bus = createLocalEditBus({...settings, state: domainFixture()})
  const agent = createAgentEditApi(bus)
  const id = 'property:Key Light'
  const color = {r: 0.2, g: 0.5, b: 1, a: 1}
  expect(
    await agent.patch(id, {position: {x: 7}, intensity: 2, color}, 0),
  ).toMatchObject({ok: true})
  const before = bus.record()
  for (const invalid of [
    {intensity: 3, locked: true},
    {intensity: -2},
    {'position.x': 4},
    {color: {...color, r: 3}},
    JSON.parse('{"__proto__":{"test":true}}'),
  ])
    expect(await agent.patch(id, invalid, 1)).toMatchObject({ok: false})
  expect(bus.record()).toEqual(before)
  expect(await agent.patch(id, {position: {z: 9}}, 1)).toMatchObject({ok: true})
  expect(bus.snapshot().state).toMatchObject({
    sheetsById: {
      Scene: {
        staticOverrides: {
          byObject: {
            'Key Light': {position: {x: 7, z: 9}, intensity: 2, color},
          },
        },
      },
    },
  })
})
