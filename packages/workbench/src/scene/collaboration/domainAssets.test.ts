import {scanAssetHealth} from './assetHealth'
import {boxDocument} from '../modeling/document'
import {LibraryError, retryAssetRead} from '../assetLibrary/source'
import {bindEdit} from '../agent/editCommands'
import {attachProjectAssets, modelCommand, poseCommand} from './projectModels'
import {projectAssets, projectModels} from './domainAssets'
import {domainFixture} from './domainFixture'
import {createLocalEditBus} from './editBus'
import {readScene, upgradeSharedScene} from './domainScene'
import {geometryId, packGeometry, unpackGeometry} from './geometryAssets'
import {createSharedAuthority} from './authority'
import {createSharedClient} from './client'
import {editBridgeRegistry} from '../agent/editBridge'
import {decodeImportRequest, encodeImportRequest} from './importTransport'
import type {SharedActor} from './shared'
import {Library} from '../assetLibrary/library'

// Other Studio suites install placeholder URL implementations. Give the
// Three loader a fresh in-memory blob registry with no network fallback.
const original = {
  create: URL.createObjectURL,
  revoke: URL.revokeObjectURL,
  fetch: globalThis.fetch,
}
beforeEach(() => {
  const blobs = new Map<string, Blob>()
  let sequence = 0
  URL.createObjectURL = (blob) => {
    if (!(blob instanceof Blob)) throw new Error('Expected blob')
    const url = 'blob:test-' + ++sequence
    blobs.set(url, blob)
    return url
  }
  URL.revokeObjectURL = (url) => {
    blobs.delete(url)
  }
  globalThis.fetch = async (input) => {
    const blob = blobs.get(
      typeof input === 'string' || input instanceof URL
        ? String(input)
        : input.url,
    )
    if (!blob) throw new Error('Unknown URL')
    return new Response(blob)
  }
})
afterEach(() => {
  URL.createObjectURL = original.create
  URL.revokeObjectURL = original.revoke
  globalThis.fetch = original.fetch
})

