import {applySharedEdits, sharedTargets} from './domain'
import {domainFixture} from './domainFixture'
import {bindEdit, type EditCommand} from '../agent/editCommands'
import {readScene} from './domainScene'

function property(
  uid: string,
  args: unknown[],
  operation: EditCommand['operation'] = 'property',
) {
  return bindEdit(uid, {operation, args})
}

test('typed property static edits, keys and track lifecycle share one authority', () => {
  const state = domainFixture()
  const uid = 'property:Key Light'
  expect(sharedTargets(state)).toContainEqual(expect.objectContaining({uid}))
  const edit = (...args: unknown[]) => property(uid, args)
  const change = applySharedEdits(state, [
    edit('set', 'position.x', 3),
    edit('set', 'color', [1, 0, 0, 1]),
    edit('add_track', 'color'),
    edit('add_key', 'color', 'red', 1, [1, 0, 0, 1]),
    edit('add_key', 'color', 'blue', 2, [0, 0, 1, 1]),
  ])
  expect(readScene(change.state).objects['Key Light']).toEqual({
    position: {x: 3},
    color: {r: 1, g: 0, b: 0, a: 1},
  })
  expect(() =>
    applySharedEdits(change.state, [edit('set', 'color', [0, 1, 1, 1])]),
  ).toThrow()
  const update = applySharedEdits(change.state, [
    edit('key', 'color', 'red', [1, 1, 0, 1]),
  ])
  expect(applySharedEdits(update.state, update.inverse!).state).toEqual(
    change.state,
  )
  const result = applySharedEdits(change.state, [
    edit('make_static', 'color', [1, 1, 0, 1]),
    edit('reset', 'position.x'),
  ])
  expect(readScene(result.state).objects['Key Light']).toEqual({
    color: {r: 1, g: 1, b: 0, a: 1},
  })
  expect(readScene(result.state).tracks).toEqual({})
})

test('custom typed values require matching types and registered assets', () => {
  const state = domainFixture()
  const props = {
    visible: true,
    label: 'old',
    image: {type: 'image', id: ''},
    file: {type: 'file', id: ''},
  }
  state.sheetsById.Scene.staticOverrides.byObject.Widget = props
  const edit = (...args: unknown[]) => property('property:Widget', args)
  const file = edit('set', 'file', 'file.bin')
  expect(
    applySharedEdits(state, [edit('reset', 'label')]).inverse,
  ).toBeUndefined()
  expect(() => applySharedEdits(state, [file])).toThrow()
  const next = applySharedEdits(
    state,
    [
      edit('set', 'visible', false),
      edit('set', 'label', 'new'),
      edit('set', 'image', 'picture'),
      file,
    ],
    {assets: new Set(['file.bin', 'picture'])},
  )
  expect(readScene(next.state).objects.Widget).toEqual({
    visible: false,
    label: 'new',
    image: {type: 'image', id: 'picture'},
    file: {type: 'file', id: 'file.bin'},
  })
  expect(() =>
    applySharedEdits(state, [edit('set', 'visible', 'false')]),
  ).toThrow()
  expect(() =>
    applySharedEdits(state, [edit('set', 'undeclared', true)]),
  ).toThrow()
})

test('generic operations cannot edit registered objects, metadata or malformed channels', () => {
  const state = domainFixture()
  for (const [key, path, value] of [
    ['Box', 'position.x', 1],
    ['Placements', 'list', '[]'],
    ['Key Light', '__proto__.x', 1],
    ['Key Light', 'color', [1, 2, 3, 4]],
    ['Key Light', 'intensity', -1],
    ['Key Light', 'locked', false],
  ]) {
    expect(() =>
      applySharedEdits(state, [
        property('property:' + key, ['set', path, value]),
      ]),
    ).toThrow()
  }
  const edit = (...args: unknown[]) => property('box', args, 'transform_key')
  const next = applySharedEdits(state, [
    edit('add_track', 'position.x'),
    edit('add_key', 'position.x', 'first', 1, 4),
    edit('make_static', 'position.x', 4),
  ])
  expect(readScene(next.state).objects.Box.position).toEqual({x: 4})
  expect(readScene(next.state).tracks).toEqual({})
})
test('both hands resolve trusted gestures and reject mismatches, unknown ids and custom snapshots', () => {
  const state = domainFixture()
  const gestures = new Map(
    ['left', 'right', 'wrong'].map((side) => [
      side,
      {
        name: side,
        rig: side === 'wrong' ? 'other' : 'human',
        bones: {
          [side === 'right' ? 'RightHandIndex1' : 'LeftHandIndex1']: {
            rotation: [0, 0, 0, 1] as [number, number, number, number],
          },
        },
      },
    ]),
  )
  const context = {
    models: new Set(['figure']),
    animationCatalog: {
      modelRigs: new Map([['figure', 'human']]),
      clips: new Map(),
      gestures,
    },
  }
  const value = (id: string) => JSON.stringify({kind: 'lib', id})
  const edit = (...args: unknown[]) => property('actor', args, 'gesture')
  const changes = [
    edit('set', 'gestureL', value('left')),
    edit('set', 'gestureR', value('right')),
  ]
  const next = applySharedEdits(state, changes, context)
  expect(next.reads).toContain('asset:left')
  expect(readScene(next.state).objects.Actor).toMatchObject({
    gestureL: value('left'),
    gestureR: value('right'),
  })
  expect(applySharedEdits(next.state, next.inverse!, context).state).toEqual(
    state,
  )
  const animated = applySharedEdits(
    next.state,
    [
      edit('add_key', 'gestureL', 'a', 1, value('left')),
      edit('add_key', 'gestureL', 'b', 2, ''),
    ],
    context,
  )
  expect(readScene(animated.state).tracks.Actor).toBeDefined()
  for (const raw of [
    value('right'),
    value('wrong'),
    value('missing'),
    '{"kind":"custom","bones":{}}',
  ]) {
    expect(() =>
      applySharedEdits(
        animated.state,
        [edit('key', 'gestureL', 'a', raw)],
        context,
      ),
    ).toThrow()
  }
  expect(() => applySharedEdits(state, changes)).toThrow()
})

