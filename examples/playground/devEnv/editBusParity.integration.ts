import {createLocalEditAuthority} from '../../../packages/workbench/src/scene/collaboration/authority'
import {bindEdit} from '../../../packages/workbench/src/scene/agent/editCommands'
import {readAssetBytes} from '../../../packages/workbench/src/scene/modeling/importBytes'
import {
  resolveImport,
  importCommand,
  encodeImportRequest,
  decodeImportRequest,
} from '../../../packages/workbench/src/scene/collaboration/importTransport'
import {largeMeshScene} from './gridFixture'
import {
  geometryCache,
  geometryMime,
} from '../../../packages/workbench/src/scene/collaboration/geometryTransport'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer} from 'node:http'
import type {AddressInfo} from 'node:net'
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  readdirSync,
  writeFileSync,
} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {createExampleHost, exampleScene} from './sharedHost'
import {
  domainFixture,
  extrusion,
} from '../../../packages/workbench/src/scene/collaboration/domainFixture'
import {configureSharedModeling} from '../../../packages/workbench/src/scene/collaboration/domain'
import {
  createLocalEditBus,
  createSharedEditBus,
} from '../../../packages/workbench/src/scene/collaboration/editBus'
import {
  geometryId,
  packGeometry,
  createHeadlessSession,
  sharedHttp,
} from '../../../packages/workbench/src/scene/collaboration/protocol'

import {readScene} from '../../../packages/workbench/src/scene/collaboration/domainScene'
import {sampleObjectActions} from '../../../packages/workbench/src/scene/animationStrips/actionSampling'
import {parseAnimationTracks} from '../../../packages/workbench/src/scene/animationStrips/model'
import {Vector3} from 'three'
import {nodeEditCatalog} from './nodeEditCatalog'
import {editCatalog} from '../src/editCatalog'
import {jointScene} from '../src/editScene'
import {modelCommand} from '../../../packages/workbench/src/scene/collaboration/projectModels'
import {anchorGlbFixture} from '../../../packages/workbench/src/scene/collaboration/anchorGlbFixture'
import {catalogContext} from '../../../packages/workbench/src/scene/collaboration/domainAssets'
import {anchorWorld} from '../../../packages/workbench/src/scene/collaboration/domainAnchor'
import type {SharedDomainContext} from '../../../packages/workbench/src/scene/collaboration/domainTexture'

