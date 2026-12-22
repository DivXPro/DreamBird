import {bindEdit} from '../agent/editCommands'
import {domainFixture} from './domainFixture'
import {createLocalEditBus} from './editBus'
import {readScene, upgradeSharedScene} from './domainScene'
import {acceptsSharedOperation} from './sharedUiAccess'
import {createLocalEditClient} from './localEditClient'

const settings = {scene: 'models', actorId: 'alice', state: domainFixture()}
const domainContext = {models: new Set(['chair'])}
const edit = (model = 'chair', name = 'Chair') =>
  bindEdit('fresh', {
    operation: 'place_model',
    args: [model, [1, 0, -2]],
    options: {name},
  })

test('placement requires a trusted host entry even when a matching model already exists', async () => {
  for (const options of [
    settings,
    {...settings, domainContext: {models: new Set<string>()}},
  ]) {
    const bus = createLocalEditBus(options)
    expect(bus.describeEdits().some((c) => c.operation === 'place_model')).toBe(
      false,
    )
    expect(await bus.submit([edit('figure')], 0)).toMatchObject({
      ok: false,
      code: 'INVALID',
    })
    expect(bus.snapshot().revision).toBe(0)
  }
  const bus = createLocalEditBus({...settings, domainContext})
  expect(
    bus.describeEdits().find((c) => c.operation === 'place_model'),
  ).toMatchObject({target: 'newUid', permission: 'scene'})
  for (const [command, reason] of [
    [edit('seed-model-a61fa9b1cc08f6d6', 'Female'), 'modelUnavailable'],
    [edit('chair', 'Box'), 'objectNameConflict'],
    [{...edit(), uid: 'box'}, 'resourceConflict'],
  ] as const) {
    expect(await bus.submit([command], 0)).toMatchObject({
      ok: false,
      code: 'INVALID',
      details: {reason},
    })
  }
  for (const invalid of [
    edit('https://example.org/file.glb'),
    edit('chair', 'Box'),
    edit('chair', 'Key Light'),
    {...edit(), uid: 'box'},
  ]) {
    expect(await bus.submit([invalid], 0)).toMatchObject({
      ok: false,
      code: 'INVALID',
    })
  }
  expect(() =>
    bindEdit('fresh', {
      operation: 'place_model',
      args: ['chair', [1, 2]],
      options: {name: 'Chair'},
    }),
  ).toThrow()
  expect(() =>
    bindEdit('fresh', {
      operation: 'place_model',
      args: ['chair', [1, 2, 3]],
      options: {name: 'Chair', url: 'x'},
    }),
  ).toThrow()
  expect(await bus.preflight([edit()], 0)).toMatchObject({
    ok: true,
    scope: {exclusive: true, reads: ['asset:chair']},
  })
  expect(bus.snapshot().revision).toBe(0)
  expect(await bus.submit([edit()], 0)).toMatchObject({ok: true})
  const reopened = createLocalEditBus({
    scene: settings.scene,
    actorId: settings.actorId,
    state: undefined,
    restore: bus.record(),
    domainContext,
  })
  expect(
    readScene(reopened.snapshot().state).items.get('fresh')?.entry,
  ).toEqual({
    key: 'Chair',
    uid: 'fresh',
    libraryEntryId: 'chair',
    position: {x: 1, y: 0, z: -2},
  })
})

test('placement UI requires both runtime support and scene permissions', async () => {
  const client = createLocalEditClient({...settings, domainContext})
  try {
    const status = client.view().status!
    const allows = (access: typeof status.access) =>
      acceptsSharedOperation(
        {...status, access},
        'fresh',
        'place_model',
        settings.state,
      )
    expect(allows(status.access)).toBe(true)
    expect(allows({...status.access, models: false})).toBe(false)
    expect(
      allows({
        ...status.access,
        grant: {
          expires: 100,
          resources: ['object:fresh'],
          operations: ['place_model'],
          maxEdits: 1,
        },
      }),
    ).toBe(false)
  } finally {
    await client.close()
  }
})

