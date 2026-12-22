import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {getProject, types} from '@dreamerbird/core'
import {Euler, Group, PerspectiveCamera, Quaternion, Vector3} from 'three'
import {sampleActionEditorChannels} from '../actionEditor/keys'
import {bakedPosePrefix, inlineObjectActionId} from '../animationStrips/model'
import {seedAssetsManifest} from '../assetLibrary/seedAssetsManifest'
import {lensFieldOfView, type CameraLens} from '../cameraLens'
import {
  characterPathClipProgress,
  parseCharacterPathTimeline,
} from '../characterPaths/timeline'
import {sampleShotCameraPath} from '../followPath'
import {collectMaterialSlots} from '../materials/modelMaterials'
import {createSolidGroup} from '../modeling/mesh'
import {createSharedAuthority} from './authority'
import {createLocalEditBus} from './editBus'
import {
  applySharedEdits,
  configureSharedTextures,
  sharedTargets,
  upgradeSharedScene,
} from './domain'
import {animation} from './domainAnimation'
import {domainFixture} from './domainFixture'
import {placementWorld} from './domainParent'
import {pathSample} from './domainPath'
import {readScene} from './domainScene'
import {createHeadlessSession} from './headless'
import type {SharedActor, SharedEdit} from './shared'

const edit = (uid: string, command: string): SharedEdit => ({
  uid,
  source: 'target | ' + command,
})
const apply = (state: unknown, ...edits: SharedEdit[]) =>
  applySharedEdits(state, edits)
const path = 'path:Rail'
const camera = 'camera:Shot'
const scene = 'P5'
const alice: SharedActor = {type: 'human', scene, id: 'alice', session: 'a'}
const bob: SharedActor = {type: 'human', scene, id: 'bob', session: 'b'}

function stage() {
  const state = domainFixture()
  const index = readScene(state)
  index.objects.Paths = {
    list: JSON.stringify([{pathKey: 'Rail', characterPathId: 'rail'}]),
  }
  index.objects.Cameras = {list: JSON.stringify([{cameraKey: 'Shot'}])}
  index.objects.Anchors = {list: JSON.stringify(['Aim'])}
  index.objects.Rail = {
    points: JSON.stringify([
      {key: 'P1', position: {x: 0, y: 0, z: 0}},
      {key: 'P2', position: {x: 2, y: 0, z: 0}},
      {key: 'P3', position: {x: 4, y: 0, z: 0}},
    ]),
    progress: 0.5,
  }
  index.objects.Shot = {pathKey: 'Rail'}
  index.objects.Aim = {position: {x: 3, y: 2, z: 4}}
  return state
}

function texturedStage() {
  const state = stage()
  const index = readScene(state)
  index.objects.Placements.list = JSON.stringify(
    index.entries.map((entry) =>
      ['Box', 'Lamp'].includes(entry.key)
        ? {...entry, materialId: 'paint'}
        : entry,
    ),
  )
  const slot = collectMaterialSlots(createSolidGroup())[0]!.slotKey
  index.objects.Box.materialOverrides = {[slot]: {normalMapBlobId: 'blob-two'}}
  index.objects.Lamp.materialOverrides = index.objects.Box.materialOverrides
  return {state, slot}
}

function reserve(
  host: ReturnType<typeof createSharedAuthority>,
  actor: SharedActor,
  base: number,
  ...edits: SharedEdit[]
) {
  return host.handle(actor, {
    kind: 'acquire',
    incarnation: host.record().incarnation,
    base,
    intent: {kind: 'edit', edits},
  })
}

function commit(
  host: ReturnType<typeof createSharedAuthority>,
  lease: {id: string; fence: number},
  requestId: string,
) {
  return host.handle(alice, {kind: 'commit', ...lease, requestId})
}

test('static primitives preserve world transforms across mixed hierarchy edits', () => {
  const created = apply(
    stage(),
    edit('cube', 'place_primitive("box", [3,0,0], name="Cube")'),
  )
  const attached = apply(created.state, edit('cube', 'parent("lamp")'))
  const index = readScene(attached.state)
  const cube = index.items.get('cube')!
  expect(cube.position).toEqual([1, 0, 0])
  expect(placementWorld(index, cube).world.elements[12]).toBe(3)
  expect(cube.operations).not.toContain('joinMeshes')
  expect(() => apply(attached.state, edit('lamp', 'parent("cube")'))).toThrow()
  const nested = apply(attached.state, edit('box', 'parent("cube")'))
  expect(readScene(nested.state).items.get('cube')!.operations).not.toContain(
    'delete',
  )
  const detached = apply(nested.state, edit('cube', 'parent("")'))
  expect(readScene(detached.state).items.get('cube')!.position).toEqual([
    3, 0, 0,
  ])
})

test('static hierarchy restores the native group world transform, propagates parent motion and rejects cycles', () => {
  const state = stage()
  const parented = apply(state, edit('lamp', 'parent("box")'))
  expect(parented).toMatchObject({exclusive: false, reversibleObjects: true})
  expect(parented.writes).toContain('binding:lamp')
  const index = readScene(JSON.parse(JSON.stringify(parented.state)))
  const lamp = index.items.get('lamp')!
  const box = index.items.get('box')!
  expect(lamp.entry.parentUid).toBe('box')
  const parent = new Group()
  const child = new Group()
  parent.position.set(...box.position)
  child.position.set(...lamp.position)
  parent.add(child)
  parent.updateMatrixWorld(true)
  expect(placementWorld(index, lamp).world.toArray()).toEqual(
    child.matrixWorld.toArray(),
  )
  expect(child.matrixWorld.elements[12]).toBe(2)
  const moved = apply(parented.state, edit('box', 'position(4,0,0)'))
  expect(moved.writes).toContain('transform:lamp')
  const next = readScene(moved.state)
  expect(placementWorld(next, next.items.get('lamp')!).world.elements[12]).toBe(
    6,
  )
  expect(() => apply(parented.state, edit('box', 'parent("lamp")'))).toThrow(
    '循环',
  )
  expect(() => apply(parented.state, edit('box', 'delete()'))).toThrow()
  const removed = apply(
    moved.state,
    edit('lamp', 'parent("")'),
    edit('box', 'delete()'),
  )
  expect(readScene(removed.state).items.get('lamp')?.position).toEqual([
    6, 0, 0,
  ])
  expect(() => apply(state, edit('lamp', 'parent("missing")'))).toThrow(
    '不存在',
  )
  expect(() =>
    apply(
      state,
      edit('box', 'scale(0.000001,0.000001,0.000001)'),
      edit('lamp', 'parent("box")'),
    ),
  ).toThrow('不可逆')
  expect(() =>
    apply(
      state,
      edit('box', 'scale(2,1,1)'),
      edit('lamp', 'rotate(0,0,45)'),
      edit('lamp', 'parent("box")'),
    ),
  ).toThrow('剪切')
})