function triangle(uri?: string) {
  const json = JSON.stringify({
    asset: {version: '2.0'},
    buffers: [{byteLength: 36, uri}],
    bufferViews: [{buffer: 0, byteLength: 36}],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: 'VEC3',
        min: [0, 0, 0],
        max: [1, 1, 0],
      },
    ],
    meshes: [{primitives: [{attributes: {POSITION: 0}}]}],
    scenes: [{nodes: [0]}],
    nodes: [{mesh: 0}],
  })
  const data = new TextEncoder().encode(
    json.padEnd(4 * Math.ceil(json.length / 4)),
  )
  const glb = new ArrayBuffer(data.length + 64)
  new Uint32Array(glb, 0, 5).set([
    0x46546c67,
    2,
    glb.byteLength,
    data.length,
    0x4e4f534a,
  ])
  new Uint8Array(glb, 20).set(data)
  new Uint32Array(glb, data.length + 20, 2).set([36, 0x004e4942])
  new Float32Array(glb, data.length + 28).set([0, 0, 0, 1, 0, 0, 0, 1, 0])
  const cmd = modelCommand({
    glb,
    name: 'Triangle',
    boneCount: 0,
    vertexCount: 3,
    rig: 'static',
  })
  return bindEdit(cmd.uid, cmd)
}
const settings = {
  scene: 'models',
  actorId: 'alice',
  state: domainFixture(),
  domainContext: {models: new Set(['chair'])},
}
test('project model persists through binary storage, placement, recovery and deletion checks', async () => {
  const bus = createLocalEditBus(settings)
  const edit = triangle()
  const id = edit.uid
  expect(await bus.submit([triangle('https://example.org')], 0)).toMatchObject({
    ok: false,
  })
  expect(
    await bus.submit([{...edit, upload: new Uint8Array(100)}], 0),
  ).toMatchObject({ok: false})
  expect(await bus.submit([edit], 0)).toMatchObject({ok: true})
  const chunks = new Map<string, Uint8Array>()
  const packed = packGeometry(bus.record(), (id, data) => chunks.set(id, data))
  expect(chunks.size).toBeGreaterThan(0)
  const reopened = createLocalEditBus({
    ...settings,
    restore: unpackGeometry(packed, (id) => chunks.get(id)!),
  })
  expect(projectModels(reopened.snapshot().state)[0].entry.id).toEqual(id)
  expect(
    await reopened.submit(
      [bindEdit(id, {operation: 'rename_asset', args: ['Test']})],
      1,
    ),
  ).toMatchObject({ok: true})
  const place = bindEdit('new', {
    operation: 'place_model',
    args: [id, [0, 0, 0]],
    options: {name: 'Mesh'},
  })
  expect(await reopened.submit([place], 2)).toMatchObject({ok: true})
  const remove = bindEdit(id, {operation: 'delete_asset', args: []})
  expect(await reopened.submit([remove], 3)).toMatchObject({ok: false})
  expect(
    await reopened.submit(
      [bindEdit('new', {operation: 'retry_model', args: []})],
      3,
    ),
  ).toMatchObject({ok: true})
  expect(
    await reopened.submit(
      [bindEdit('new', {operation: 'replace_model', args: ['chair']})],
      4,
    ),
  ).toMatchObject({ok: true})
  expect(
    readScene(reopened.snapshot().state).items.get('new')?.entry,
  ).toMatchObject({libraryEntryId: 'chair', loadAttempt: 2})
  expect(await reopened.submit([remove], 5)).toMatchObject({ok: true})
})
test('delegated model placement uses the same persisted catalog and revision checks', async () => {
  const authority = createSharedAuthority({...settings, now: () => 1, ttl: 30})
  const actor: SharedActor = {
    scene: 'models',
    id: 'bot',
    session: 'one',
    type: 'agent',
    delegation: {
      from: 'alice',
      operations: ['*'],
      resources: ['*'],
      expires: 100,
      maxEdits: 8,
    },
  }
  const client = createSharedClient({
    transport: {
      async send(request) {
        const frame = encodeImportRequest(request)
        return authority.handle(
          actor,
          frame ? decodeImportRequest(frame).request : request,
        )
      },
    },
  })
  try {
    await client.join()
    const edit = triangle()
    const registry = editBridgeRegistry(client)
    const context = {requestId: 'id', signal: new AbortController().signal}
    expect(registry.has('assets.importModels')).toBe(true)
    expect(await client.begin([edit], 0)).toMatchObject({ok: true})
    expect(await client.commit()).toMatchObject({ok: true})
    await expect(
      registry.execute(
        'assets.get',
        {expectedRevision: 1, assetId: edit.uid},
        context,
      ),
    ).resolves.toMatchObject({entry: {name: 'Triangle'}})
    const args = {
      expectedRevision: 1,
      name: 'Triangle',
      assetId: edit.uid,
      position: {x: 0, y: 0, z: 0},
    }
    await expect(
      registry.execute('models.create', args, context),
    ).resolves.toMatchObject({revision: 2, objectId: 'model:Triangle'})
    await expect(
      registry.execute('models.create', args, context),
    ).rejects.toMatchObject({code: 'REVISION_CONFLICT'})
  } finally {
    await client.close()
  }
})