test('delegated gesture edits use the same authority and cannot submit a mismatched hand', async () => {
  const {createSharedAuthority} = await import('./authority')
  const {createSharedClient} = await import('./client')
  const {createDelegatedAgentApi} = await import('../agent/delegatedAgent')
  const actor = {
    scene: 'test',
    id: 'bot',
    session: 'bot',
    type: 'agent' as const,
    delegation: {
      from: 'owner',
      expires: 100,
      operations: ['gesture'],
      resources: ['*'],
      maxEdits: 1,
    },
  }
  const authority = createSharedAuthority({
    scene: 'test',
    state: domainFixture(),
    now: () => 5,
    ttl: 30,
    domainContext: {
      models: new Set(['figure']),
      animationCatalog: {
        modelRigs: new Map([['figure', 'human']]),
        clips: new Map(),
        gestures: new Map([
          [
            'wave',
            {
              name: 'Wave',
              rig: 'human',
              bones: {LeftHandIndex1: {rotation: [0, 0, 0, 1]}},
            },
          ],
        ]),
      },
    },
  })
  const client = createSharedClient({
    transport: {
      async send(request) {
        return authority.handle(actor, request)
      },
    },
  })
  try {
    await client.join()
    const agent = createDelegatedAgentApi(client)
    const input = {
      objectId: 'model:Actor',
      assetId: 'wave',
      expectedRevision: 0,
    }
    await expect(
      agent.poses.setGesture({...input, side: 'right'}),
    ).rejects.toThrow()
    await expect(
      agent.poses.setGesture({...input, side: 'left'}),
    ).resolves.toMatchObject({revision: 1})
    await expect(
      agent.poses.setGesture({
        ...input,
        expectedRevision: 1,
        assetId: null,
        side: 'left',
      }),
    ).resolves.toMatchObject({revision: 2})
  } finally {
    await client.close()
  }
})

test('custom schema exposes unedited objects in local and remote sessions without accepting undeclared paths', async () => {
  const {createLocalEditClient} = await import('./localEditClient')
  const {createSharedAuthority} = await import('./authority')
  const {createHeadlessSession} = await import('./headless')
  const {createDelegatedAgentApi} = await import('../agent/delegatedAgent')
  const domainContext = {
    properties: new Map([
      ['Widget', new Map([['enabled', 'boolean' as const]])],
    ]),
  }
  const options = {scene: 'schema', state: domainFixture(), domainContext}
  const local = createLocalEditClient({...options, actorId: 'owner'})
  const authority = createSharedAuthority({...options, now: () => 5, ttl: 30})
  const actor = {
    scene: 'schema',
    id: 'bot',
    session: 'bot',
    type: 'agent' as const,
    delegation: {
      from: 'owner',
      expires: 100,
      operations: ['property'],
      resources: ['*'],
      maxEdits: 1,
    },
  }
  const remote = createHeadlessSession({
    transport: {
      async send(request) {
        return authority.handle(actor, request)
      },
    },
  })
  try {
    await remote.join()
    expect(local.view().status?.access.propertyKeys).toEqual(['Widget'])
    const uid = 'property:Widget'
    expect(remote.targets()).toContainEqual(expect.objectContaining({uid}))
    const bot = createDelegatedAgentApi(remote)
    const args = {expectedRevision: 0, objectId: uid, propPath: ['enabled']}
    await expect(bot.keyframes.list(args)).resolves.toEqual([])
    await expect(
      bot.keyframes.set({...args, at: 1, value: true}),
    ).resolves.toMatchObject({revision: 1})
    await expect(
      bot.keyframes.list({...args, expectedRevision: 1}),
    ).resolves.toEqual([{position: 1, value: true}])
    expect(() =>
      applySharedEdits(
        options.state,
        [property(uid, ['set', 'missing', true])],
        domainContext,
      ),
    ).toThrow()
  } finally {
    await local.close()
    await remote.close()
  }
})