test('parent edits are reversible through object snapshots', async () => {
  const state = stage()
  const original = JSON.parse(JSON.stringify(state))
  const bus = createLocalEditBus({
    scene: 'p41-parent',
    actorId: 'alice',
    state,
  })
  const committed = await bus.submit([edit('lamp', 'parent("box")')], 0)
  if (!committed.ok) throw new Error(JSON.stringify(committed))
  expect(committed).toMatchObject({
    ok: true,
    receipt: {reversible: true},
  })
  const parented = JSON.parse(JSON.stringify(bus.snapshot().state))
  expect(readScene(parented).items.get('lamp')?.entry.parentUid).toBe('box')
  expect(await bus.undo()).toMatchObject({ok: true})
  expect(bus.snapshot().state).toStrictEqual(original)
  expect(await bus.redo()).toMatchObject({ok: true})
  expect(bus.snapshot().state).toStrictEqual(parented)
})

test('path controls, camera lens and static bindings restore the native samplers', () => {
  const state = stage()
  expect(sharedTargets(state)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        uid: path,
        operations: ['path', 'display_name'],
      }),
      expect.objectContaining({
        uid: camera,
        operations: ['camera', 'display_name', 'camera_delete'],
      }),
    ]),
  )
  const next = apply(
    state,
    edit(path, 'path("point","P3",[8,0,0])'),
    edit(path, 'path("u","P2",0.6)'),
    edit(path, 'path("tilt","P2",0.2)'),
    edit(path, 'path("closed",true)'),
    edit(path, 'path("closed",false)'),
    edit(path, 'path("progress",1)'),
    edit(camera, 'camera("sensorFit","VERTICAL")'),
    edit(camera, 'camera("focalLength",35)'),
    edit(camera, 'camera("aimTarget","anchor:Aim")'),
  )
  expect(next.writes).toEqual(
    expect.arrayContaining(['path:Rail', 'camera:Shot', 'binding:camera:Shot']),
  )
  expect(next.reads).toContain('anchor:Aim')
  const {objects} = readScene(JSON.parse(JSON.stringify(next.state)))
  const sample = sampleShotCameraPath(pathSample(objects.Rail), 1, objects.Shot)
  expect(sample?.position.toArray()).toEqual([8, 0, 0])
  expect(
    lensFieldOfView(
      {
        ...objects.Shot,
        sensorHeight: 24,
        sensorWidth: 36,
        fov: 50,
      } as CameraLens,
      16 / 9,
    ),
  ).toBeCloseTo(37.84929)
  const manual = apply(
    next.state,
    edit(camera, 'camera("pathKey","")'),
    edit(camera, 'camera("aimTarget","")'),
  )
  expect(readScene(manual.state).objects.Shot).toMatchObject({
    pathKey: '',
    aimTarget: '',
    position: {x: 8, y: 0, z: 0},
  })
  expect(manual.inverse).toBeUndefined()
  expect(() =>
    apply(state, edit(camera, 'camera("pathKey","Other")')),
  ).toThrow()
  expect(() =>
    apply(state, edit(camera, 'camera("aimTarget","bone:Actor#Head")')),
  ).toThrow()
  expect(() => apply(state, edit(path, 'path("progress",2)'))).toThrow()
})

test('native numeric track edits preserve handles and evaluable sequence values on reload', async () => {
  const state = stage()
  const keyframes = {
    byId: {
      start: {
        id: 'start',
        position: 0,
        value: 0,
        handles: [0.5, 0.5, 0.5, 0.5],
        connectedRight: true,
        type: 'bezier',
      },
      end: {
        id: 'end',
        position: 2,
        value: 1,
        handles: [0.5, 0.5, 0.5, 0.5],
        connectedRight: false,
        type: 'hold',
      },
    },
    allIds: {start: true, end: true},
  }
  Object.assign(state.sheetsById.Scene.sequence.tracksByObject, {
    Rail: {
      trackIdByPropPath: {'["progress"]': 'rail-track'},
      trackData: {'rail-track': {type: 'BasicKeyframedTrack', keyframes}},
    },
    Shot: {
      trackIdByPropPath: {'["fov"]': 'lens-track'},
      trackData: {
        'lens-track': {
          type: 'BasicKeyframedTrack',
          keyframes: {
            ...keyframes,
            byId: {
              start: {...keyframes.byId.start, value: 50},
              end: {...keyframes.byId.end, value: 60},
            },
          },
        },
      },
    },
  })
  const next = apply(
    state,
    edit(path, 'path("move_key","progress","end",4)'),
    edit(path, 'path("key","progress","end",0.8)'),
    edit(camera, 'camera("key","fov","end",70)'),
  )
  expect(next.writes).toEqual(
    expect.arrayContaining(['sequence:Rail', 'camera:Shot']),
  )
  expect(() => apply(state, edit(path, 'path("progress",0)'))).toThrow('关键帧')
  expect(() =>
    apply(state, edit(path, 'path("move_key","progress","end",0)')),
  ).toThrow('重叠')
  const project = getProject('P5 native tracks', {
    state: JSON.parse(JSON.stringify(next.state)),
  })
  await project.ready
  const sheet = project.sheet('Scene')
  const rail = sheet.object('Rail', {progress: types.number(0)})
  const shot = sheet.object('Shot', {fov: types.number(50)})
  expect(sheet.sequence.getKeyframes(rail.props.progress)).toEqual([
    keyframes.byId.start,
    {...keyframes.byId.end, position: 4, value: 0.8},
  ])
  sheet.sequence.position = 2
  expect(rail.value.progress).toBeCloseTo(0.4)
  expect(shot.value.fov).toBe(70)
})

test('path clips use registered stable IDs and participate in path leases', () => {
  const state = stage()
  readScene(state).objects.Actor.characterPathClips = JSON.stringify({
    version: 2,
    clips: [
      {
        id: 'walk',
        pathId: 'rail',
        pathKey: 'Old Rail Name',
        startMs: 0,
        endMs: 1000,
        orient: true,
        progressCurve: [
          {time: 0, value: 0, interpolation: 'linear'},
          {time: 1, value: 100, interpolation: 'linear'},
        ],
      },
    ],
  })
  const move = edit(
    'actor',
    'path_clip("walk","{\\"startMs\\":2000,\\"endMs\\":4000}")',
  )
  const next = apply(state, move)
  const timeline = parseCharacterPathTimeline(
    String(readScene(next.state).objects.Actor.characterPathClips),
  )
  expect(timeline.kind).toBe('clips')
  if (timeline.kind !== 'clips') throw new Error('Invalid timeline')
  const clip = timeline.document.clips[0]!
  expect(clip.pathId).toBe('rail')
  expect(characterPathClipProgress(clip, 3000)).toBe(50)
  expect(next.reads).toContain('path:Rail')
  expect(next.writes).toContain('pathClip:["actor","walk"]')
  const host = createSharedAuthority({scene, state, now: () => 100, ttl: 50})
  expect(reserve(host, alice, 0, move)).toMatchObject({ok: true})
  expect(
    reserve(host, bob, 0, edit(path, 'path("progress",0.75)')),
  ).toMatchObject({code: 'LOCKED'})
})

