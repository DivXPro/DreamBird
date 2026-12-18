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