test('a reopened project serves original model and animation bytes and pose entries from its own library', async () => {
  const domainContext = {
    ...settings.domainContext,
    animationCatalog: {
      modelRigs: new Map([['figure', 'human']]),
      clips: new Map(),
    },
  }
  const bus = createLocalEditBus({...settings, domainContext})
  const pose = poseCommand('Nod', {
    rig: 'human',
    bones: {Head: {rotation: [0, 0, 0, 1]}},
  })
  const upload = triangle().upload!
  const doc = {
    asset: {version: '2.0'},
    buffers: [{byteLength: 36}],
    bufferViews: [{buffer: 0, byteLength: 36}],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 2,
        type: 'SCALAR',
        min: [0],
        max: [1],
      },
      {
        bufferView: 0,
        byteOffset: 8,
        componentType: 5126,
        count: 2,
        type: 'VEC3',
      },
    ],
    scenes: [{nodes: [0]}],
    nodes: [{name: 'Head'}],
    animations: [
      {
        samplers: [{input: 0, output: 1}],
        channels: [{sampler: 0, target: {node: 0, path: 'translation'}}],
      },
    ],
  }
  const json = JSON.stringify(doc)
  const data = new TextEncoder().encode(
    json.padEnd(Math.ceil(json.length / 4) * 4),
  )
  const clip = new Uint8Array(data.length + 64)
  new Uint32Array(clip.buffer, 0, 5).set([
    0x46546c67,
    2,
    clip.length,
    data.length,
    0x4e4f534a,
  ])
  clip.set(data, 20)
  new Uint32Array(clip.buffer, data.length + 20, 2).set([36, 0x004e4942])
  new Float32Array(clip.buffer, data.length + 28).set([
    0, 1, 0, 0, 0, 0, 1, 0, 0,
  ])
  const id = 'animation-' + geometryId(clip)
  expect(
    await bus.submit(
      [
        triangle(),
        bindEdit(pose.uid, pose),
        bindEdit(id, {
          operation: 'import_asset',
          args: ['Wave', 'human', 1000000, 0, 0],
          upload: clip,
        }),
      ],
      0,
    ),
  ).toMatchObject({ok: true})
  expect(
    await bus.submit(
      [
        bindEdit('actor', {operation: 'add_bone_track', args: ['legs']}),
        bindEdit('actor', {
          operation: 'insert_strip',
          args: ['legs', 'walk', id, 0, 800, 1],
        }),
      ],
      1,
    ),
  ).toMatchObject({ok: true})
  expect(
    await bus.submit([bindEdit(id, {operation: 'delete_asset', args: []})], 2),
  ).toMatchObject({ok: false})
  const library = new Library({sources: []})
  const source = attachProjectAssets(library)
  source.sync(JSON.parse(JSON.stringify(bus.snapshot().state)))
  const entries = await library.listEntries()
  expect(entries).toHaveLength(3)
  expect(await library.getEntry(pose.uid)).toMatchObject({
    name: 'Nod',
    kind: 'pose',
  })
  for (const entry of entries)
    if (entry.kind !== 'pose') {
      const url = await library.getBlobUrl(entry.blobId)
      const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer())
      expect(bytes).toEqual(entry.kind === 'model' ? upload : clip)
    }
  source.close()
  expect(await library.listEntries()).toHaveLength(0)
})

test('delegated save and apply use authorized persistent poses and never a local library', async () => {
  const state = domainFixture()
  const registry = state.sheetsById.Scene.staticOverrides.byObject.Placements
  const entries = JSON.parse(String(registry.list))
  entries.find((entry: {uid: string}) => entry.uid === 'actor').skeletonId =
    'human'
  registry.list = JSON.stringify(entries)
  const authority = createSharedAuthority({
    ...settings,
    state,
    now: () => 1,
    ttl: 30,
  })
  const actor: SharedActor = {
    scene: 'models',
    id: 'bot',
    session: 'one',
    type: 'agent',
    delegation: {
      from: 'alice',
      operations: ['*'],
      resources: ['*'],
      expires: 100,
      maxEdits: 8,
    },
  }
  const client = createSharedClient({
    transport: {
      async send(request) {
        return authority.handle(actor, request)
      },
    },
  })
  try {
    await client.join()
    const bridge = editBridgeRegistry(client)
    const context = {requestId: 'id', signal: new AbortController().signal}
    await expect(
      bridge.execute(
        'poses.saveCurrent',
        {objectId: 'model:Actor', expectedRevision: 0},
        context,
      ),
    ).resolves.toMatchObject({revision: 1, entry: {kind: 'pose'}})
    const assetId = projectAssets(client.view().snapshot!.state)[0].entry.id
    await expect(
      bridge.execute(
        'poses.apply',
        {objectId: 'model:Actor', expectedRevision: 1, assetId},
        context,
      ),
    ).resolves.toMatchObject({revision: 2})
  } finally {
    await client.close()
  }
})

