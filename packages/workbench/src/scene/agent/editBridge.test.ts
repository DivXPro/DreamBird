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
    await expect(
      registry.execute('edits.submit', args, context),
    ).resolves.toMatchObject({receipt: {actor: {id: 'bot'}, revision: 1}})
    expect(authority.record().audit).toHaveLength(1)
  } finally {
    await client.close()
    await local.close()
  }
})
