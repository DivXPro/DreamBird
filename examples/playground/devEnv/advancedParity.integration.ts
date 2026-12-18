import {bindEdit} from '../../../packages/workbench/src/scene/agent/editCommands'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer} from 'node:http'
import type {AddressInfo} from 'node:net'
import {mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {createExampleHost} from './sharedHost'
import {domainFixture} from '../../../packages/workbench/src/scene/collaboration/domainFixture'
import {
  applySharedEdits,
  configureSharedModeling,
} from '../../../packages/workbench/src/scene/collaboration/domain'
import {
  createLocalEditBus,
  createSharedEditBus,
} from '../../../packages/workbench/src/scene/collaboration/editBus'
import {
  createHeadlessSession,
  sharedHttp,
} from '../../../packages/workbench/src/scene/collaboration/protocol'
import {readScene} from '../../../packages/workbench/src/scene/collaboration/domainScene'

async function parity(
  initial: unknown,
  first: {uid: string; source: string}[],
  second: {uid: string; source: string}[],
  verify?: (state: unknown) => void,
) {
  const local = createLocalEditBus({
    scene: 'playground',
    state: initial,
    actorId: 'alice',
  })
  const directory = mkdtempSync(join(tmpdir(), 'parity-'))
  const options = [0, 1].map((i) => ({
    state: initial,
    now: Date.now,
    ttl: 30000,
    file: join(directory, String(i)),
  }))
  const hosts = options.map(createExampleHost)
  const servers = hosts.map((host) => createServer(host.handle))
  const clients: ReturnType<typeof createHeadlessSession>[] = []
  try {
    const urls = await Promise.all(
      servers.map(async (server) => {
        server.listen(0, '127.0.0.1')
        await once(server, 'listening')
        return `http://127.0.0.1:${
          (server.address() as AddressInfo).port
        }/collaboration`
      }),
    )
    const open = async (url: string, actor: string) => {
      const client = createHeadlessSession({
        transport: sharedHttp(url, actor),
        pollMs: 60000,
      })
      clients.push(client)
      assert.ok((await client.join()).ok)
      return client
    }
    const single = createSharedEditBus(await open(urls[0], 'alice'))
    const alice = createSharedEditBus(await open(urls[1], 'alice'))
    const bobClient = await open(urls[1], 'bob')
    const bob = createSharedEditBus(bobClient)
    for (const bus of [local, single, alice]) {
      const result = await bus.submit(first, 0)
      assert.ok(result.ok, 'first: ' + JSON.stringify(result))
    }
    assert.ok((await bobClient.refresh()).ok)
    for (const bus of [local, single, bob]) {
      const result = await bus.submit(second, 1)
      assert.ok(result.ok, 'second: ' + JSON.stringify(result))
    }
    assert.ok((await bobClient.refresh()).ok)
    verify?.(local.snapshot().state)
    assert.deepEqual(bob.snapshot()!.state, local.snapshot().state)
    for (const client of clients) {
      assert.ok((await client.refresh()).ok)
      verify?.(client.view().snapshot!.state)
      assert.deepEqual(client.view().snapshot!.state, local.snapshot().state)
    }
    assert.deepEqual(hosts[0].authority.record().state, local.snapshot().state)
    assert.deepEqual(hosts[1].authority.record().state, local.snapshot().state)
    const restored = createLocalEditBus({
      scene: 'playground',
      state: initial,
      actorId: 'alice',
      restore: local.record(),
    })
    assert.deepEqual(restored.snapshot().state, local.snapshot().state)
    for (const [index, host] of hosts.entries()) {
      host.close()
      const reopened = createExampleHost(options[index])
      assert.deepEqual(
        reopened.authority.record().state,
        local.snapshot().state,
      )
      assert.equal(reopened.authority.record().revision, 2)
      verify?.(reopened.authority.record().state)
      reopened.close()
    }
  } finally {
    await Promise.all(clients.map((client) => client.close()))
    hosts.forEach((host) => host.close())
    servers.forEach((server) => server.closeAllConnections())
    await Promise.all(
      servers.map(
        (server) =>
          new Promise<void>((resolve) => server.close(() => resolve())),
      ),
    )
    rmSync(directory, {recursive: true, force: true})
  }
}

const modeling = (uid: string, edits: unknown[]) =>
  bindEdit(uid, {
    operation: 'modeling',
    args: [JSON.stringify(edits)],
  })
const constraint = (relativeTo: string) => ({
  id: 'op1',
  kind: 'constraint',
  enabled: true,
  mode: 'above',
  axis: 'Y',
  gap: 1,
  relativeTo,
})

void test('nested constraints and typed recipe edits converge in three modes', async () => {
  configureSharedModeling(
    new WebAssembly.Instance(
      new WebAssembly.Module(
        readFileSync(
          resolve('packages/workbench/src/scene/modeling/kernel.wasm'),
        ),
      ),
    ),
  )
  await parity(
    domainFixture(),
    [
      modeling('lamp', [{op: 'append', modifier: constraint('wall')}]),
      modeling('box', [
        {
          op: 'append',
          modifier: {
            id: 'op1',
            kind: 'recipe',
            enabled: true,
            code: 'result = cyl(0.5, 1)\n',
          },
        },
      ]),
    ],
    [
      modeling('box', [
        {
          op: 'setParam',
          id: 'op1',
          field: 'code',
          value: 'result = cyl(0.75, 1)\n',
        },
        {op: 'append', modifier: {...constraint('lamp'), id: 'op2', gap: 0.5}},
      ]),
    ],
    (state) => {
      const {items, sources} = readScene(state)
      assert.equal(sources.get(items.get('box')!)?.[0]?.uid, 'lamp')
      assert.equal(sources.get(items.get('lamp')!)?.[0]?.uid, 'wall')
      assert.equal((items.get('box')!.solid!.shape.effects![1] as any).gap, 0.5)
      assert.equal(
        (items.get('box')!.solid!.shape.effects![0] as any).code,
        'result = cyl(0.75, 1)\n',
      )
    },
  )
})

void test('knife modifier converges and persists in three modes', async () => {
  configureSharedModeling(
    new WebAssembly.Instance(
      new WebAssembly.Module(
        readFileSync(
          resolve('packages/workbench/src/scene/modeling/kernel.wasm'),
        ),
      ),
    ),
  )
  await parity(
    domainFixture(),
    [
      modeling('box', [
        {
          op: 'append',
          modifier: {
            id: 'op1',
            enabled: true,
            kind: 'meshEdit',
            op: 'knife',
            anchors: [-0.5, 0.25, 0.5, 0.1, 0.6, 0.5, 0.5, 0.65, 0.5],
          },
        },
      ]),
    ],
    [bindEdit('box', {operation: 'position', args: [2, 1, 0]})],
    (state) => {
      const effect = readScene(state).items.get('box')!.solid!.shape.effects![0]
      assert.equal(effect.kind, 'meshEdit')
      assert.equal((effect as any).op, 'knife')
    },
  )
})

void test('editable boundary repair converges in three modes', async () => {
  configureSharedModeling(
    new WebAssembly.Instance(
      new WebAssembly.Module(
        readFileSync(
          resolve('packages/workbench/src/scene/modeling/kernel.wasm'),
        ),
      ),
    ),
  )
  const edit = (commands: unknown[], generation: number) =>
    bindEdit('pen', {
      operation: 'meshEdit',
      args: [JSON.stringify(commands)],
      options: {generation},
    })
  const draw = JSON.stringify([
    {
      op: 'polyline',
      points: [
        [0, 0, 0],
        [2, 0, 0],
        [2, 1, 0],
        [0, 1, 0],
      ],
      closed: true,
    },
  ])
  const created = applySharedEdits(domainFixture(), [
    bindEdit('pen', {
      operation: 'mesh',
      args: [],
      options: {name: 'Repair', draw},
    }),
  ]).state
  const filled = applySharedEdits(created, [
    edit([{op: 'fill', vertices: [1, 2, 3, 4]}], 1),
  ]).state
  const initial = applySharedEdits(filled, [
    edit([{op: 'extrude', face: 9, delta: [0, 0, 0.2]}], 2),
  ]).state
  const cap = readScene(initial)
    .items.get('pen')!
    .solid!.shape.editable!.faces.find((face) => face.id === 9)!
  await parity(
    initial,
    [edit([{op: 'delete', mode: 'onlyFaces', selection: {faces: [9]}}], 3)],
    [edit([{op: 'fill', vertices: cap.vertices}], 4)],
    (state) => {
      const mesh = readScene(state).items.get('pen')!.solid!.shape.editable!
      assert.equal(mesh.generation, 5)
      assert.equal(mesh.faces.length, 6)
      assert.ok(!mesh.faces.some((face) => face.id === 9))
    },
  )
})

void test('selected face separation converges in three modes', async () => {
  configureSharedModeling(
    new WebAssembly.Instance(
      new WebAssembly.Module(
        readFileSync(
          resolve('packages/workbench/src/scene/modeling/kernel.wasm'),
        ),
      ),
    ),
  )
  const draw = JSON.stringify([
    {
      op: 'polyline',
      points: [
        [0, 0, 0],
        [2, 0, 0],
        [2, 1, 0],
        [0, 1, 0],
      ],
      closed: true,
    },
  ])
  const edit = (commands: unknown[], generation: number) =>
    bindEdit('pen', {
      operation: 'meshEdit',
      args: [JSON.stringify(commands)],
      options: {generation},
    })
  const created = applySharedEdits(domainFixture(), [
    bindEdit('pen', {
      operation: 'mesh',
      args: [],
      options: {name: 'Selection', draw},
    }),
  ]).state
  const filled = applySharedEdits(created, [
    edit([{op: 'fill', vertices: [1, 2, 3, 4]}], 1),
  ]).state
  const initial = applySharedEdits(filled, [
    edit([{op: 'extrude', face: 9, delta: [0, 0, 0.2]}], 2),
  ]).state
  await parity(
    initial,
    [
      bindEdit('pen', {
        operation: 'separateMesh',
        args: ['selected', 'part', JSON.stringify({mode: 'face', ids: [9]})],
      }),
    ],
    [bindEdit('pen', {operation: 'position', args: [1, 0, 0]})],
    (state) => {
      const items = readScene(state).items
      assert.ok(items.has('part:1'))
      assert.equal(items.get('pen')!.solid!.shape.editable!.faces.length, 5)
      assert.equal(items.get('part:1')!.solid!.shape.editable!.faces.length, 1)
    },
  )
})