test('delegated generated models pass the real GLB export and storage boundary', async () => {
  const original = globalThis.ProgressEvent
  if (!original)
    Object.assign(globalThis, {ProgressEvent: class extends Event {}})
  const authority = createSharedAuthority({...settings, now: () => 1, ttl: 30})
  const actor: SharedActor = {
    scene: 'models',
    id: 'bot',
    session: 'one',
    type: 'agent',
    delegation: {
      from: 'alice',
      operations: ['*'],
      resources: ['*'],
      expires: 100,
      maxEdits: 8,
    },
  }
  const client = createSharedClient({
    transport: {
      async send(request) {
        return authority.handle(actor, request)
      },
    },
  })
  try {
    await client.join()
    const bridge = editBridgeRegistry(client)
    const context = {requestId: 'id', signal: new AbortController().signal}
    await expect(
      bridge.execute(
        'assets.saveModel',
        {
          name: 'Triangle',
          meshes: [
            {positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2]},
          ],
          expectedRevision: 0,
        },
        context,
      ),
    ).resolves.toMatchObject({revision: 1, entry: {kind: 'model'}})
    const file = new File(
      [new Uint8Array(triangle().upload!)],
      'Triangle.glb',
      {type: 'model/gltf-binary'},
    )
    await expect(
      bridge.execute(
        'assets.importModel',
        {file, expectedRevision: 1},
        context,
      ),
    ).resolves.toMatchObject({revision: 2, entry: {kind: 'model'}})
    const bundle = [
      new File(
        [
          JSON.stringify({
            rig: 'human',
            bones: {Head: {rotation: [0, 0, 0, 1]}},
          }),
        ],
        'wave.pose.json',
      ),
    ]
    await expect(
      bridge.execute(
        'assets.importModels',
        {files: bundle, expectedRevision: 2},
        context,
      ),
    ).resolves.toMatchObject({revision: 3, entries: [{kind: 'pose'}]})
  } finally {
    await client.close()
    if (!original) Reflect.deleteProperty(globalThis, 'ProgressEvent')
  }
}, 30000)

test('placed and replaced library models expose only their trusted renderer slots', async () => {
  const {createGLTFLoader} = await import('../assetLibrary/gltfLoader')
  const {collectMaterialSlots} = await import('../materials/modelMaterials')
  const edit = triangle()
  const gltf = await createGLTFLoader().parseAsync(
    new Uint8Array(edit.upload!).buffer,
    '',
  )
  const [rendered] = collectMaterialSlots(gltf.scene)
  const catalogSlot = 'Chair_1h55ysi'
  const bus = createLocalEditBus({
    ...settings,
    domainContext: {
      ...settings.domainContext,
      modelSlots: new Map([['chair', [catalogSlot]]]),
      textures: new Set(['wood']),
    },
  })
  const place = (uid: string, id: string) =>
    bindEdit(uid, {
      operation: 'place_model',
      args: [id, [0, 0, 0]],
      options: {name: uid},
    })
  expect(await bus.submit([edit], 0)).toMatchObject({ok: true})
  expect(
    await bus.submit(
      [
        place('Imported', edit.uid),
        place('Registered', 'chair'),
        place('Replacement', 'chair'),
      ],
      1,
    ),
  ).toMatchObject({ok: true})
  expect(
    await bus.submit(
      [bindEdit('Replacement', {operation: 'replace_model', args: [edit.uid]})],
      2,
    ),
  ).toMatchObject({ok: true})
  for (const [uid, slot] of [
    ['Imported', rendered.slotKey],
    ['Registered', catalogSlot],
    ['Replacement', rendered.slotKey],
  ]) {
    const item = readScene(bus.snapshot().state).items.get(uid)!
    expect(item.entry.materialSlots).toEqual([slot])
    const base = bus.snapshot().revision
    const paint = (slot: string) =>
      bindEdit(uid, {operation: 'material', args: ['#abcdef'], options: {slot}})
    const texture = bindEdit(uid, {
      operation: 'texture',
      args: ['mapBlobId', 'wood'],
      options: {slot},
    })
    expect(await bus.submit([paint('unknown')], base)).toMatchObject({
      ok: false,
    })
    expect(await bus.submit([paint(slot), texture], base)).toMatchObject({
      ok: true,
    })
    expect(
      readScene(bus.snapshot().state).items.get(uid)?.props.materialOverrides,
    ).toMatchObject({[slot]: {color: '#abcdef', mapBlobId: 'wood'}})
  }
})