test('registered texture IDs bind the real procedural slot and undo across shared instances', () => {
  const context = configureSharedTextures(['blob-one', 'blob-two'])
  const other = configureSharedTextures(['foreign'])
  const {state, slot} = texturedStage()
  const index = readScene(state)
  const command = edit('box', 'texture("normalMapBlobId","blob-one")')
  expect(() => applySharedEdits(state, [command])).toThrow('未登记')
  expect(() => applySharedEdits(state, [command], other)).toThrow('未登记')
  expect(() =>
    applySharedEdits(
      state,
      [edit('box', 'texture("normalMapBlobId","foreign")')],
      context,
    ),
  ).toThrow('未登记')
  const next = applySharedEdits(state, [command], context)
  expect(next.writes).toEqual(['material:paint', 'textureBinding:paint'])
  expect(next.reads).toContain('texture:blob-one')
  const restored = readScene(JSON.parse(JSON.stringify(next.state))).objects
  expect(restored.Box.materialOverrides).toEqual({
    [slot]: {normalMapBlobId: 'blob-one'},
  })
  expect(restored.Lamp.materialOverrides).toEqual(
    restored.Box.materialOverrides,
  )
  expect(() => applySharedEdits(next.state, next.inverse!, other)).toThrow(
    '未登记',
  )
  const undone = applySharedEdits(next.state, next.inverse!, context)
  expect(readScene(undone.state).objects.Box.materialOverrides).toEqual({
    [slot]: {normalMapBlobId: 'blob-two'},
  })
  index.objects.Box.materialOverrides = {[slot]: {normalMapBlobId: 'blob-one'}}
  const cleared = applySharedEdits(
    state,
    [edit('box', 'texture("normalMapBlobId","")')],
    context,
  )
  expect(cleared.inverse).toBeUndefined()
  expect(cleared.reads).toEqual(
    expect.arrayContaining(['texture:blob-one', 'texture:blob-two']),
  )
  expect(() => configureSharedTextures(['data:image/png;base64,xyz'])).toThrow()
})

test('authority and headless enforce per-instance texture contexts on commit and undo', async () => {
  const context = configureSharedTextures(['blob-one', 'blob-two'])
  const foreign = configureSharedTextures(['foreign'])
  const empty = configureSharedTextures([])
  const {state, slot} = texturedStage()
  const command = edit('box', 'texture("normalMapBlobId","blob-one")')
  const check = createSharedAuthority({
    scene,
    state,
    now: () => 100,
    ttl: 50,
    domainContext: context,
  })
  const other = createSharedAuthority({
    scene,
    state,
    now: () => 100,
    ttl: 50,
    domainContext: foreign,
  })
  expect(reserve(check, alice, 0, command)).toMatchObject({ok: true})
  expect(reserve(other, bob, 0, command)).toMatchObject({code: 'INVALID'})
  expect(
    reserve(check, bob, 0, edit('box', 'texture("normalMapBlobId","foreign")')),
  ).toMatchObject({code: 'INVALID'})

  const host = createSharedAuthority({
    scene,
    state,
    now: () => 100,
    ttl: 50,
    domainContext: context,
  })
  const missing = createSharedAuthority({scene, state, now: () => 100, ttl: 50})
  const clearingHost = createSharedAuthority({
    scene,
    state,
    now: () => 100,
    ttl: 50,
    domainContext: empty,
  })
  const transport = (actor: SharedActor, target: typeof host) => ({
    async send(request: Parameters<typeof target.handle>[1]) {
      return target.handle(actor, request)
    },
  })
  const headless = createHeadlessSession({
    transport: transport(alice, host),
    pollMs: 60000,
    domainContext: context,
  })
  const headlessNoContext = createHeadlessSession({
    transport: transport(bob, missing),
    pollMs: 60000,
  })
  const clearingHeadless = createHeadlessSession({
    transport: transport(alice, clearingHost),
    pollMs: 60000,
    domainContext: empty,
  })
  try {
    expect((await headless.join()).ok).toBe(true)
    expect((await headlessNoContext.join()).ok).toBe(true)
    expect((await clearingHeadless.join()).ok).toBe(true)
    expect(
      headless.targets().find((target) => target.uid === 'box')?.operations,
    ).toContain('texture')
    expect(
      headlessNoContext.targets().find((target) => target.uid === 'box')
        ?.operations,
    ).not.toContain('texture')
    expect(
      clearingHeadless.targets().find((target) => target.uid === 'box')
        ?.operations,
    ).toContain('texture')
    expect(() => headlessNoContext.analyze([command])).toThrow('未登记')
    expect(headless.analyze([command])).toMatchObject({
      writes: ['material:paint', 'textureBinding:paint'],
    })
    const committed = await headless.pipe({...command, base: 0})
    expect(committed).toMatchObject({
      ok: true,
      receipt: {operations: ['texture']},
    })
    expect(headless.view().snapshot?.revision).toBe(1)
    expect(
      readScene(headless.view().snapshot?.state).objects.Box.materialOverrides,
    ).toEqual({[slot]: {normalMapBlobId: 'blob-one'}})
    const undone = await headless.undo()
    expect(undone).toMatchObject({
      ok: true,
      receipt: {operations: ['undo', 'texture']},
    })
    expect(headless.view().snapshot?.revision).toBe(2)
    expect(
      readScene(headless.view().snapshot?.state).objects.Lamp.materialOverrides,
    ).toEqual({[slot]: {normalMapBlobId: 'blob-two'}})
    expect(host.record().versions['textureBinding:paint']).toMatchObject({
      revision: 2,
    })
    const cleared = await clearingHeadless.pipe({
      uid: 'box',
      source: 'target | texture("normalMapBlobId","")',
      base: 0,
    })
    expect(cleared).toMatchObject({
      ok: true,
      receipt: {operations: ['texture']},
    })
    expect(
      readScene(clearingHeadless.view().snapshot?.state).objects.Box
        .materialOverrides,
    ).toEqual({[slot]: {normalMapBlobId: ''}})
  } finally {
    await Promise.all([
      headless.close(),
      headlessNoContext.close(),
      clearingHeadless.close(),
    ])
  }
})