async function parity(
  initial: unknown,
  first: {uid: string; source: string}[],
  second: {uid: string; source: string}[],
  verify?: (state: unknown) => void,
  domainContext?: SharedDomainContext,
) {
  const local = createLocalEditBus({
    scene: 'playground',
    state: initial,
    actorId: 'alice',
    domainContext,
  })
  const directory = mkdtempSync(join(tmpdir(), 'parity-'))
  const options = [0, 1, 2].map((i) => ({
    state: initial,
    now: Date.now,
    ttl: 30000,
    file: join(directory, String(i)),
    domainContext,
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
    const delegated = createSharedEditBus(await open(urls[2], 'agent-a'))
    const alice = createSharedEditBus(await open(urls[1], 'alice'))
    const bobClient = await open(urls[1], 'bob')
    const bob = createSharedEditBus(bobClient)
    for (const bus of [local, single, alice, delegated]) {
      const result = await bus.submit(first, 0)
      assert.ok(result.ok, 'first: ' + JSON.stringify(result))
    }
    assert.ok((await bobClient.refresh()).ok)
    for (const bus of [local, single, bob, delegated]) {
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
      domainContext,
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

void test('local, single shared and multi-user shared transforms converge over HTTP', async () => {
  await parity(
    exampleScene(),
    [{uid: 'box-a', source: 'target | position(4, 1, 0)'}],
    [{uid: 'box-b', source: 'target | position(7, 1, 0)'}],
  )
})

void test('extrusion and animation edits converge across the three modes', async () => {
  const bytes = readFileSync(
    resolve('packages/workbench/src/scene/modeling/kernel.wasm'),
  )
  configureSharedModeling(
    new WebAssembly.Instance(new WebAssembly.Module(bytes)),
  )
  await parity(
    domainFixture(),
    [{uid: 'panel', source: extrusion}],
    [
      {
        uid: 'film',
        source:
          'target | action_key("position",1,[2,0,0],strip="slide",scope="all")',
      },
    ],
    (state) => {
      const tracks = parseAnimationTracks(
        String(readScene(state).objects.Film.animationTracks),
      )
      for (const t of [0, 250, 500, 750]) {
        const result = sampleObjectActions(tracks, t)
        assert.equal(result?.position?.x, t / 500)
      }
    },
  )
})

void test('pose, shared material, Boolean input and hierarchy survive all executors', async () => {
  const bytes = readFileSync(
    resolve('packages/workbench/src/scene/modeling/kernel.wasm'),
  )
  configureSharedModeling(
    new WebAssembly.Instance(new WebAssembly.Module(bytes)),
  )
  const stage = domainFixture()
  const index = readScene(stage)
  index.objects.Placements.list = JSON.stringify(
    index.entries.map((entry) =>
      ['Box', 'Lamp'].includes(entry.key)
        ? {...entry, materialId: 'shared'}
        : entry,
    ),
  )
  await parity(
    stage,
    [
      {uid: 'lamp', source: 'target | position(0.35,0.2,0.1)'},
      {uid: 'box', source: 'target | material("#936144",roughness=0.4)'},
      {uid: 'actor', source: 'target | fk("Head",[0,0,0.6,0.8])'},
    ],
    [
      {uid: 'wall', source: 'target | parent("lamp")'},
      {uid: 'box', source: 'target | boolean("lamp","difference",linked=true)'},
    ],
    (state) => {
      const {items, parents, sources, objects} = readScene(state)
      assert.deepEqual(
        objects.Box.materialOverrides,
        objects.Lamp.materialOverrides,
      )
      assert.equal(parents.get(items.get('wall')!)?.uid, 'lamp')
      assert.equal(sources.get(items.get('box')!)?.[0]?.uid, 'lamp')
      assert.match(String(objects.Actor.pose), /0.6/)
    },
  )
})

void test('large editable geometry survives real extrusion, binary synchronization and disk restart in three modes', async () => {
  const wasm = readFileSync(
    resolve('packages/workbench/src/scene/modeling/kernel.wasm'),
  )
  configureSharedModeling(
    new WebAssembly.Instance(new WebAssembly.Module(wasm)),
  )
  const initial = largeMeshScene(86)
  const document = String(
    initial.sheetsById.Scene.staticOverrides.byObject.Box.modelingDocument,
  )
  assert.ok(document.length > 1024 * 1024)
  const topology = JSON.parse(document).base.editable
  const face = topology.faces[0].id
  const vertices = topology.vertices.map((v: {id: number}) => v.id)
  assert.ok(JSON.stringify(vertices).length > 32768)
  await parity(
    initial,
    [
      {
        uid: 'box',
        source:
          'target | meshEdit(' +
          JSON.stringify(
            JSON.stringify([
              {
                op: 'transform',
                selection: {vertices},
                matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 2, 1],
              },
              {op: 'extrude', face, delta: [0, 0, 1]},
            ]),
          ) +
          ', generation=0)',
      },
    ],
    [{uid: 'box', source: 'target | position(3, 1, 0)'}],
    (state) => {
      const props = readScene(state).objects.Box
      assert.deepEqual(props.position, {x: 3, y: 1, z: 0})
      const mesh = JSON.parse(String(props.modelingDocument)).base.editable
      assert.equal(mesh.generation, 1)
      assert.ok(mesh.faces.length > 86 * 86)
      assert.equal(mesh.vertices.at(-1).position[2], 3)
    },
  )
})

void test('negotiated geometry cache skips known blocks and rejects corruption without poisoning retries', async () => {
  const state = largeMeshScene(71)
  const host = createExampleHost({state, now: Date.now, ttl: 30000})
  const server = createServer(host.handle)
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const url =
      'http://127.0.0.1:' +
      (server.address() as AddressInfo).port +
      '/collaboration'
    const headers = {
      Authorization: 'Bearer alice',
      'X-Scene-Client': crypto.randomUUID(),
      'Content-Type': 'application/json',
    }
    const post = (geometry?: string[], padding?: string) =>
      fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          protocol: 4,
          request: {kind: 'snapshot'},
          geometry,
          padding,
        }),
      })
    assert.equal((await post(['bad-id'])).status, 400)
    const legacy = await (await post()).json()
    assert.deepEqual(legacy.snapshot.state, state)
    const cache = geometryCache()
    const initial = cache()
    const response = await post(initial.known)
    assert.equal(response.headers.get('content-type'), geometryMime)
    const bytes = await response.arrayBuffer()
    const corrupt = bytes.slice(0)
    const view = new Uint8Array(corrupt)
    view[view.length - 1] ^= 1
    assert.throws(() => initial.decode(corrupt))
    assert.equal(cache().known.length, 0)
    assert.deepEqual(initial.decode(bytes), legacy)
    const second = cache()
    assert.ok(second.known.length)
    const repeat = await (await post(second.known)).arrayBuffer()
    assert.ok(repeat.byteLength < bytes.byteLength / 4)
    assert.deepEqual(second.decode(repeat), legacy)
    assert.throws(() => geometryCache()().decode(repeat))
    assert.equal((await post([], 'a'.repeat(300000))).status, 200)
    assert.equal((await post([], 'a'.repeat(8 * 1024 * 1024))).status, 413)
    console.log({
      jsonBytes: Buffer.byteLength(JSON.stringify(legacy)),
      firstFrame: bytes.byteLength,
      cachedFrame: repeat.byteLength,
      blocks: second.known.length,
    })
  } finally {
    host.close()
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

void test('local asynchronous persistence exposes only durable revisions and retries a failed save', async () => {
  let rejectSave!: (reason: Error) => void
  let fail = true
  const bus = createLocalEditBus({
    scene: 'playground',
    actorId: 'alice',
    state: exampleScene(),
    persistAsync: async () => {
      if (fail)
        await new Promise<void>((_, reject) => {
          rejectSave = reject
        })
    },
  })
  const before = bus.record()
  const edits = [{uid: 'box-a', source: 'target | position(5,0,0)'}]
  const pending = bus.submit(edits, 0)
  assert.deepEqual(bus.record(), before)
  assert.equal((await bus.submit(edits, 0)).ok, false)
  rejectSave(new Error('storage full'))
  assert.equal((await pending).ok, false)
  assert.deepEqual(bus.record(), before)
  fail = false
  assert.ok((await bus.submit(edits, 0)).ok)
  assert.equal(bus.snapshot().revision, 1)
  assert.ok((await bus.undo()).ok)
  assert.ok((await bus.redo()).ok)
  assert.equal(bus.snapshot().revision, 3)
})

void test('authority refuses damaged resources at restart and repairs live disk damage before publication', () => {
  const directory = mkdtempSync(join(tmpdir(), 'binary-authority-'))
  const file = join(directory, 'record')
  const options = {file, state: largeMeshScene(71), now: Date.now, ttl: 30000}
  const host = createExampleHost(options)
  try {
    const folder = file + '.geometry'
    const blocks = readdirSync(folder)
    assert.ok(blocks.length > 1)
    const path = join(folder, blocks[0])
    const original = readFileSync(path)
    const corrupt = new Uint8Array(original)
    corrupt[corrupt.length - 1] ^= 1
    writeFileSync(path, corrupt)
    assert.throws(() => createExampleHost(options), /Corrupt geometry/)
    host.revoke('agent-a')
    assert.deepEqual(readFileSync(path), original)
    assert.deepEqual(readdirSync(folder), blocks)
    const restored = createExampleHost(options)
    try {
      assert.deepEqual(restored.authority.record(), host.authority.record())
    } finally {
      restored.close()
    }
  } finally {
    host.close()
    rmSync(directory, {recursive: true, force: true})
  }
})

void test('a full 4 MiB OBJ import uses identical authority evaluation and survives reloading in all modes', async () => {
  const wasm = readFileSync(
    resolve('packages/workbench/src/scene/modeling/kernel.wasm'),
  )
  configureSharedModeling(
    new WebAssembly.Instance(new WebAssembly.Module(wasm)),
  )
  const bytes = Buffer.alloc(4 * 1024 * 1024, 'x')
  bytes.write(
    'v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 3 1 4\n#',
  )
  const asset = {format: 'obj', data: bytes.toString('base64')}
  const command = (code: string, extra: unknown[] = []) => ({
    uid: 'box-a',
    source:
      'target | modeling(' +
      JSON.stringify(
        JSON.stringify([
          {
            op: 'append',
            modifier: {id: 'op1', enabled: true, kind: 'recipe', code, asset},
          },
          ...extra,
        ]),
      ) +
      ')',
  })
  const stage = exampleScene()
  const bus = createLocalEditBus({
    scene: 'playground',
    state: stage,
    actorId: 'alice',
  })
  assert.equal(
    (await bus.submit([command('result = base | solidify(0.1)')], 0)).ok,
    false,
  )
  const override = {
    op: 'setParam',
    id: 'op1',
    field: 'code',
    value: 'result = base | solidify(0.1)',
  }
  assert.equal(
    (await bus.submit([command('result = base', [override])], 0)).ok,
    false,
  )
  assert.equal(bus.snapshot().revision, 0)
  assert.ok((await bus.submit([command('result = base')], 0)).ok)
  const saved = bus.record()
  assert.equal(
    (
      await bus.submit(
        [
          {
            uid: 'box-a',
            source:
              'target | modeling(' +
              JSON.stringify(JSON.stringify([override])) +
              ')',
          },
        ],
        1,
      )
    ).ok,
    false,
  )
  assert.deepEqual(bus.record(), saved)
  await parity(
    stage,
    [command('result = base')],
    [{uid: 'box-a', source: 'target | position(2, 1, 0)'}],
    (state) => {
      const shape = readScene(state).items.get('box-a')!.solid!.shape
      const effect = shape.effects?.[0]
      assert.ok(effect?.kind === 'recipe' && effect.asset?.data === asset.data)
    },
  )
})

void test('binary imports preserve arbitrary bytes, enforce framing and reject mismatched content before saving', async () => {
  configureSharedModeling(
    new WebAssembly.Instance(
      new WebAssembly.Module(
        readFileSync(
          resolve('packages/workbench/src/scene/modeling/kernel.wasm'),
        ),
      ),
    ),
  )
  const bytes = Uint8Array.from({length: 256}, (_, i) => i)
  const edit = bindEdit('box-a', importCommand('op1', 'stl', bytes))
  const frame = encodeImportRequest({
    kind: 'acquire',
    base: 0,
    incarnation: 'test',
    intent: {
      kind: 'edit',
      edits: [edit, {uid: 'box-a', source: 'target | position(1,2,3)'}, edit],
    },
  })!
  assert.ok(frame)
  assert.deepEqual(frame.slice(-256), bytes)
  const request = decodeImportRequest(frame).request
  assert.ok(request.kind === 'acquire' && request.intent.kind === 'edit')
  assert.deepEqual(request.intent.edits[0], edit)
  assert.deepEqual(request.intent.edits[2], edit)
  assert.throws(() => decodeImportRequest(frame.slice(0, -1)))
  assert.throws(() => decodeImportRequest(Uint8Array.from([...frame, 0])))
  assert.throws(() =>
    decodeImportRequest(new Uint8Array([255, 255, 255, 255, 0])),
  )
  assert.throws(() => importCommand('op1', 'obj', new Uint8Array(4194305)))
  assert.throws(() => importCommand('op1', 'obj', new Uint8Array()))
  const bus = createLocalEditBus({
    scene: 'playground',
    state: exampleScene(),
    actorId: 'alice',
  })
  const input = Buffer.from(
    'v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 3 1 4\n#x',
  )
  const command = bindEdit(
    'box-a',
    importCommand(
      'op1',
      'obj',
      new Uint8Array(input.buffer, input.byteOffset, input.length),
    ),
  )
  input[input.length - 1]++
  assert.equal((await bus.submit([command], 0)).ok, false)
  assert.equal(bus.snapshot().revision, 0)
  input[input.length - 1]--
  assert.ok((await bus.submit([command], 0)).ok)
  const options = {scene: 'playground', actorId: 'alice', state: exampleScene()}
  const authority = createLocalEditAuthority(options)
  const intent = {kind: 'edit' as const, edits: [command]}
  assert.ok(authority.execute(intent, 0, 'import').ok)
  const saved = authority.record()
  const savedRequest = Object.values(saved.requests)[0]
  assert.match(savedRequest.signature, /^import-v1:[a-f0-9]{64}$/)
  assert.doesNotMatch(JSON.stringify(saved.histories), /raw:|upload/)
  const restored = createLocalEditAuthority({...options, restore: saved})
  assert.ok(restored.execute(intent, 0, 'import').ok)
  input[input.length - 1]++
  assert.equal(restored.execute(intent, 0, 'import').ok, false)
  input[input.length - 1]--
  assert.equal(restored.snapshot().revision, 1)
  const oldSource = JSON.stringify([
    0,
    {kind: 'edit', edits: [resolveImport(command)]},
  ])
  savedRequest.signature =
    'sha256:' + geometryId(new TextEncoder().encode(oldSource))
  const legacy = createLocalEditAuthority({...options, restore: saved})
  assert.ok(legacy.execute(intent, 0, 'import').ok)
  assert.equal(legacy.snapshot().revision, 1)
  const blocks = new Map<string, Uint8Array>()
  const manifest = packGeometry(bus.record(), (id, bytes) =>
    blocks.set(id, bytes),
  )
  assert.ok(blocks.size > 0)
  assert.doesNotMatch(JSON.stringify(manifest), /[\u0100-\u01ff]{12}/)
})

void test('raw 4 MiB import travels through the same local and remote authority with disk recovery', async () => {
  const wasm = readFileSync(
    resolve('packages/workbench/src/scene/modeling/kernel.wasm'),
  )
  configureSharedModeling(
    new WebAssembly.Instance(new WebAssembly.Module(wasm)),
  )
  const input = Buffer.alloc(4 * 1024 * 1024, 'x')
  input.write(
    'v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 3 1 4\n#',
  )
  const edit = bindEdit(
    'box-a',
    importCommand(
      'op1',
      'obj',
      new Uint8Array(input.buffer, input.byteOffset, input.length),
    ),
  )
  assert.ok(edit.source.length < 512)
  await parity(
    exampleScene(),
    [edit],
    [{uid: 'box-a', source: 'target | position(2,1,0)'}],
    (state) => {
      const effect =
        readScene(state).items.get('box-a')!.solid!.shape.effects?.[0]
      assert.ok(
        effect?.kind === 'recipe' && effect.asset?.data.startsWith('sha256:'),
      )
      assert.ok(input.equals(readAssetBytes(effect.asset!)))
    },
  )
})

void test('geometry parity: join and restore both parameter stacks after a translation', async () => {
  const bytes = readFileSync(
    resolve('packages/workbench/src/scene/modeling/kernel.wasm'),
  )
  configureSharedModeling(
    new WebAssembly.Instance(new WebAssembly.Module(bytes)),
  )
  const initial = domainFixture()
  const before = readScene(initial)
  await parity(
    initial,
    [
      bindEdit('box', {
        operation: 'joinMeshes',
        args: [JSON.stringify(['lamp'])],
      }),
    ],
    [
      bindEdit('box', {operation: 'position', args: [3, 1, 0]}),
      bindEdit('box', {
        operation: 'separateMesh',
        args: ['sources', 'restored'],
      }),
    ],
    (state) => {
      const {items} = readScene(state)
      assert.equal(items.has('lamp'), false)
      assert.deepEqual(items.get('restored:1')?.position, [5, 1, 0])
      assert.deepEqual(items.get('box')?.solid, before.items.get('box')?.solid)
      assert.deepEqual(
        items.get('restored:1')?.solid,
        before.items.get('lamp')?.solid,
      )
    },
  )
})

void test('geometry parity: draw and fill an open boundary while adding a constraint', async () => {
  const bytes = readFileSync(
    resolve('packages/workbench/src/scene/modeling/kernel.wasm'),
  )
  configureSharedModeling(
    new WebAssembly.Instance(new WebAssembly.Module(bytes)),
  )
  const draw = JSON.stringify([
    {
      op: 'polyline',
      points: [
        [1, 0, 2],
        [3, 0, 2],
        [3, 1, 2],
      ],
      closed: true,
    },
  ])
  const constraint = {
    id: 'op1',
    kind: 'constraint',
    relativeTo: 'lamp',
    axis: 'Y',
    mode: 'above',
    gap: 1,
    enabled: true,
  }
  await parity(
    domainFixture(),
    [
      bindEdit('pen', {
        operation: 'mesh',
        args: [],
        options: {name: 'Drawing', draw},
      }),
    ],
    [
      bindEdit('pen', {
        operation: 'meshEdit',
        args: [JSON.stringify([{op: 'fill', vertices: [1, 2, 3]}])],
        options: {generation: 1},
      }),
      bindEdit('box', {
        operation: 'modeling',
        args: [JSON.stringify([{op: 'append', modifier: constraint}])],
      }),
    ],
    (state) => {
      const {items, sources} = readScene(state)
      assert.equal(sources.get(items.get('box')!)?.[0]?.uid, 'lamp')
      const pen = items.get('pen')!
      assert.deepEqual(pen.position, [1, 0, 2])
      const mesh = pen.solid!.shape.editable!
      assert.equal(mesh.generation, 2)
      assert.equal(mesh.faces.length, 1)
      assert.deepEqual(
        mesh.vertices.map((v) => v.position),
        [
          [0, 0, 0],
          [2, 0, 0],
          [2, 1, 0],
        ],
      )
    },
  )
})

void test('Studio fields, dimension keys and reset converge for local, remote, peer and delegated Agent after reopening', async () => {
  configureSharedModeling(
    new WebAssembly.Instance(
      new WebAssembly.Module(
        readFileSync(
          resolve('packages/workbench/src/scene/modeling/kernel.wasm'),
        ),
      ),
    ),
  )
  const light = 'property:Key Light'
  const width = 'modelingParams.width'
  await parity(
    domainFixture(),
    [
      bindEdit(light, {
        operation: 'property',
        args: ['set', 'color', [0.2, 0.3, 0.4, 1]],
      }),
      bindEdit(light, {
        operation: 'property',
        args: ['add_track', 'intensity'],
      }),
      bindEdit(light, {
        operation: 'property',
        args: ['add_key', 'intensity', 'lamp', 1, 3],
      }),
      bindEdit('box', {
        operation: 'modeling_key',
        args: ['add_key', width, 'width-key', 1, 4],
      }),
    ],
    [
      bindEdit(light, {
        operation: 'property',
        args: ['make_static', 'intensity', 3],
      }),
      bindEdit('box', {
        operation: 'modeling_key',
        args: ['make_static', width, 4],
      }),
      bindEdit(light, {operation: 'property', args: ['reset', 'color']}),
    ],
    (state) => {
      const {objects, tracks} = readScene(state)
      assert.deepEqual(objects['Key Light'], {intensity: 3})
      assert.equal((objects.Box.modelingParams as {width: number}).width, 4)
      assert.equal(tracks.Box, undefined)
      assert.equal(tracks['Key Light'], undefined)
    },
  )
})

void test('imported skeletal model anchor binding converges across all authorities and restart', async () => {
  const catalog = editCatalog()
  const context = {...catalog, models: catalog.registeredModels}
  const command = modelCommand({
    glb: anchorGlbFixture(),
    name: 'Third party',
    rig: 'third-party',
    boneCount: 2,
    vertexCount: 3,
  })
  const target = 'anchor:Child'
  await parity(
    jointScene(),
    [
      bindEdit(command.uid!, command),
      bindEdit('imported', {
        operation: 'place_model',
        args: [command.uid, [0, 0, 0]],
        options: {name: 'Imported'},
      }),
      bindEdit(target, {operation: 'anchor_create', args: [[2, 3, 4]]}),
    ],
    [
      bindEdit(target, {
        operation: 'anchor_parent',
        args: ['bone:Imported#head', 0],
      }),
    ],
    (state) => {
      const index = readScene(state)
      assert.equal(index.objects.Child.parent, 'bone:Imported#head')
      assert.ok(
        anchorWorld(index, target, catalogContext(state, context)).distanceTo(
          new Vector3(2, 3, 4),
        ) < 1e-8,
      )
    },
    context,
  )
})

void test('animated skeletal anchor binding converges across all authorities and restart', async () => {
  const context = await nodeEditCatalog()
  const target = 'anchor:Animated Child'
  await parity(
    jointScene(),
    [
      bindEdit(target, {operation: 'anchor_create', args: [[2, 3, 4]]}),
      bindEdit('actor', {operation: 'add_bone_track', args: ['body']}),
      bindEdit('actor', {
        operation: 'insert_strip',
        args: ['body', 'walk', 'seed-animation-c16ee0ef2ad05154', 0, 1000, 1],
      }),
    ],
    [
      bindEdit(target, {
        operation: 'anchor_parent',
        args: ['bone:Actor#head', 0.5],
      }),
    ],
    (state) => {
      const index = readScene(state)
      assert.equal(index.objects['Animated Child'].parent, 'bone:Actor#head')
      assert.ok(
        anchorWorld(index, target, context, 0.5).distanceTo(
          new Vector3(2, 3, 4),
        ) < 1e-8,
      )
      assert.ok(
        anchorWorld(index, target, context, 0).distanceTo(
          new Vector3(2, 3, 4),
        ) > 1e-5,
      )
    },
    context,
  )
})