test('explicit upgrades recover imported and catalog slots without changing IDs or assigned slots', async () => {
  const bus = createLocalEditBus(settings)
  const model = triangle()
  const place = (uid: string, id: string) =>
    bindEdit(uid, {
      operation: 'place_model',
      args: [id, [0, 0, 0]],
      options: {name: uid},
    })
  expect(await bus.submit([model], 0)).toMatchObject({ok: true})
  expect(
    await bus.submit(
      [
        place('Imported', model.uid),
        place('Registered', 'chair'),
        place('Existing', 'chair'),
      ],
      1,
    ),
  ).toMatchObject({ok: true})
  const state = JSON.parse(JSON.stringify(bus.snapshot().state))
  const {objects, entries, items} = readScene(state)
  const expected = items.get('Imported')!.entry.materialSlots
  delete state.libraryAssets[0].materialSlots
  delete items.get('Imported')!.entry.materialSlots
  items.get('Existing')!.entry.materialSlots = ['AlreadyAssigned']
  objects.Placements.list = JSON.stringify(entries)
  const before = JSON.stringify(state)
  const context = {
    ...settings.domainContext,
    modelSlots: new Map([
      ['chair', ['Seat']],
      ['figure', ['Unregistered']],
    ]),
  }
  const upgraded = upgradeSharedScene(state, context)
  expect(JSON.stringify(state)).toEqual(before)
  expect(projectModels(upgraded)[0].materialSlots).toEqual(expected)
  const after = readScene(upgraded)
  expect(after.items.get('Imported')?.entry.materialSlots).toEqual(expected)
  expect(after.items.get('Registered')?.entry.materialSlots).toEqual(['Seat'])
  expect(after.items.get('Existing')?.entry.materialSlots).toEqual([
    'AlreadyAssigned',
  ])
  expect(after.items.get('actor')?.entry.materialSlots).toBeUndefined()
  expect(upgradeSharedScene(upgraded, context)).toBe(upgraded)
  expect(
    readScene(upgradeSharedScene(state)).items.get('Registered')?.entry
      .materialSlots,
  ).toBeUndefined()
  state.libraryAssets[0].modelBytes += 'Ā'
  expect(() => upgradeSharedScene(state, context)).toThrow(
    'Invalid model digest',
  )
})

function repair(
  id: string,
  action: string,
  options: Record<string, unknown> = {},
) {
  return bindEdit('asset:' + id, {
    operation: 'repair_asset',
    args: [JSON.stringify({action, ...options})],
  })
}

async function damagedProject() {
  const bus = createLocalEditBus(settings)
  const edit = triangle()
  const place = bindEdit('prop', {
    operation: 'place_model',
    args: [edit.uid, [1, 2, 3]],
    options: {name: 'Prop'},
  })
  expect(await bus.submit([edit], 0)).toMatchObject({ok: true})
  expect(await bus.submit([place], 1)).toMatchObject({ok: true})
  const state = bus.snapshot().state as ReturnType<typeof domainFixture>
  const current = projectModels(state)[0]
  const backup = structuredClone(current)
  current.modelBytes += 'Ā'
  return {state, backup, current, id: edit.uid}
}