test('authority protects derived camera state and rolls back invalid batches', () => {
  const state = stage()
  const host = createSharedAuthority({scene, state, now: () => 100, ttl: 50})
  const command = edit(path, 'path("progress",0.75)')
  const agent: SharedActor = {
    type: 'agent',
    scene,
    id: 'delegate',
    session: 'g',
    delegation: {
      from: alice.id,
      expires: 200,
      operations: ['path'],
      resources: ['object:path:Rail', 'path:Rail'],
      maxEdits: 1,
    },
  }
  expect(reserve(host, agent, 0, command)).toMatchObject({code: 'DENIED'})
  const original = host.record()
  expect(
    reserve(
      host,
      alice,
      0,
      command,
      edit(camera, 'camera("pathKey","missing")'),
    ),
  ).toMatchObject({code: 'INVALID'})
  expect(host.record()).toEqual(original)
  const result = reserve(host, alice, 0, command)
  if (!result.ok || !result.lease) throw new Error('Missing lease')
  const {id, fence} = result.lease
  expect(reserve(host, bob, 0, edit(camera, 'camera("fov",30)'))).toMatchObject(
    {code: 'LOCKED'},
  )
  expect(commit(host, {id, fence}, 'path-change')).toMatchObject({ok: true})
  expect(reserve(host, bob, 0, edit(camera, 'camera("fov",30)'))).toMatchObject(
    {code: 'CONFLICT'},
  )
  const restore = JSON.parse(JSON.stringify(host.record()))
  const resumed = createSharedAuthority({
    scene,
    state,
    now: () => 100,
    ttl: 50,
    restore,
  })
  expect(resumed.record().revision).toBe(1)
  expect(readScene(resumed.record().state).objects.Rail.progress).toBe(0.75)
})

test('anchors, contact targets, and outline membership protect model references', () => {
  const state = stage()
  const index = readScene(state)
  index.objects.Aim.parent = 'model:Box'
  index.objects.Actor.animationContacts =
    '  ' +
    JSON.stringify([
      {
        id: 'contact',
        contactId: 'contact',
        limb: 'leftHand',
        startMs: 0,
        endMs: 500,
        point: {x: 0, y: 1, z: 0},
        weight: 1,
        fadeMs: 0,
        targetId: 'model:Lamp',
      },
    ])
  index.objects['Workbench / Outline'] = {
    data: JSON.stringify({
      names: {},
      collections: [{id: 'set', name: 'Set', members: ['Wall']}],
    }),
  }
  for (const uid of ['box', 'lamp', 'wall']) {
    expect(() => apply(state, edit(uid, 'delete()'))).toThrow()
    expect(() => apply(state, edit(uid, 'name("Different")'))).toThrow()
  }
})

test('a cross-document action lease requires every referencing object and clip', () => {
  const state = stage()
  const index = readScene(state)
  index.objects.Actor.animationTracks = index.objects.Film.animationTracks
  const host = createSharedAuthority({scene, state, now: () => 100, ttl: 50})
  const action = edit(
    'film',
    'action_move("position",1,0.5,strip="slide",scope="all")',
  )
  const {reads, writes} = apply(state, action)
  const agent: SharedActor = {
    type: 'agent',
    scene,
    id: 'action-delegate',
    session: 'action',
    delegation: {
      from: alice.id,
      expires: 200,
      operations: ['action_move'],
      resources: [...reads, ...writes].filter(
        (resource) => resource !== 'clip:["actor","slide"]',
      ),
      maxEdits: 1,
    },
  }
  expect(reserve(host, agent, 0, action)).toMatchObject({code: 'DENIED'})
  expect(reserve(host, alice, 0, action)).toMatchObject({ok: true})
  expect(
    reserve(host, bob, 0, edit('actor', 'move_strip("slide","main",start=2)')),
  ).toMatchObject({code: 'LOCKED'})
})

function characterTimeline() {
  return {
    version: 2,
    clips: [
      {
        id: 'walk',
        pathId: 'rail',
        pathKey: 'Rail',
        startMs: 0,
        endMs: 3000,
        orient: true,
        progressCurve: [
          {time: 0, value: 0, interpolation: 'linear'},
          {time: 1, value: 100, interpolation: 'linear'},
        ],
      },
    ],
  }
}

function nativeStringProperty(property: string, value: string) {
  return {
    trackIdByPropPath: {[JSON.stringify([property])]: 'native'},
    trackData: {
      native: {
        type: 'BasicKeyframedTrack',
        keyframes: {
          allIds: {start: true},
          byId: {
            start: {
              id: 'start',
              position: 0,
              value,
              type: 'hold',
              connectedRight: false,
              handles: [0.5, 0.5, 0.5, 0.5],
            },
          },
        },
      },
    },
  }
}

test('legacy characters without a UID block affected path edits until the scene is upgraded', () => {
  const state = stage()
  const index = readScene(state)
  index.objects.Placements.list = JSON.stringify(
    index.entries.map((entry) =>
      entry.key === 'Actor' ? {...entry, uid: undefined} : entry,
    ),
  )
  index.objects.Actor.characterPathClips = JSON.stringify(characterTimeline())
  const command = edit(path, 'path("point","P3",[10,0,0])')
  const host = createSharedAuthority({scene, state, now: () => 100, ttl: 50})
  expect(reserve(host, alice, 0, command)).toMatchObject({code: 'INVALID'})
  expect(() => apply(state, command)).toThrow('缺少稳定标识')
  const upgraded = upgradeSharedScene(state)
  const uid = readScene(upgraded).drivers.models.get('Actor')!.uid
  expect(apply(upgraded, command).writes).toContain('transform:' + uid)
})

test('Core-native clip values protect the driven actor against limited path delegation', async () => {
  const state = stage()
  const raw = JSON.stringify(characterTimeline())
  Object.assign(state.sheetsById.Scene.sequence.tracksByObject, {
    Actor: nativeStringProperty('characterPathClips', raw),
  })
  const core = getProject('P5 keyed clip dependency', {
    state: JSON.parse(JSON.stringify(state)),
  })
  await core.ready
  const object = core
    .sheet('Scene')
    .object('Actor', {characterPathClips: types.string('')})
  expect(object.value.characterPathClips).toBe(raw)
  const command = edit(path, 'path("point","P3",[10,0,0])')
  const change = apply(state, command)
  expect(change.writes).toContain('transform:actor')
  expect(change.reads).toEqual(
    expect.arrayContaining(['object:actor', 'binding:actor', 'sequence:Actor']),
  )
  const host = createSharedAuthority({scene, state, now: () => 100, ttl: 50})
  const agent: SharedActor = {
    type: 'agent',
    scene,
    id: 'rail-agent',
    session: 'grant',
    delegation: {
      from: alice.id,
      expires: 200,
      operations: ['path'],
      resources: ['object:path:Rail', 'path:Rail'],
      maxEdits: 1,
    },
  }
  expect(reserve(host, agent, 0, command)).toMatchObject({code: 'DENIED'})
  expect(reserve(host, alice, 0, command)).toMatchObject({ok: true})
})

