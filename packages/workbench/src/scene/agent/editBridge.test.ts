import {createDelegatedAgentApi} from './delegatedAgent'
import {editBridgeRegistry} from './editBridge'
import {domainFixture} from '../collaboration/domainFixture'
import {createLocalEditClient} from '../collaboration/localEditClient'
import {createSharedAuthority} from '../collaboration/authority'
import {createSharedClient} from '../collaboration/client'
import type {SharedActor} from '../collaboration/shared'

test('HTTP registry never inherits the workbench user or exposes raw project mutations', async () => {
  const context = {requestId: 'request', signal: new AbortController().signal}
  const scene = 'test'
  const state = domainFixture()
  const local = createLocalEditClient({actorId: 'owner', scene, state})
  await expect(
    editBridgeRegistry(local).execute('edits.describe', {}, context),
  ).rejects.toMatchObject({code: 'FORBIDDEN'})
  const actor: SharedActor = {
    id: 'bot',
    session: 'bridge',
    type: 'agent',
    scene,
    delegation: {
      from: 'owner',
      expires: 100,
      operations: ['position'],
      resources: ['object:box', 'transform:box'],
      maxEdits: 1,
    },
  }
  const authority = createSharedAuthority({scene, state, now: () => 5, ttl: 30})
  const client = createSharedClient({
    transport: {
      async send(request) {
        return authority.handle(actor, request)
      },
    },
  })
  try {
    await client.join()
    const registry = editBridgeRegistry(client)
    for (const name of ['project.patch', 'clipboard.paste'])
      expect(registry.has(name)).toBe(false)
    expect(registry.has('pipe.execute')).toBe(false)
    const args = {
      base: 0,
      incarnation: client.view().snapshot!.incarnation,
      commands: [{uid: 'box', operation: 'position', args: [4, 3, 2]}],
    }
    await expect(
      registry.execute('edits.preflight', args, context),
    ).resolves.toMatchObject({scope: {writes: ['transform:box']}})
    await expect(
      registry.execute('edits.submit', {...args, incarnation: 'old'}, context),
    ).rejects.toMatchObject({code: 'REVISION_CONFLICT'})
    await expect(
      registry.execute(
        'edits.submit',
        {...args, commands: [{...args.commands[0], uid: 'panel'}]},
        context,
      ),
    ).rejects.toMatchObject({code: 'FORBIDDEN'})
    const script = {
      incarnation: args.incarnation,
      base: 0,
      bindings: {part: 'box'},
      script: 'part | position(4,3,2)',
    }
    await expect(
      registry.execute('edits.preflightScript', script, context),
    ).resolves.toMatchObject({scope: {writes: ['transform:box']}})
    await expect(
      registry.execute(
        'edits.submitScript',
        {...script, bindings: {part: 'panel'}},
        context,
      ),
    ).rejects.toMatchObject({code: 'FORBIDDEN'})
    await expect(
      registry.execute(
        'edits.submitScript',
        {...script, script: 'part | position(4,3,2); inspect_context()'},
        context,
      ),
    ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    expect(authority.record().audit).toHaveLength(0)
    await expect(
      registry.execute('edits.submitScript', script, context),
    ).resolves.toMatchObject({receipt: {actor: {id: 'bot'}, revision: 1}})
    expect(authority.record().audit).toHaveLength(1)
    const legacy = createDelegatedAgentApi(client)
    const update = {
      objectId: 'model:Box',
      expectedRevision: 1,
      props: {position: {x: 1, y: 2, z: 3}},
    }
    await expect(
      createDelegatedAgentApi(local).objects.update(update),
    ).rejects.toMatchObject({code: 'FORBIDDEN'})
    await expect(
      legacy.objects.update({...update, objectId: 'model:Panel'}),
    ).rejects.toMatchObject({code: 'FORBIDDEN'})
    await expect(
      legacy.objects.update({...update, objectId: 'model:box'}),
    ).rejects.toMatchObject({code: 'OBJECT_NOT_FOUND'})
    await expect(
      legacy.objects.update({...update, props: {position: {w: 1}}}),
    ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    await expect(
      legacy.objects.delete({objectId: update.objectId, expectedRevision: 1}),
    ).rejects.toMatchObject({code: 'FORBIDDEN'})
    await expect(legacy.objects.update(update)).resolves.toMatchObject({
      revision: 2,
      receipt: {actor: {id: 'bot'}},
    })
    await expect(legacy.objects.update(update)).rejects.toMatchObject({
      code: 'REVISION_CONFLICT',
    })
    await expect(
      legacy.history.undo({expectedRevision: 2}),
    ).resolves.toMatchObject({revision: 3})
    await expect(
      legacy.history.redo({expectedRevision: 3}),
    ).resolves.toMatchObject({revision: 4})
    expect(authority.record().audit).toHaveLength(4)
  } finally {
    await client.close()
    await local.close()
  }
})

test('delegated v1 keyframes resolve typed targets and adjacent segments only in the observed revision', async () => {
  const scene = 'keyframes'
  const state = domainFixture()
  const objects = state.sheetsById.Scene.staticOverrides.byObject
  objects.Cameras = {list: JSON.stringify([{cameraKey: 'Shot'}])}
  objects.Shot = {fov: 45}
  objects.Paths = {
    list: JSON.stringify([{pathKey: 'Rail', characterPathId: 'rail'}]),
  }
  objects.Rail = {
    points: JSON.stringify([
      {key: 'A', position: {x: 0, y: 0, z: 0}},
      {key: 'B', position: {x: 1, y: 0, z: 0}},
    ]),
  }
  const access = {
    from: 'owner',
    expires: 100,
    operations: ['camera', 'path'],
    resources: ['*'],
    maxEdits: 2,
  }
  const actor: SharedActor = {
    scene,
    type: 'agent',
    session: 'bridge',
    id: 'bot',
    delegation: access,
  }
  const authority = createSharedAuthority({scene, state, now: () => 5, ttl: 30})
  const client = createSharedClient({
    transport: {
      async send(request) {
        return authority.handle(actor, request)
      },
    },
  })
  const context = {requestId: 'request', signal: new AbortController().signal}
  try {
    await client.join()
    const registry = editBridgeRegistry(client)
    const run = (method: string, args: unknown) =>
      registry.execute('keyframes.' + method, args, context)
    const js = createDelegatedAgentApi(client).keyframes
    const lens = {objectId: 'camera:Shot', propPath: ['fov']}
    const first = {
      ...lens,
      at: 1.01,
      snap: true,
      value: 50,
      expectedRevision: 0,
    }
    await expect(
      run('set', {...first, objectId: 'model:Box'}),
    ).rejects.toMatchObject({code: 'CAPABILITY_UNAVAILABLE'})
    await expect(
      run('set', {...first, objectId: 'camera:shot'}),
    ).rejects.toMatchObject({code: 'OBJECT_NOT_FOUND'})
    await expect(
      run('set', {...first, propPath: ['position.x']}),
    ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    await expect(
      run('set', {...first, propPath: ['pathKey']}),
    ).rejects.toMatchObject({code: 'CAPABILITY_UNAVAILABLE'})
    await expect(
      run('set', {...first, expectedRevision: undefined}),
    ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    await expect(js.set(first)).resolves.toMatchObject({
      revision: 1,
      receipt: {actor: {id: 'bot'}},
    })
    await expect(run('set', first)).rejects.toMatchObject({
      code: 'REVISION_CONFLICT',
    })
    await run('set', {...lens, at: 1, value: 55, expectedRevision: 1})
    await js.set({...lens, at: 2, value: 75, expectedRevision: 2})
    await expect(run('list', {...lens, expectedRevision: 3})).resolves.toEqual([
      {position: 1, value: 55},
      {position: 2, value: 75},
    ])
    const curve = [0.1, 0.2, 0.8, 1.2]
    const segment = {...lens, from: 1, to: 2, curve, expectedRevision: 3}
    await expect(js.setCurve({...segment, to: 3})).rejects.toMatchObject({
      code: 'INVALID_STATE',
    })
    access.maxEdits = 1
    await expect(run('setCurve', segment)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
    expect(authority.record().revision).toBe(3)
    access.maxEdits = 2
    await expect(run('setCurve', segment)).resolves.toMatchObject({
      revision: 4,
      receipt: {operations: ['camera', 'camera']},
    })
    await expect(
      js.inspect({...lens, at: 1, expectedRevision: 4}),
    ).resolves.toMatchObject({currentKey: 1, keys: [{curve}, {curve: null}]})
    await js.setCurve({...segment, curve: 'hold', expectedRevision: 4})
    await expect(
      run('inspect', {...lens, expectedRevision: 5}),
    ).resolves.toMatchObject({keys: [{curve: 'hold'}, {curve: null}]})
    await run('move', {...lens, from: 2, to: 3, expectedRevision: 5})
    await expect(
      js.delete({...lens, at: 2, expectedRevision: 6}),
    ).rejects.toMatchObject({code: 'KEYFRAME_NOT_FOUND'})
    await run('delete', {...lens, at: 3, expectedRevision: 6})
    const path = {objectId: 'path:Rail', propPath: ['position', 'x']}
    await run('set', {...path, at: 1, value: 4, expectedRevision: 7})
    await expect(js.list({...path, expectedRevision: 8})).resolves.toEqual([
      {position: 1, value: 4},
    ])
    access.operations = ['camera']
    await expect(
      run('list', {...path, expectedRevision: 8}),
    ).rejects.toMatchObject({code: 'FORBIDDEN'})
    await expect(
      js.delete({...path, at: 1, expectedRevision: 8}),
    ).rejects.toMatchObject({code: 'FORBIDDEN'})
    expect(authority.record().revision).toBe(8)
  } finally {
    await client.close()
  }
})

test('delegated model patches preserve sparse fields, slot color and object identity', async () => {
  const scene = 'legacy'
  const state = domainFixture()
  const source = state.sheetsById.Scene.staticOverrides.byObject
  source.Box = {
    ...source.Box,
    position: {z: 7},
    materialOverrides: {body_tbs0x9: {color: '#123456'}},
  }
  const actor: SharedActor = {
    scene,
    type: 'agent',
    session: 'bridge',
    id: 'bot',
    delegation: {
      from: 'owner',
      expires: 100,
      operations: ['position', 'material', 'display_name'],
      resources: ['*'],
      maxEdits: 1,
    },
  }
  const authority = createSharedAuthority({scene, state, now: () => 5, ttl: 30})
  const client = createSharedClient({
    transport: {
      async send(request) {
        return authority.handle(actor, request)
      },
    },
  })
  try {
    await client.join()
    const registry = editBridgeRegistry(client)
    const call = (
      name: string,
      expectedRevision: number,
      args: Record<string, unknown>,
    ) =>
      registry.execute(
        name,
        {expectedRevision, objectId: 'model:Box', ...args},
        {requestId: 'test', signal: new AbortController().signal},
      )
    const read = () =>
      (client.view().snapshot!.state as typeof state).sheetsById.Scene
        .staticOverrides.byObject
    await call('objects.update', 0, {props: {position: {y: 4}}})
    expect(read().Box.position).toEqual({z: 7, y: 4})
    await call('objects.rename', 1, {name: '  Blue box  '})
    expect(
      JSON.parse(String(read()['Workbench / Outline'].data)),
    ).toMatchObject({names: {Box: 'Blue box'}})
    await expect(
      call('materials.update', 2, {slotId: '0:0', values: {roughness: 2}}),
    ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    await call('materials.update', 2, {
      slotId: '0:0',
      values: {roughness: 0.2, emissive: '#334455'},
    })
    expect(read().Box.materialOverrides).toEqual({
      body_tbs0x9: {color: '#123456', roughness: 0.2, emissive: '#334455'},
    })
    const api = createDelegatedAgentApi(client)
    for (const expectedRevision of [3, 4, 5])
      await api.history.undo({expectedRevision})
    expect(read()).toEqual(source)
    await call('objects.rename', 6, {name: 'Name'})
    await call('objects.rename', 7, {name: ''})
    expect(read()).toEqual(source)
  } finally {
    await client.close()
  }
})

test('delegated non-model patches resolve typed IDs and reject domain-owned bindings atomically', async () => {
  const scene = 'resources'
  const state = domainFixture()
  const source = state.sheetsById.Scene.staticOverrides.byObject
  source.Cameras = {list: JSON.stringify([{cameraKey: 'Shot'}])}
  source.Anchors = {list: JSON.stringify(['Aim'])}
  source.Paths = {
    list: JSON.stringify([{pathKey: 'Rail', characterPathId: 'rail'}]),
  }
  source.Rail = {points: '[]'}
  const actor: SharedActor = {
    scene,
    type: 'agent',
    session: 'bridge',
    id: 'bot',
    delegation: {
      from: 'owner',
      expires: 100,
      operations: ['camera', 'anchor', 'path', 'display_name'],
      resources: ['*'],
      maxEdits: 4,
    },
  }
  const authority = createSharedAuthority({scene, state, now: () => 5, ttl: 30})
  const client = createSharedClient({
    transport: {
      async send(request) {
        return authority.handle(actor, request)
      },
    },
  })
  try {
    await client.join()
    const {objects} = createDelegatedAgentApi(client)
    const camera = {expectedRevision: 0, objectId: 'camera:Shot'}
    await expect(
      objects.update({...camera, props: {fov: 40, aimTarget: 'anchor:Aim'}}),
    ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    await objects.update({...camera, props: {fov: 35, rotation: {z: 0.5}}})
    await objects.update({
      expectedRevision: 1,
      objectId: 'anchor:Aim',
      props: {position: {x: 5, y: 2}},
    })
    await objects.update({
      expectedRevision: 2,
      objectId: 'path:Rail',
      props: {progress: 0.4},
    })
    await objects.rename({...camera, expectedRevision: 3, name: 'Wide'})
    const rows = (client.view().snapshot!.state as typeof state).sheetsById
      .Scene.staticOverrides.byObject
    expect(rows.Shot).toEqual({fov: 35, rotation: {z: 0.5}})
    expect(rows.Aim).toEqual({position: {x: 5, y: 2}})
    expect(rows.Rail.progress).toBe(0.4)
    expect(JSON.parse(String(rows['Workbench / Outline'].data)).names).toEqual({
      Shot: 'Wide',
    })
  } finally {
    await client.close()
  }
})

test('delegated pose keys require the pose grant and submit custom snapshots to the same authority', async () => {
  const scene = 'delegated-poses'
  const actor: SharedActor = {
    scene,
    type: 'agent',
    id: 'bot',
    session: 'bridge',
    delegation: {
      from: 'owner',
      expires: 100,
      operations: ['pose_key', 'pose_preset', 'pose_clear'],
      resources: [
        'object:actor',
        'binding:actor',
        'transform:actor',
        'sequence:Actor',
        'pose:actor',
        'skeleton:embedded:actor',
        'asset:figure',
      ],
      maxEdits: 2,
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
    const context = {requestId: 'request', signal: new AbortController().signal}
    const input = {objectId: 'model:Actor', propPath: ['pose']}
    const value = JSON.stringify({
      kind: 'custom',
      bones: {Head: {rotation: [0, 1, 0, 0]}},
    })
    await expect(
      registry.execute(
        'keyframes.set',
        {...input, at: 1, value, expectedRevision: 0},
        context,
      ),
    ).resolves.toMatchObject({revision: 1})
    await expect(
      registry.execute(
        'keyframes.list',
        {...input, expectedRevision: 1},
        context,
      ),
    ).resolves.toEqual([{position: 1, value}])
    await expect(
      registry.execute(
        'keyframes.list',
        {...input, propPath: ['position', 'x'], expectedRevision: 1},
        context,
      ),
    ).rejects.toMatchObject({code: 'FORBIDDEN'})
    await expect(
      registry.execute(
        'poses.clear',
        {objectId: input.objectId, expectedRevision: 1},
        context,
      ),
    ).resolves.toMatchObject({revision: 2, cleared: true})
  } finally {
    await client.close()
  }
})

test('advanced bridge commands are discoverable and enforce delegation', async () => {
  const context = {requestId: 'advanced', signal: new AbortController().signal}
  const scene = 'advanced'
  const state = domainFixture()
  const authority = createSharedAuthority({scene, state, now: () => 5, ttl: 30})
  const actor: SharedActor = {
    id: 'bot',
    session: 'bridge',
    type: 'agent',
    scene,
    delegation: {
      from: 'owner',
      expires: 100,
      operations: ['position'],
      resources: ['*'],
      maxEdits: 1,
    },
  }
  const client = createSharedClient({
    transport: {send: async (request) => authority.handle(actor, request)},
  })
  try {
    await client.join()
    const registry = editBridgeRegistry(client)
    for (const name of [
      'assetHealth.list',
      'assetHealth.repair',
      'bones.get',
      'bones.preview',
      'bones.map',
      'runtimeExtensions.catalog',
      'runtimeExtensions.list',
      'runtimeExtensions.run',
      'runtimeExtensions.bake',
    ])
      expect(registry.has(name)).toBe(true)
    await expect(
      registry.execute(
        'runtimeExtensions.catalog',
        {expectedRevision: 0},
        context,
      ),
    ).rejects.toMatchObject({code: 'FORBIDDEN'})
    await expect(
      registry.execute('assetHealth.list', {expectedRevision: 1}, context),
    ).rejects.toMatchObject({code: 'REVISION_CONFLICT'})
  } finally {
    await client.close()
  }
})