test('a changed payload invalidates cached URLs and cannot mask a missing, malformed or duplicate record', async () => {
  const {state, backup, current, id} = await damagedProject()
  const library = new Library({sources: []})
  const source = attachProjectAssets(library)
  source.sync({libraryAssets: [backup]})
  const url = await library.getBlobUrl(backup.entry.blobId)
  expect(scanAssetHealth(state)).toMatchObject([
    {id, code: 'DIGEST_MISMATCH', references: ['prop']},
  ])
  source.sync(state)
  await expect(fetch(url)).rejects.toThrow('Unknown URL')
  await expect(library.getBlobUrl(backup.entry.blobId)).rejects.toMatchObject({
    code: 'corrupt',
  })
  source.sync({libraryAssets: [backup]})
  expect(await library.getBlobUrl(backup.entry.blobId)).not.toBe(url)
  source.close()
  current.modelBytes = 'raw:invalid'
  expect(scanAssetHealth(state)[0].code).toBe('INVALID_BYTES')
  expect(scanAssetHealth({...state, libraryAssets: []})).toMatchObject([
    {code: 'MISSING', id},
  ])
  expect(
    scanAssetHealth({...state, libraryAssets: [null, backup, backup]}),
  ).toMatchObject([{code: 'INVALID_METADATA'}, {code: 'DUPLICATE'}])
})

test('retry verifies each source, refuses untrusted bytes and does not roll back unrelated state', async () => {
  const {state, current, backup, id} = await damagedProject()
  const recover = jest.fn((_id: string, source: string) =>
    source === 'backup' ? backup : current,
  )
  const bus = createLocalEditBus({
    ...settings,
    state,
    domainContext: {...settings.domainContext, assetRecovery: recover},
  })
  expect(await bus.submit([repair(id, 'cache')], 0)).toMatchObject({ok: false})
  expect(
    await bus.submit([repair(id, 'retry', {modelBytes: 'x'})], 0),
  ).toMatchObject({ok: false})
  expect(
    await bus.submit(
      [bindEdit('prop', {operation: 'position', args: [5, 6, 7]})],
      0,
    ),
  ).toMatchObject({ok: true})
  recover.mockClear()
  expect(await bus.submit([repair(id, 'retry')], 1)).toMatchObject({ok: true})
  expect(recover.mock.calls.slice(0, 3).map((row) => row[1])).toEqual([
    'retry',
    'cache',
    'backup',
  ])
  const next = bus.snapshot().state
  expect(scanAssetHealth(next)).toEqual([])
  expect(readScene(next).items.get('prop')).toMatchObject({
    position: [5, 6, 7],
    entry: {loadAttempt: 1},
  })
  expect(projectModels(next)[0]).toEqual(backup)
  expect(scanAssetHealth(state)).toHaveLength(1)
})

test('replacement preserves material and animation bindings only with compatible slots and rigs', async () => {
  const {state, backup, id} = await damagedProject()
  const slot = backup.materialSlots[0]
  const props = state.sheetsById.Scene.staticOverrides.byObject
  props.Prop.materialOverrides = {[slot]: {color: '#cc0000'}}
  props.Prop.animationTracks = props.Film.animationTracks
  const domainContext = {
    models: new Set(['chair', 'bad', 'figure', 'actor2']),
    modelSlots: new Map([
      ['chair', [slot]],
      ['bad', ['Seat']],
    ]),
    animationCatalog: {
      modelRigs: new Map([
        ['figure', 'human'],
        ['actor2', 'human'],
        ['bad', 'static'],
      ]),
      clips: new Map(),
      rigBones: new Map([['human', new Set(['Head'])]]),
    },
  }
  const bus = createLocalEditBus({...settings, state, domainContext})
  expect(
    await bus.submit([repair(id, 'replace', {replacementId: 'bad'})], 0),
  ).toMatchObject({ok: false})
  expect(
    await bus.submit([repair(id, 'replace', {replacementId: 'chair'})], 0),
  ).toMatchObject({ok: true})
  const change = (id: string) =>
    bindEdit('actor', {operation: 'replace_model', args: [id]})
  expect(await bus.submit([change('bad')], 1)).toMatchObject({ok: false})
  expect(await bus.submit([change('actor2')], 1)).toMatchObject({ok: true})
  const snapshot = bus.snapshot().state
  const index = readScene(snapshot)
  expect(index.items.get('prop')).toMatchObject({
    entry: {libraryEntryId: 'chair', loadAttempt: 1},
    props: props.Prop,
  })
  expect(index.items.get('actor')).toMatchObject({
    entry: {libraryEntryId: 'actor2'},
    props: props.Actor,
  })
  expect(scanAssetHealth(snapshot)).toEqual([])
})