test('reparenting near gimbal lock cannot perturb a distant descendant', () => {
  const state = stage()
  const nested = apply(
    state,
    edit('panel', 'parent("lamp")'),
    edit('panel', 'position(1000,0,0)'),
    edit('lamp', 'rotate(15,89.99,90)'),
  )
  const before = JSON.stringify(nested.state)
  expect(() => apply(nested.state, edit('lamp', 'parent("box")'))).toThrow(
    '世界矩阵',
  )
  expect(JSON.stringify(nested.state)).toBe(before)
})

test('path track rename preserves clips and resets to the default name', () => {
  const state = stage()
  const timeline = characterTimeline()
  readScene(state).objects.Actor.characterPathClips = JSON.stringify(timeline)
  const named = apply(state, edit('actor', 'rename_track("","沿轨道前进")'))
  const read = (snapshot: unknown) =>
    JSON.parse(String(readScene(snapshot).objects.Actor.characterPathClips))
  expect(read(named.state)).toEqual({...timeline, name: '沿轨道前进'})
  expect(
    read(apply(named.state, edit('actor', 'rename_track("","")')).state),
  ).toEqual(timeline)
  expect(() => apply(state, edit('actor', 'rename_track("","  ")'))).toThrow()
})

test('path clip edits reject unreadable tracks and cannot release native rotation', () => {
  const state = stage()
  const index = readScene(state)
  const timeline = characterTimeline()
  index.objects.Actor.characterPathClips = JSON.stringify(timeline)
  const patch = edit(
    'actor',
    'path_clip("walk",' + JSON.stringify('{"orient":false}') + ')',
  )
  for (const bad of [
    'not json',
    0,
    false,
    null,
    1,
    '{"version":2,"tracks":[{}]}',
  ]) {
    index.objects.Actor.animationTracks = bad
    expect(() => apply(state, patch)).toThrow('无法分析动作引用')
  }
  index.objects.Actor.animationTracks = ''
  expect(() => apply(state, patch)).not.toThrow()
  index.tracks.Actor = {
    ...nativeStringProperty('rotation', '0'),
    trackIdByPropPath: {'["rotation","x"]': 'native'},
  }
  expect(() => apply(state, patch)).toThrow('原生变换轨道')
  timeline.clips[0]!.orient = false
  index.objects.Actor.characterPathClips = JSON.stringify(timeline)
  expect(() => apply(state, patch)).not.toThrow()
})

test('path clips reject non-migrated overflow, baked object motion and native takeover', () => {
  const state = stage()
  const index = readScene(state)
  index.objects.Actor.characterPathClips = JSON.stringify(characterTimeline())
  const patch = (value: unknown) =>
    edit('actor', `path_clip("walk",${JSON.stringify(JSON.stringify(value))})`)
  const invalid = characterTimeline().clips[0]!.progressCurve.map((key) => ({
    ...key,
    value: key.value * 3,
  }))
  expect(() => apply(state, patch({progressCurve: invalid}))).toThrow(
    '路径进度曲线',
  )
  index.objects.Actor.animationTracks = index.objects.Film.animationTracks
  expect(() => apply(state, patch({endMs: 1500}))).toThrow('烘焙')
  delete index.objects.Actor.animationTracks
  Object.assign(state.sheetsById.Scene.sequence.tracksByObject, {
    Actor: nativeStringProperty(
      'characterPathClips',
      String(index.objects.Actor.characterPathClips),
    ),
  })
  expect(
    sharedTargets(state).find(({uid}) => uid === 'actor')?.operations ?? [],
  ).not.toContain('path_clip')
  expect(() => apply(state, patch({endMs: 1500}))).toThrow()
})

test.each([undefined, {x: 2}, {y: 3, z: 1}])(
  'freezing aim restores the runtime anchor default with overrides %j',
  (position) => {
    const state = stage()
    const index = readScene(state)
    index.objects.Aim = position ? {position} : {}
    index.objects.Shot = {aimTarget: 'anchor:Aim'}
    const after = readScene(
      apply(state, edit(camera, 'camera("aimTarget","")')).state,
    )
    const rotation = after.objects.Shot.rotation as {
      x: number
      y: number
      z: number
    }
    const native = new PerspectiveCamera()
    native.position.set(8, 3, 8)
    const anchor = {x: 0, y: 1, z: 0, ...position}
    native.lookAt(new Vector3(anchor.x, anchor.y, anchor.z))
    expect(
      native.quaternion.angleTo(
        new Quaternion().setFromEuler(
          new Euler(rotation.x, rotation.y, rotation.z),
        ),
      ),
    ).toBeLessThan(1e-7)
  },
)

test('whole path replacement enforces closure and progress anchor ordering', () => {
  const state = stage()
  const points = JSON.parse(String(readScene(state).objects.Rail.points))
  const replace = (entries: unknown) =>
    edit(path, `path("points",${JSON.stringify(JSON.stringify(entries))})`)
  expect(() =>
    apply(state, replace([{...points[0], closed: true}, points[1]])),
  ).toThrow('至少需要三个')
  expect(() =>
    apply(state, replace([points[0], {...points[1], u: 1}, points[2]])),
  ).toThrow('进度锚点')
})

test('outline members in another sheet or instance do not block structural edits', () => {
  const stageState = stage()
  const state = {
    ...stageState,
    outlineCollections: [
      {
        id: 'a',
        sheetId: 'Another',
        sheetInstanceId: 'default',
        members: ['Box'],
      },
      {id: 'b', sheetId: 'Scene', sheetInstanceId: 'preview', members: ['Box']},
    ],
  }
  expect(
    readScene(apply(state, edit('box', 'delete()')).state).items.has('box'),
  ).toBe(false)
  state.outlineCollections.push({
    id: 'c',
    sheetId: 'Scene',
    sheetInstanceId: 'default',
    members: ['Box'],
  })
  expect(() => apply(state, edit('box', 'delete()'))).toThrow('大纲')
})

