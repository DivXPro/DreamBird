import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {encode} from '../modeling/document'
import {bindEdit} from '../agent/editCommands'
import {applySharedEdits, configureSharedModeling} from './domain'
import {domainFixture} from './domainFixture'
import {readScene} from './domainScene'
import {createLocalEditBus} from './editBus'

configureSharedModeling(
  new WebAssembly.Instance(
    new WebAssembly.Module(
      readFileSync(join(__dirname, '../modeling/kernel.wasm')),
    ),
  ),
)
const duplicate = (uid: string) =>
  bindEdit(uid, {operation: 'duplicate', args: ['new', 'New']})
const paste = (source: string, target: string) =>
  bindEdit(target, {operation: 'paste_snapshot', args: [source, 2, 3]})
const key = (uid: string, seconds: number, value: number) =>
  bindEdit(uid, {
    operation: 'transform_key',
    args: ['add_key', 'position.x', 'time' + seconds, seconds, value],
  })
const domainContext = {models: new Set(['figure'])}

test('rigged duplication validates the model catalog and creates separate native tracks, including through the local command bus', async () => {
  const state = domainFixture()
  expect(() => applySharedEdits(state, [duplicate('actor')])).toThrow()
  const bus = createLocalEditBus({
    scene: 'copy',
    actorId: 'alice',
    state,
    domainContext,
  })
  expect(
    await bus.submit([key('actor', 2, 4), duplicate('actor')], 0),
  ).toMatchObject({ok: true})
  const first = readScene(bus.snapshot().state)
  expect(first.objects.New).toEqual(first.objects.Actor)
  expect(first.tracks.New).toEqual(first.tracks.Actor)
  expect(first.items.get('new')?.entry.libraryEntryId).toBe('figure')
  expect(
    await bus.submit([key('new', 4, 9), paste('actor', 'new')], 1),
  ).toMatchObject({ok: true})
  const copied = readScene(bus.snapshot().state)
  expect(copied.tracks.Actor).toEqual(first.tracks.Actor)
  expect(copied.tracks.New).toMatchObject({
    trackData: {
      'curve-position.x': {
        keyframes: {
          byId: {'paste-3': {position: 3, value: 4}, time4: {value: 9}},
        },
      },
    },
  })
})

test('paste samples source at copy time and retains the target key and handles on overwrite', () => {
  const state = domainFixture()
  const init = applySharedEdits(state, [
    key('box', 1, 1),
    key('box', 3, 5),
    key('lamp', 3, 0),
  ])
  const result = applySharedEdits(init.state, [paste('box', 'lamp')])
  expect(result.reads).toContain('sequence:Box')
  expect(result.writes).toContain('sequence:Lamp')
  const frames = (s: unknown) => readScene(s).tracks.Lamp
  expect(frames(init.state)).toMatchObject({
    trackData: {'curve-position.x': {keyframes: {byId: {time3: {value: 0}}}}},
  })
  expect(frames(result.state)).toMatchObject({
    trackData: {
      'curve-position.x': {
        keyframes: {
          byId: {
            time3: {value: 3, handles: [0.5, 0.5, 0.5, 0.5]},
          },
        },
      },
    },
  })
})

test('copies action references with new owner-scoped resources and protects linked siblings', () => {
  const state = domainFixture()
  const {objects} = readScene(state)
  objects.Box.animationTracks = objects.Film.animationTracks
  const result = applySharedEdits(state, [
    paste('box', 'lamp'),
    duplicate('lamp'),
  ])
  expect(result.created).toEqual(
    expect.arrayContaining(['track:["lamp","main"]', 'clip:["new","slide"]']),
  )
  expect(result.reads).toContain('action:travel')
  expect(readScene(result.state).objects.New.animationTracks).toBe(
    objects.Box.animationTracks,
  )
  const copied = applySharedEdits(state, [paste('panel', 'lamp')])
  expect(copied.reads).toContain('mesh:panels')
  expect(readScene(copied.state).objects.Lamp.modelingDocument).toBe(
    objects.Panel.modelingDocument,
  )
  expect(() => applySharedEdits(state, [paste('box', 'panel')])).toThrow()
  expect(() => applySharedEdits(state, [paste('actor', 'box')])).toThrow()
  objects.Box.locked = true
  expect(() => applySharedEdits(state, [paste('box', 'lamp')])).toThrow()
})

test('custom pose curves use the Studio bone interpolator at the copied time', () => {
  const poseKey = (at: number) =>
    bindEdit('actor', {
      operation: 'pose_key',
      args: [
        'add_key',
        'pose',
        'key' + at,
        at,
        JSON.stringify({kind: 'custom', bones: {Head: {position: [at, 0, 0]}}}),
      ],
    })
  const result = applySharedEdits(
    domainFixture(),
    [poseKey(1), poseKey(3), duplicate('actor'), paste('actor', 'new')],
    domainContext,
  )
  const data = readScene(result.state).tracks.New as {
    trackData: Record<
      string,
      {keyframes: {byId: Record<string, {value: string}>}}
    >
  }
  expect(
    JSON.parse(data.trackData['curve-pose'].keyframes.byId.key3.value).bones
      .Head.position[0],
  ).toBeCloseTo(2)
})

test('duplicating a skeletal clip rechecks its rig and claims all referenced assets', () => {
  const context = {
    ...domainContext,
    animationCatalog: {
      modelRigs: new Map([['figure', 'human']]),
      clips: new Map([['walk', {rig: 'human', durationMs: 1000}]]),
    },
  }
  const result = applySharedEdits(
    domainFixture(),
    [
      bindEdit('actor', {operation: 'add_bone_track', args: ['legs']}),
      bindEdit('actor', {
        operation: 'insert_strip',
        args: ['legs', 'step', 'walk', 0, 800, 1],
      }),
    ],
    context,
  )
  expect(() =>
    applySharedEdits(result.state, [duplicate('actor')], domainContext),
  ).toThrow()
  const copy = applySharedEdits(result.state, [duplicate('actor')], context)
  expect(copy.reads).toEqual(
    expect.arrayContaining([
      'asset:walk',
      'asset:figure',
      'skeleton:embedded:actor',
    ]),
  )
  expect(copy.created).toEqual(
    expect.arrayContaining(['skeleton:embedded:new', 'clip:["new","step"]']),
  )
})