test('geometry recovery pins both owners until a verified historical version is selected', async () => {
  const state = {
    ...domainFixture(),
    assetFailures: {
      'geometry-panel': 'MISSING',
      'geometry-panelcopy': 'MISSING',
    },
  }
  const objects = state.sheetsById.Scene.staticOverrides.byObject
  const original = objects.Panel.modelingDocument
  objects.Panel.modelingDocument = objects.PanelCopy.modelingDocument =
    boxDocument
  const bus = createLocalEditBus({
    ...settings,
    state,
    domainContext: {
      ...settings.domainContext,
      assetRecovery: (_id, action, revision) =>
        action === 'history' && revision === 3 ? original : undefined,
    },
  })
  expect(
    await bus.submit([bindEdit('panel', {operation: 'delete', args: []})], 0),
  ).toMatchObject({ok: false})
  expect(
    await bus.submit([repair('geometry-panel', 'history', {revision: 4})], 0),
  ).toMatchObject({ok: false})
  expect(
    await bus.submit([repair('geometry-panel', 'history', {revision: 3})], 0),
  ).toMatchObject({ok: true})
  const next = bus.snapshot().state
  expect(scanAssetHealth(next)).toEqual([])
  for (const owner of ['Panel', 'PanelCopy'])
    expect(readScene(next).objects[owner].modelingDocument).toBe(original)
})

test('runtime retries transient loads and stops immediately on corrupt project data', async () => {
  const read = jest
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue('ready')
  await expect(retryAssetRead(read)).resolves.toBe('ready')
  expect(read).toHaveBeenCalledTimes(2)
  const bad = jest.fn().mockRejectedValue(new LibraryError('corrupt', 'bad'))
  await expect(retryAssetRead(bad)).rejects.toMatchObject({code: 'corrupt'})
  expect(bad).toHaveBeenCalledTimes(1)
})

test('rejects nonfinite mesh data even when the uploaded digest matches', async () => {
  const upload = triangle().upload!
  new DataView(upload.buffer, upload.byteOffset).setFloat32(
    upload.byteLength - 36,
    NaN,
    true,
  )
  const command = bindEdit('model-' + geometryId(upload), {
    operation: 'import_asset',
    args: ['Bad model', 'static', 0, 3, 0],
    upload,
  })
  expect(await createLocalEditBus(settings).submit([command], 0)).toMatchObject(
    {ok: false},
  )
})

test('pose content tampering and wrong-kind placement references are distinguished', async () => {
  const p = poseCommand('Wave', {
    rig: 'human',
    bones: {Head: {rotation: [0, 0, 0, 1]}},
  })
  const bus = createLocalEditBus(settings)
  expect(await bus.submit([bindEdit(p.uid, p)], 0)).toMatchObject({ok: true})
  const state = bus.snapshot().state as ReturnType<typeof domainFixture>
  const pose = projectAssets(state)[0].entry
  if (pose.kind !== 'pose') throw new Error('Expected a pose')
  const {Placements} = state.sheetsById.Scene.staticOverrides.byObject
  Placements.list = String(Placements.list).replace('figure', p.uid)
  expect(scanAssetHealth(state)).toMatchObject([
    {code: 'INVALID_REFERENCE', references: ['actor']},
  ])
  pose.bones.Head.rotation = [0, 1, 0, 0]
  expect(scanAssetHealth(state)).toMatchObject([{code: 'DIGEST_MISMATCH'}])
})
