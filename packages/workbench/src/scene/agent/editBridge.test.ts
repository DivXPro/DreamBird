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
    expect(registry.has('project.patch')).toBe(false)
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
      legacy.objects.update({...update, props: {position: {x: 1}}}),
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