test('duplication reads every copied material texture reference', () => {
  const state = stage()
  const index = readScene(state)
  index.objects.Box.materialOverrides = {
    body_tbs0x9: {
      mapBlobId: 'color',
      normalMapBlobId: 'normal',
      roughnessMapBlobId: 'rough',
      metalnessMapBlobId: 'metal',
      emissiveMapBlobId: 'emission',
    },
  }
  expect(apply(state, edit('box', 'duplicate("next","Next")')).reads).toEqual(
    expect.arrayContaining([
      'texture:color',
      'texture:normal',
      'texture:rough',
      'texture:metal',
      'texture:emission',
    ]),
  )
})

const model = seedAssetsManifest.models.find(({key}) => key === 'y-bot')!
const riggedModel = {libraryEntryId: model.entryId!, skeletonId: model.rig}
const boneName = 'mixamorigHead'

function boneActionStage(
  left: Record<string, unknown>,
  right: Record<string, unknown>,
  track: 'bone' | 'object' = 'bone',
) {
  const state = stage()
  const index = readScene(state)
  index.objects.Placements.list = JSON.stringify(
    index.entries.map((entry) =>
      ['Actor', 'Film'].includes(entry.key)
        ? {
            ...entry,
            assetId: undefined,
            primitive: undefined,
            ...riggedModel,
            ...(entry.key === 'Actor' ? left : right),
          }
        : entry,
    ),
  )
  const value = {
    position: {x: 0, y: 0, z: 0},
    quaternion: {x: 0, y: 0, z: 0, w: 1},
    scale: {x: 1, y: 1, z: 1},
  }
  index.objects.Film.animationTracks = index.objects.Actor.animationTracks =
    JSON.stringify({
      version: 2,
      tracks: [
        {
          id: 'main',
          kind: track,
          strips: [
            {
              id: 'pose',
              actionId: 'wave',
              assetId:
                track === 'bone'
                  ? bakedPosePrefix + 1000
                  : inlineObjectActionId,
              baked: true,
              startMs: 0,
              sourceInMs: 0,
              sourceOutMs: 1000,
            },
          ],
        },
      ],
      actions: [
        {
          id: 'wave',
          channels: [
            {
              kind: 'bone',
              boneName,
              keys: [
                {id: 'rest', timeMs: 0, value},
                {
                  id: 'move',
                  timeMs: 1000,
                  value: {...value, position: {x: 0, y: 1, z: 0}},
                },
              ],
            },
          ],
        },
      ],
    })
  return state
}

const moveBone = edit(
  'actor',
  `action_move("bone:${boneName}",1,0.5,strip="pose",scope="all")`,
)

test.each([
  [
    'different asset source types',
    {},
    {libraryEntryId: undefined, assetId: model.entryId},
    'bone',
    '资产来源',
  ],
  [
    'missing asset source',
    {libraryEntryId: undefined},
    {libraryEntryId: undefined},
    'bone',
    '资产来源',
  ],
  [
    'primitive takes precedence over the library source',
    {},
    {primitive: 'box'},
    'bone',
    '资产来源',
  ],
  [
    'generated skeleton key collides with an explicit identifier',
    {skeletonId: 'embedded:film'},
    {skeletonId: undefined},
    'bone',
    '显式骨架',
  ],
  [
    'distinct explicit skeleton identifiers',
    {},
    {skeletonId: 'other-rig'},
    'bone',
    '显式骨架',
  ],
  ['object track carries a skeletal channel', {}, {}, 'object', '轨道类型'],
] as const)(
  'authority rejects a shared bone action when %s',
  (_, left, right, track, reason) => {
    const state = boneActionStage(left, right, track)
    const host = createSharedAuthority({scene, state, now: () => 100, ttl: 50})
    expect(() => apply(state, moveBone)).toThrow(reason)
    expect(reserve(host, alice, 0, moveBone)).toMatchObject({code: 'INVALID'})
    expect(host.record().revision).toBe(0)
    expect(host.record().state).toEqual(state)
  },
)

test('compatible GLB placements require explicit scope and protect both poses on commit', () => {
  const asset = readFileSync(
    join(__dirname, '../../../assets/models', model.file),
  )
  const gltf = JSON.parse(
    asset.subarray(20, 20 + asset.readUInt32LE(12)).toString('utf8'),
  ) as {
    skins: Array<{joints: number[]}>
    nodes: Array<{name?: string}>
  }
  expect(
    gltf.skins.some(({joints}) =>
      joints.some((joint) => gltf.nodes[joint]?.name === boneName),
    ),
  ).toBe(true)

  const state = boneActionStage({}, {})
  const host = createSharedAuthority({scene, state, now: () => 100, ttl: 50})
  const withoutScope = edit(
    'actor',
    `action_move("bone:${boneName}",1,0.5,strip="pose")`,
  )
  expect(() => apply(state, withoutScope)).toThrow('scope')
  expect(reserve(host, alice, 0, withoutScope)).toMatchObject({code: 'INVALID'})
  const {reads, writes} = apply(state, moveBone)
  const protectedResources = [
    'skeleton:' + model.rig,
    'pose:actor',
    'pose:film',
  ]
  expect(writes).toEqual(expect.arrayContaining(protectedResources))
  const delegated: SharedActor = {
    type: 'agent',
    scene,
    id: 'bone-editor',
    session: 'agent',
    delegation: {
      from: alice.id,
      expires: 200,
      operations: ['action_move'],
      resources: [...reads, ...writes].filter((key) => key !== 'pose:film'),
      maxEdits: 1,
    },
  }
  expect(reserve(host, delegated, 0, moveBone)).toMatchObject({code: 'DENIED'})
  const reserved = reserve(host, alice, 0, moveBone)
  expect(reserved).toMatchObject({ok: true})
  if (!reserved.ok || !reserved.lease) throw Error('Missing bone action lease')
  expect(reserve(host, bob, 0, moveBone)).toMatchObject({code: 'LOCKED'})
  const {id, fence} = reserved.lease
  expect(commit(host, {id, fence}, 'shared-bone-action')).toMatchObject({
    ok: true,
  })
  const stored = host.record()
  for (const resource of protectedResources)
    expect(stored.versions[resource].revision).toBe(1)
  const {objects} = readScene(stored.state)
  for (const key of ['Actor', 'Film']) {
    const channels = animation(objects[key].animationTracks)?.actions?.[0]
      ?.channels
    expect(channels?.[0]?.keys[1]?.timeMs).toBe(500)
    expect(
      sampleActionEditorChannels(channels!, 250).bones[boneName]?.position.y,
    ).toBeCloseTo(0.5)
  }
})