test('paste keeps local transforms under the destination parent and evaluates linked operands before commit', () => {
  const state = domainFixture()
  const initial = applySharedEdits(state, [
    bindEdit('lamp', {operation: 'position', args: [0.35, 0.2, 0.1]}),
    bindEdit('box', {
      operation: 'boolean',
      args: ['lamp', 'difference'],
      options: {linked: true},
    }),
  ])
  expect(() =>
    applySharedEdits(initial.state, [paste('box', 'lamp')]),
  ).toThrow()
  const linked = applySharedEdits(initial.state, [paste('box', 'wall')])
  const loaded = readScene(linked.state)
  expect(loaded.sources.get(loaded.items.get('wall')!)?.[0].uid).toBe('lamp')
  expect(linked.reads).toContain('mesh:embedded:lamp')
  const child = applySharedEdits(state, [
    bindEdit('lamp', {operation: 'parent', args: ['wall']}),
    paste('box', 'lamp'),
    duplicate('lamp'),
  ])
  const result = readScene(child.state)
  expect(result.items.get('lamp')?.entry.parentUid).toBe('wall')
  expect(result.items.get('new')?.entry.parentUid).toBe('wall')
  expect(result.items.get('lamp')?.position).toEqual([0, 0, 0])
})

test('live duplicate keeps linked inputs and gets an independent output mesh', async () => {
  const initial = applySharedEdits(domainFixture(), [
    bindEdit('lamp', {operation: 'position', args: [0.35, 0.2, 0.1]}),
    bindEdit('box', {
      operation: 'boolean',
      args: ['lamp', 'difference'],
      options: {linked: true},
    }),
  ])
  const copied = applySharedEdits(initial.state, [duplicate('box')])
  const next = readScene(copied.state)
  const copy = next.items.get('new')!
  expect(copy.mesh).toBe('embedded:new')
  expect(next.sources.get(copy)).toEqual([next.items.get('lamp')])
  expect(copied.reads).toEqual(
    expect.arrayContaining([
      'object:lamp',
      'mesh:embedded:lamp',
      'modifiers:embedded:lamp',
      'transform:lamp',
      'binding:lamp',
    ]),
  )
  expect(copied.created).toEqual(
    expect.arrayContaining(['mesh:embedded:new', 'modifiers:embedded:new']),
  )
  const moved = applySharedEdits(copied.state, [
    bindEdit('lamp', {operation: 'position', args: [0.4, 0.3, 0.2]}),
  ])
  expect(moved.writes).toEqual(
    expect.arrayContaining(['mesh:embedded:box', 'mesh:embedded:new']),
  )
  const bus = createLocalEditBus({
    scene: 'linked',
    actorId: 'alice',
    state: initial.state,
  })
  expect(await bus.submit([duplicate('box')], 0)).toMatchObject({
    ok: true,
    receipt: {reads: expect.arrayContaining(['mesh:embedded:lamp'])},
  })
  expect(readScene(bus.snapshot().state).objects.New).toEqual(next.objects.New)
  const malformed = structuredClone(initial.state)
  const bad = readScene(malformed)
  bad.objects.Placements.list = JSON.stringify(
    bad.entries.filter((entry) => entry.key !== 'Lamp'),
  )
  expect(() => applySharedEdits(malformed, [duplicate('box')])).toThrow()
  const locked = readScene(initial.state)
  locked.objects.Lamp.locked = true
  expect(() => applySharedEdits(initial.state, [duplicate('box')])).toThrow()
  expect(locked.objects.New).toBeUndefined()
})

test('duplicate validates nested constraint references and reads every input', () => {
  const state = domainFixture()
  const {objects} = readScene(state)
  const link = (key: string, uid: string) =>
    encode({
      kind: 'box',
      effects: [
        {
          kind: 'constraint',
          id: 'op1',
          enabled: true,
          axis: 'X',
          mode: 'above',
          gap: 0,
          bounds: [0, 0, 0, 2, 2, 2],
          source: JSON.stringify([key, uid]),
        },
      ],
    })
  objects.Box.modelingDocument = link('Lamp', 'lamp')
  objects.Lamp.modelingDocument = link('Wall', 'wall')
  const copied = applySharedEdits(state, [duplicate('box')])
  expect(copied.reads).toEqual(
    expect.arrayContaining([
      'mesh:embedded:lamp',
      'mesh:embedded:wall',
      'modifiers:embedded:wall',
      'transform:wall',
      'binding:wall',
    ]),
  )
  expect(copied.created).toContain('binding:new')
  expect(readScene(copied.state).objects.New.modelingDocument).toBe(
    objects.Box.modelingDocument,
  )
  objects.Wall.locked = true
  expect(readScene(state).items.get('box')?.operations).not.toContain(
    'duplicate',
  )
  expect(() => applySharedEdits(state, [duplicate('box')])).toThrow()
  delete objects.Wall.locked
  objects.Lamp.modelingDocument = link('Panel', 'wall')
  expect(() => applySharedEdits(state, [duplicate('box')])).toThrow()
  objects.Lamp.modelingDocument = link('Box', 'box')
  expect(() => applySharedEdits(state, [duplicate('box')])).toThrow()
  expect(objects.New).toBeUndefined()
})
