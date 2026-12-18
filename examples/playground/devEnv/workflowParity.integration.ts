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
  {
    uid: 'path:Route',
    operation: 'path_create',
    args: [
      'route',
      JSON.stringify([
        {key: 'A', position: {x: 0, y: 0, z: 0}},
        {key: 'B', position: {x: 2, y: 0, z: 0}},
      ]),
    ],
  },
  {uid: 'camera:Shot', operation: 'camera_create', args: []},
  {uid: 'camera:Shot', operation: 'camera', args: ['position.y', 4]},
  {
    uid: 'camera:Shot',
    operation: 'camera',
    args: ['add_key', 'position.x', 'start', 0, 1],
  },
  {
    uid: 'camera:Shot',
    operation: 'camera',
    args: ['add_key', 'position.x', 'end', 2, 5],
  },
  {
    uid: 'camera:Shot',
    operation: 'camera',
    args: ['curve', 'position.x', 'start', 'hold', [0.2, 0.3, 0.7, 0.8]],
  },
  {
    uid: 'camera:Shot',
    operation: 'camera',
    args: ['delete_key', 'position.x', 'end'],
  },
  {
    uid: 'camera:Shot',
    operation: 'camera',
    args: ['delete_key', 'position.x', 'start'],
  },
  {uid: 'camera:Shot', operation: 'camera', args: ['pathKey', 'Route']},
  {uid: 'path:Route', operation: 'path', args: ['position.x', 5]},
  {uid: 'path:Route', operation: 'path', args: ['tilt', 'A', 0.25]},
  {
    uid: 'path:Route',
    operation: 'path',
    args: ['add_key', 'rotation.z', 'roll', 0, 1],
  },
  {
    uid: 'path:Route',
    operation: 'path',
    args: ['key', 'rotation.z', 'roll', 2],
  },
  {
    uid: 'path:Route',
    operation: 'path',
    args: ['move_key', 'rotation.z', 'roll', 2],
  },
  {
    uid: 'path:Route',
    operation: 'path',
    args: ['delete_key', 'rotation.z', 'roll'],
  },
  {
    uid: 'path:Route',
    operation: 'path',
    args: ['add_key', 'progress', 'start', 0, 0],
  },
  {
    uid: 'path:Route',
    operation: 'path',
    args: ['curve', 'progress', 'start', 'bezier', [0.3, 0.2, 0.7, 0.9]],
  },
  {
    uid: 'camera:Shot',
    operation: 'camera',
    args: ['add_key', 'fov', 'wide', 1, 75],
  },
  {
    uid: 'camera:Shot',
    operation: 'camera',
    args: ['move_key', 'fov', 'wide', 2],
  },
  {
    uid: 'camera:Shot',
    operation: 'camera',
    args: ['delete_key', 'fov', 'wide'],
  },
  {uid: 'camera:Shot', operation: 'camera_delete', args: []},
  {
    uid: 'path:Route',
    operation: 'path',
    args: ['delete_key', 'progress', 'start'],
  },
  {uid: 'path:Route', operation: 'path_delete', args: []},
]

void test('mesh sources, drawing, action channels, paths and cameras converge at every revision and after disk restart', async () => {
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
    if (command.args[0] === 'curve' && command.args[1] === 'position.x') {
      const shot = readScene(state).tracks.Shot
      assert.ok(shot && typeof shot === 'object' && 'trackIdByPropPath' in shot)
      assert.deepEqual(shot.trackIdByPropPath, {
        '["position","x"]': 'curve-position.x',
      })
    }
    if (command.args[0] === 'move_key' && command.args[1] === 'rotation.z') {
      assert.equal(versions['camera:Shot'].revision, revision)
      assert.equal(versions['sequence:Route'].revision, revision)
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
  const restored = readScene(restore.state)
  for (const key of ['Route', 'Shot']) {
    assert.ok(!restored.paths.has(key) && !restored.cameras.has(key))
    assert.equal(objects[key], undefined)
    assert.equal(restored.tracks[key], undefined)
  }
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