test('registry deletion rejects bound paths, outline names, active tracks and malformed or locked references', () => {
  const state = stage()
  const drop = edit(camera, 'camera_delete()')
  const route = edit(path, 'path_delete()')
  expect(() => apply(state, route)).toThrow()
  expect(() => apply(state, edit(camera, 'camera_create()'))).toThrow()
  const animated = apply(
    state,
    edit(camera, 'camera("add_key","fov","wide",1,60)'),
  )
  expect(() => apply(animated.state, drop)).toThrow()
  for (const patch of [
    {Actor: {aimTarget: camera}},
    {Actor: {animationContacts: 'broken'}},
    {Cameras: {locked: true}},
    {Shot: {locked: true}},
    {
      'Workbench / Outline': {
        data: JSON.stringify({
          names: {Shot: 'View'},
          collections: [{id: 'set', name: 'Set', members: ['Shot']}],
        }),
      },
    },
  ]) {
    const copy = stage()
    const {objects} = readScene(copy)
    for (const [key, props] of Object.entries<object | undefined>(patch))
      objects[key] = {...objects[key], ...props}
    expect(() => apply(copy, drop)).toThrow()
  }
  const after = apply(state, drop)
  expect(after.reads).toContain(path)
  expect(after.writes).toEqual(
    expect.arrayContaining([
      'scene:registry',
      'binding:camera:Shot',
      'object:camera:Shot',
      camera,
    ]),
  )
  const {objects} = readScene(after.state)
  objects.Actor.characterPathId = 'rail'
  expect(() => apply(after.state, route)).toThrow()
  objects.Actor.aimTarget = camera
  expect(() => apply(after.state, edit(camera, 'camera_create()'))).toThrow()
})

test('camera and path removal share a scene lease, advance generations and fence stale edits after reuse', () => {
  const host = createSharedAuthority({
    scene,
    state: stage(),
    now: () => 100,
    ttl: 50,
  })
  const drop = reserve(
    host,
    alice,
    0,
    edit(camera, 'camera_delete()'),
    edit(path, 'path_delete()'),
  )
  if (!drop.ok || !drop.lease) throw new Error('Missing deletion lease')
  const lens = edit(camera, 'camera("fov",60)')
  expect(reserve(host, bob, 0, lens)).toMatchObject({code: 'LOCKED'})
  const {id, fence} = drop.lease
  expect(commit(host, {id, fence}, 'delete-shot')).toMatchObject({ok: true})
  for (const key of [camera, path])
    expect(host.record().versions[key]).toEqual({generation: 2, revision: 1})
  const create = reserve(host, alice, 1, edit(camera, 'camera_create()'))
  if (!create.ok || !create.lease) throw new Error('Missing creation lease')
  expect(
    commit(host, {id: create.lease.id, fence: create.lease.fence}, 'new-shot'),
  ).toMatchObject({ok: true})
  expect(host.record().versions[camera]).toEqual({generation: 3, revision: 2})
  expect(reserve(host, bob, 0, lens)).toMatchObject({code: 'CONFLICT'})
})

test('component curves preserve siblings and protect driver and native timeline ownership', () => {
  const state = stage()
  const transform = apply(
    state,
    edit(path, 'path("position.y",3)'),
    edit(path, 'path("add_key","position.x","start",0,1)'),
    edit(path, 'path("add_key","position.x","end",2,4)'),
    edit(path, 'path("curve","position.x","start","hold",[0.1,0.2,0.7,0.9])'),
    edit(path, 'path("position.z",5)'),
  )
  const next = readScene(transform.state)
  expect(next.objects.Rail.position).toEqual({y: 3, z: 5})
  expect(next.tracks.Rail).toMatchObject({
    trackIdByPropPath: {'["position","x"]': 'curve-position.x'},
    trackData: {
      'curve-position.x': {
        keyframes: {byId: {start: {type: 'hold', value: 1}, end: {value: 4}}},
      },
    },
  })
  expect(transform.writes).toEqual(
    expect.arrayContaining([camera, path, 'sequence:Rail']),
  )
  for (const command of [
    edit(path, 'path("position.x",7)'),
    edit(path, 'path("position.w",1)'),
    edit(path, 'path("scale.x",0)'),
    edit(path, 'path("add_key","scale.y","bad",0,-1)'),
    edit(camera, 'camera("add_key","position.z","bound",1,8)'),
    edit(camera, 'camera("position.x",5)'),
    edit(camera, 'camera("scale.x",1)'),
  ])
    expect(() => apply(transform.state, command)).toThrow()
  const free = apply(
    state,
    edit(camera, 'camera("pathKey","")'),
    edit(camera, 'camera("rotation.x",0.2)'),
  )
  expect(readScene(free.state).objects.Shot.rotation).toMatchObject({x: 0.2})
})

test('texture undo restores sparse overrides exactly and rejects divergent binding histories', () => {
  const context = configureSharedTextures(['blob-one'])
  const {state, slot} = texturedStage()
  const {objects} = readScene(state)
  const command = edit('box', 'texture("mapBlobId","blob-one")')
  for (const old of [
    undefined,
    {},
    {[slot]: {}},
    {[slot]: {mapBlobId: ''}},
    {[slot]: {color: '#aaaaaa'}},
    {other: {color: '#aaaaaa'}},
  ]) {
    for (const owner of [objects.Box, objects.Lamp]) {
      if (old === undefined) delete owner.materialOverrides
      else owner.materialOverrides = old
    }
    const next = applySharedEdits(state, [command], context)
    const undo = applySharedEdits(next.state, next.inverse!, context)
    expect(undo.state).toStrictEqual(state)
    expect(
      applySharedEdits(undo.state, undo.inverse!, context).state,
    ).toStrictEqual(next.state)
  }
  delete objects.Box.materialOverrides
  objects.Lamp.materialOverrides = {[slot]: {mapBlobId: ''}}
  expect(applySharedEdits(state, [command], context).inverse).toBeUndefined()
  for (const malformed of [
    '"blob-one",inherit="field"',
    '"",inherit="all"',
    '"",inherit=["field"]',
  ]) {
    expect(() =>
      applySharedEdits(
        state,
        [edit('box', 'texture("mapBlobId",' + malformed + ')')],
        context,
      ),
    ).toThrow()
  }
})