test('placed library models support reversible static transforms and structural removal', async () => {
  const bus = createLocalEditBus({...settings, domainContext})
  expect(await bus.submit([edit()], 0)).toMatchObject({ok: true})
  const placed = bus.snapshot().state
  const operations = readScene(placed).items.get('fresh')!.operations
  expect(operations).toEqual(
    expect.arrayContaining(['position', 'rotate', 'scale', 'delete']),
  )
  for (const op of ['modeling', 'boolean', 'meshEdit', 'joinMeshes'])
    expect(operations).not.toContain(op)
  const changes = [
    bindEdit('fresh', {operation: 'position', args: [3, 4, 5]}),
    bindEdit('fresh', {operation: 'rotate', args: [0, 90, 0]}),
    bindEdit('fresh', {operation: 'scale', args: [1, 2, 3]}),
  ]
  expect(await bus.submit(changes, 1)).toMatchObject({ok: true})
  expect(readScene(bus.snapshot().state).objects.Chair).toEqual({
    position: {x: 3, y: 4, z: 5},
    rotation: {x: 0, y: Math.PI / 2, z: 0},
    scale: {x: 1, y: 2, z: 3},
  })
  expect(await bus.undo()).toMatchObject({ok: true})
  expect(bus.snapshot().state).toEqual(placed)
  expect(await bus.redo()).toMatchObject({ok: true})
  const drop = bindEdit('fresh', {operation: 'delete', args: []})
  const base = bus.snapshot().revision
  expect(await bus.preflight([drop], base)).toMatchObject({
    ok: true,
    scope: {exclusive: true, reads: expect.arrayContaining(['asset:chair'])},
  })
  expect(await bus.submit([drop], base)).toMatchObject({ok: true})
  const after = readScene(bus.snapshot().state)
  expect(after.items.has('fresh')).toBe(false)
  expect(after.objects.Chair).toBeUndefined()
  expect(after.items.get('actor')?.entry.libraryEntryId).toBe('figure')
})

test('library placement respects locks, native animation, driver references and collections', async () => {
  const bus = createLocalEditBus({...settings, domainContext})
  expect(await bus.submit([edit()], 0)).toMatchObject({ok: true})
  const state = bus.snapshot().state
  const drop = bindEdit('fresh', {operation: 'delete', args: []})
  const move = bindEdit('fresh', {operation: 'position', args: [4, 3, 2]})
  for (const kind of ['locked', 'tracked', 'aim', 'collection']) {
    const copy = structuredClone(state)
    const {objects, tracks} = readScene(copy)
    if (kind === 'locked') objects.Chair.locked = true
    if (kind === 'tracked')
      tracks.Chair = {trackData: {}, trackIdByPropPath: {}}
    if (kind === 'aim') {
      objects.Cameras = {list: JSON.stringify([{cameraKey: 'Shot'}])}
      objects.Shot = {aimTarget: 'model:Chair'}
    }
    if (kind === 'collection')
      objects['Workbench / Outline'] = {
        data: JSON.stringify({
          names: {},
          collections: [{id: 'set', name: 'Set', members: ['Chair']}],
        }),
      }
    const client = createLocalEditBus({...settings, state: copy, domainContext})
    expect(await client.preflight([drop], 0)).toMatchObject({ok: false})
    expect(await client.preflight([move], 0)).toMatchObject({
      ok: kind === 'collection',
    })
  }
})

test('upgrading legacy placements preserves scene aliases, local sources and inline actions', async () => {
  const state = domainFixture()
  const {entries, objects} = readScene(state)
  for (const entry of entries) if (!entry.procedural) delete entry.uid
  const source = {type: 'file', id: 'old-fbx'}
  entries.push({key: 'Local', assetId: source.id, position: {x: 0, y: 0, z: 0}})
  objects.Local = {source}
  objects.Placements.list = JSON.stringify(entries)
  const before = JSON.stringify(state)
  const upgraded = upgradeSharedScene(state)
  const index = readScene(upgraded)
  const film = index.drivers.models.get('Film')!
  expect(film.uid).toMatch(/^[0-9a-f-]{36}$/)
  expect(film.entry.materialSlots).toHaveLength(1)
  expect(film.props.animationTracks).toBe(objects.Film.animationTracks)
  expect(index.drivers.models.get('Actor')?.entry.libraryEntryId).toBe('figure')
  expect(index.drivers.models.get('Box')?.uid).toBe('box')
  expect(upgradeSharedScene(upgraded)).toBe(upgraded)
  expect(JSON.stringify(state)).toBe(before)
  const local = index.drivers.models.get('Local')!
  const bus = createLocalEditBus({...settings, state: upgraded})
  const move = bindEdit(local.uid, {operation: 'position', args: [1, 2, 3]})
  expect(await bus.submit([move], 0)).toMatchObject({ok: true})
  const restored = createLocalEditBus({...settings, restore: bus.record()})
  const reopened = readScene(restored.snapshot().state)
  expect(reopened.drivers.models.get('Local')?.uid).toBe(local.uid)
  expect(reopened.objects.Local.source).toEqual(source)
  const drop = bindEdit(local.uid, {operation: 'delete', args: []})
  expect(await restored.preflight([drop], 1)).toMatchObject({
    ok: true,
    scope: {reads: expect.arrayContaining(['asset:old-fbx'])},
  })
  expect(await restored.submit([drop], 1)).toMatchObject({ok: true})
})
