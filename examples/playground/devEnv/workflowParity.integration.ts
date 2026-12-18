import assert from 'node:assert/strict'
import {once} from 'node:events'
import {mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {test} from 'node:test'
import {createExampleHost} from './sharedHost'
import {domainFixture} from '../../../packages/workbench/src/scene/collaboration/domainFixture'
import {readScene} from '../../../packages/workbench/src/scene/collaboration/domainScene'
import {animation} from '../../../packages/workbench/src/scene/collaboration/domainAnimation'
import {sampleObjectActions} from '../../../packages/workbench/src/scene/animationStrips/actionSampling'
import {parseAnimationTracks} from '../../../packages/workbench/src/scene/animationStrips/model'
import {
  configureSharedModeling,
  createAgentEditApi,
  createHeadlessSession,
  createLocalEditBus,
  exportProjectArchive,
  importProjectArchive,
  sharedHttp,
  type EditCommand,
} from '../../../packages/workbench/src/scene/collaboration/protocol'

const commands: EditCommand[] = [
  {uid: 'box', operation: 'joinMeshes', args: [JSON.stringify(['lamp'])]},
  {uid: 'box', operation: 'separateMesh', args: ['sources', 'split']},
  {uid: 'pen', operation: 'mesh', args: [], options: {name: 'Pen'}},
  {
    uid: 'pen',
    operation: 'meshEdit',
    args: [
      JSON.stringify([
        {
          op: 'polyline',
          points: [
            [0, 0, 0],
            [1, 0, 0],
            [1, 1, 0],
          ],
          closed: true,
        },
      ]),
    ],
    options: {generation: 0},
  },
  {
    uid: 'film',
    operation: 'action_create',
    args: ['main', 'second', 'jump', 2, 2, 'position', [0, 0, 0]],
  },
  {
    uid: 'film',
    operation: 'action_key',
    args: ['scale', 0, [2, 2, 2]],
    options: {strip: 'second', keyId: 'grow'},
  },
  {
    uid: 'film',
    operation: 'action_delete',
    args: ['scale', 0],
    options: {strip: 'second'},
  },
]

void test('mesh sources, drawing and action channels converge at every revision and after disk restart', async () => {
  const wasm = readFileSync(
    resolve('packages/workbench/src/scene/modeling/kernel.wasm'),
  )
  configureSharedModeling(
    new WebAssembly.Instance(new WebAssembly.Module(wasm)),
  )
  const state = domainFixture()
  const settings = {state, scene: 'playground', actorId: 'alice'}
  const local = createLocalEditBus(settings)
  const expected = []
  for (const [base, command] of commands.entries()) {
    const result = await createAgentEditApi(local).submit([command], base)
    assert.ok(result.ok, command.operation)
    const {revision, versions, state} = local.snapshot()
    assert.equal(revision, base + 1)
    if (command.operation.startsWith('action_')) {
      const tracks = parseAnimationTracks(
        String(readScene(state).objects.Film.animationTracks),
      )
      const sampled = sampleObjectActions(tracks, 2500)
      assert.deepEqual(sampled?.position, {x: 0, y: 0, z: 0})
      assert.deepEqual(
        sampled?.scale,
        command.operation === 'action_key' ? {x: 2, y: 2, z: 2} : undefined,
      )
    }
    expected.push({revision, versions, state})
  }
  const restore = importProjectArchive(exportProjectArchive(local.record()))
  assert.deepEqual(restore, local.record())
  assert.deepEqual(
    createLocalEditBus({...settings, restore}).snapshot(),
    local.snapshot(),
  )
  const {items, objects} = readScene(restore.state)
  assert.equal(items.has('lamp'), false)
  assert.deepEqual(
    items.get('split:1')?.solid,
    readScene(state).items.get('lamp')?.solid,
  )
  assert.equal(items.get('pen')?.solid?.shape.editable?.edges.length, 3)
  const film = animation(objects.Film.animationTracks)!
  assert.deepEqual(film.tracks[0].strips[1].objectChannels, ['position'])
  assert.deepEqual(
    film.actions?.find((a) => a.id === 'jump')?.channels.map((c) => c.kind),
    ['position'],
  )

  for (const actors of [['alice'], ['agent-a', 'agent-b']]) {
    const directory = mkdtempSync(join(tmpdir(), 'workflow-parity-'))
    const options = {
      state,
      now: Date.now,
      ttl: 30000,
      file: join(directory, 'project'),
    }
    const host = createExampleHost(options)
    let closed = false
    const server = createServer(host.handle)
    const clients: ReturnType<typeof createHeadlessSession>[] = []
    try {
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      const address = server.address()
      assert.ok(address && typeof address !== 'string')
      const url = 'http://127.0.0.1:' + address.port + '/collaboration'
      for (const actor of actors) {
        const client = createHeadlessSession({
          transport: sharedHttp(url, actor),
          pollMs: 60000,
        })
        clients.push(client)
        assert.ok((await client.join()).ok)
      }
      for (const [base, command] of commands.entries()) {
        const writer = base % clients.length
        const api = createAgentEditApi(clients[writer])
        assert.ok(
          api
            .describeEdits()
            .some((entry) => entry.operation === command.operation),
        )
        const check = await api.preflight([command], base)
        assert.ok(check.ok, command.operation)
        assert.equal(host.authority.record().revision, base)
        const result = await api.submit([command], base)
        assert.ok(result.ok, command.operation)
        assert.equal(result.receipt?.actor.id, actors[writer])
        assert.ok(check.scope?.writes.length)
        assert.deepEqual(result.receipt?.writes, check.scope.writes)
        for (const client of clients) {
          assert.ok((await client.observe()).ok)
          const {revision, versions, state} = client.snapshot()!
          assert.deepEqual({revision, versions, state}, expected[base])
        }
      }
      const record = host.authority.record()
      assert.deepEqual(
        importProjectArchive(exportProjectArchive(record)),
        record,
      )
      await Promise.all(clients.map((client) => client.close()))
      clients.length = 0
      host.close()
      closed = true
      const reopened = createExampleHost(options)
      try {
        assert.deepEqual(reopened.authority.record(), record)
      } finally {
        reopened.close()
      }
    } finally {
      await Promise.all(clients.map((client) => client.close()))
      if (!closed) host.close()
      server.closeAllConnections()
      await new Promise<void>((done) => server.close(() => done()))
      rmSync(directory, {recursive: true, force: true})
    }
  }
})