test('mixed timeline edits reject a late collision, preserve all inputs and delete the full selection atomically', () => {
  const state = stage()
  const tracks = state.sheetsById.Scene.sequence.tracksByObject
  function track(path: string[], value: number) {
    const frame = (id: string, position: number) => ({
      id,
      position,
      value,
      handles: [0.5, 0.5, 0.5, 0.5],
      connectedRight: true,
      type: 'bezier',
    })
    return {
      trackIdByPropPath: {[JSON.stringify(path)]: 't'},
      trackData: {
        t: {
          type: 'BasicKeyframedTrack',
          keyframes: {
            byId: {a: frame('a', 1), b: frame('b', 2)},
            allIds: {a: true, b: true},
          },
        },
      },
    }
  }
  Object.assign(tracks, {
    Rail: track(['progress'], 0.5),
    Shot: track(['fov'], 50),
    Box: track(['position', 'x'], 2),
  })
  const before = JSON.stringify(state)
  const moves = [
    edit(camera, 'camera("move_key","fov","b",3)'),
    edit(camera, 'camera("move_key","fov","a",2)'),
    edit(path, 'path("move_key","progress","b",3)'),
  ]
  expect(() =>
    apply(
      state,
      ...moves,
      edit('box', 'transform_key("move_key","position.x","a",2)'),
    ),
  ).toThrow('重叠')
  expect(JSON.stringify(state)).toBe(before)
  const host = createSharedAuthority({scene, state, now: () => 100, ttl: 50})
  const original = host.record()
  expect(
    reserve(
      host,
      bob,
      0,
      ...moves,
      edit('box', 'transform_key("move_key","position.x","a",2)'),
    ),
  ).toMatchObject({code: 'INVALID'})
  expect(host.record()).toEqual(original)
  const batch = [
    ...moves,
    edit('box', 'transform_key("move_key","position.x","b",3)'),
  ]
  const lease = reserve(host, alice, 0, ...batch)
  if (!lease.ok || !lease.lease) throw new Error('Missing lease')
  const {id, fence} = lease.lease
  expect(reserve(host, bob, 0, batch[3])).toMatchObject({code: 'LOCKED'})
  expect(commit(host, {id, fence}, 'mixed-move')).toMatchObject({ok: true})
  expect(
    reserve(
      host,
      bob,
      0,
      edit('box', 'transform_key("delete_key","position.x","a")'),
    ),
  ).toMatchObject({code: 'CONFLICT'})
  const moved = apply(state, ...batch)
  expect(host.record().state).toEqual(moved.state)
  expect(moved.writes).toEqual(
    expect.arrayContaining([
      'sequence:Rail',
      'sequence:Shot',
      'sequence:Box',
      'transform:box',
    ]),
  )
  for (const key of ['Shot', 'Rail', 'Box'])
    expect(readScene(moved.state).tracks[key]).toMatchObject({
      trackData: {t: {keyframes: {byId: {b: {position: 3}}}}},
    })
  const pasted = [
    edit(
      camera,
      'camera("paste_key","fov","copy",5,60,"hold",[0.2,0,0.8,1],false)',
    ),
    edit(
      path,
      'path("paste_key","progress","copy",5,0.8,"bezier",[0.2,0,0.8,1],true)',
    ),
    edit(
      'box',
      'transform_key("paste_key","position.x","copy",5,4,"hold",[0.2,0,0.8,1],false)',
    ),
  ]
  const copied = apply(moved.state, ...pasted)
  for (const key of ['Shot', 'Rail', 'Box'])
    expect(readScene(copied.state).tracks[key]).toMatchObject({
      trackData: {
        t: {
          keyframes: {
            byId: {
              copy: {
                id: 'copy',
                position: 5,
                handles: [0.2, 0, 0.8, 1],
                connectedRight: key === 'Rail',
                type: key === 'Rail' ? 'bezier' : 'hold',
              },
            },
          },
        },
      },
    })
  for (const command of [
    'transform_key("paste_key","position.x","c",1,4,"hold",[0.2,0,0.8,1],false)',
    'transform_key("paste_key","position.x","c",5,4,"hold",[2,0,0.8,1],false)',
    'transform_key("paste_key","position.y","c",5,4,"hold",[0.2,0,0.8,1],false)',
  ]) {
    const before = host.record()
    expect(
      reserve(host, bob, 1, ...pasted.slice(0, 2), edit('box', command)),
    ).toMatchObject({code: 'INVALID'})
    expect(host.record()).toEqual(before)
  }
  const deleted = apply(
    moved.state,
    ...['a', 'b'].flatMap((id) => [
      edit(camera, `camera("delete_key","fov","${id}")`),
      edit(path, `path("delete_key","progress","${id}")`),
      edit('box', `transform_key("delete_key","position.x","${id}")`),
    ]),
  )
  expect(readScene(deleted.state).tracks).toEqual({})
  expect(() =>
    apply(state, edit('box', 'transform_key("add_key","position.x","c",3,1)')),
  ).not.toThrow()
  readScene(state).objects.Box.locked = true
  expect(() =>
    apply(
      state,
      ...moves,
      edit('box', 'transform_key("delete_key","position.x","b")'),
    ),
  ).toThrow()
})

test('display-only names are cleared with deleted targets and never bypass collection guards', () => {
  const state = stage()
  const outline = 'Workbench / Outline'
  const named = apply(
    state,
    ...['box', camera, path, 'lamp'].map((uid) =>
      edit(uid, 'display_name("Label")'),
    ),
  )
  const removed = apply(
    named.state,
    edit('box', 'delete()'),
    edit(camera, 'camera_delete()'),
    edit(path, 'path_delete()'),
  )
  expect(removed.writes).toEqual(
    expect.arrayContaining([
      'outline:box',
      'outline:camera:Shot',
      'outline:path:Rail',
    ]),
  )
  const data = readScene(removed.state).objects[outline].data
  expect(JSON.parse(String(data))).toEqual({
    names: {Lamp: 'Label'},
    collections: [],
  })
  const reset = apply(removed.state, edit('lamp', 'display_name("")'))
  expect(readScene(reset.state).objects[outline]).toBeUndefined()
  expect(readScene(reset.state).items.has('lamp')).toBe(true)
})

test('removing the final path clip restores library placement controls, including old empty strings', () => {
  const state = stage()
  const ops = (value: unknown) =>
    readScene(value).items.get('actor')!.operations
  const controls = expect.arrayContaining([
    'position',
    'rotate',
    'scale',
    'delete',
  ])
  readScene(state).objects.Actor.characterPathClips = ''
  expect(ops(state)).toEqual(controls)
  const change = (payload: unknown) =>
    edit(
      'actor',
      'path_clip("walk",' + JSON.stringify(JSON.stringify(payload)) + ')',
    )
  const {pathKey, startMs, endMs, orient, progressCurve} =
    characterTimeline().clips[0]
  const active = apply(
    state,
    change({action: 'add', pathKey, startMs, endMs, orient, progressCurve}),
  ).state
  expect(ops(active)).not.toContain('position')
  const cleared = apply(active, change({action: 'remove'})).state
  expect(readScene(cleared).objects.Actor.characterPathClips).toBe('')
  expect(ops(cleared)).toEqual(controls)
})
