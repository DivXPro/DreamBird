import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {FullbodySolver} from '@dreamerbird/threeik/fullbody'
import {decode, encode} from '../modeling/document'
import {
  applySharedEdits,
  configureSharedModeling,
  configureSharedIK,
  sharedRuntimeCapabilities,
  sharedOperation,
  upgradeSharedScene,
  sharedTargets,
} from './domain'
import {domainFixture, extrusion} from './domainFixture'
import {readScene} from './domainScene'
import {animation, pose} from './domainAnimation'
import {createSharedAuthority} from './authority'
import {createLocalEditBus} from './editBus'
import type {SharedActor, SharedEdit} from './shared'

const bytes = readFileSync(join(__dirname, '../modeling/kernel.wasm'))
configureSharedModeling(new WebAssembly.Instance(new WebAssembly.Module(bytes)))
configureSharedIK(FullbodySolver)
const edit = (uid: string, source: string): SharedEdit => ({
  uid,
  source: 'target | ' + source,
})
const batch = (ops: unknown) =>
  'modeling(' + JSON.stringify(JSON.stringify(ops)) + ')'
function objects(state: unknown) {
  return readScene(state).objects
}
function patch(
  state: ReturnType<typeof domainFixture>,
  key: string,
  fields: Record<string, unknown>,
) {
  const p = objects(state).Placements
  const list = JSON.parse(String(p.list))
  Object.assign(
    list.find((item: {key: string}) => item.key === key),
    fields,
  )
  p.list = JSON.stringify(list)
}
function apply(state: unknown, ...edits: SharedEdit[]) {
  return applySharedEdits(state, edits)
}

test('upgrade assigns missing identities once without mutating the legacy project', () => {
  const state = domainFixture()
  const registry = objects(state).Placements
  const list = JSON.parse(String(registry.list))
  delete list[0].procedural.uid
  registry.list = JSON.stringify(list)
  const before = JSON.stringify(state)
  const upgraded = upgradeSharedScene(state)
  const target = sharedTargets(upgraded).find((item) => item.key === 'Box')!
  expect(target.uid).toMatch(/^[0-9a-f-]{36}$/)
  expect(readScene(upgraded).items.has('lamp')).toBe(true)
  expect(upgradeSharedScene(upgraded)).toBe(upgraded)
  expect(JSON.stringify(state)).toBe(before)
  list[0].procedural.resourceId = 'unknown'
  registry.list = JSON.stringify(list)
  expect(() => upgradeSharedScene(state)).toThrow()
})

test('object names respect Workbench path limits', () => {
  const rename = (size: number) =>
    apply(domainFixture(), edit('box', 'name("' + 'A'.repeat(size) + '")'))
  expect(() => rename(64)).not.toThrow()
  expect(() => rename(65)).toThrow()
})

test('model bindings preserve hashes and reflected scale cannot trap personal history', () => {
  const state = domainFixture()
  const props = objects(state)
  props.Box.scale = {x: -1}
  expect(() => apply(state, edit('box', 'scale(1,1,1)'))).toThrow()
  const renamed = apply(state, edit('box', 'name("Box#1")')).state
  objects(renamed).Camera = {aimTarget: 'model:Box#1'}
  expect(() => apply(renamed, edit('box', 'delete()'))).toThrow()
  expect(() => apply(renamed, edit('box', 'name("Other")'))).toThrow()
})

test('real topology edit propagates to instances, retains stable IDs and never mutates input', () => {
  const state = domainFixture()
  const original = JSON.stringify(state)
  const changed = apply(state, {uid: 'panel', source: extrusion})
  expect(changed.writes).toEqual(['mesh:panels', 'modifiers:panels'])
  expect(changed.reads).toContain('object:panelcopy')
  const {Panel, PanelCopy} = objects(changed.state)
  expect(PanelCopy.modelingDocument).toEqual(Panel.modelingDocument)
  const mesh = decode(String(Panel.modelingDocument))!.editable!
  expect(mesh.generation).toBe(1)
  expect(mesh.faces.length).toBeGreaterThan(1)
  expect(mesh.vertices.map((v) => v.id)).toEqual(
    expect.arrayContaining([1, 2, 3, 4]),
  )
  expect(changed.inverse).toBeUndefined()
  expect(JSON.stringify(state)).toEqual(original)
  expect(() =>
    apply(state, edit('box', 'position(1,2,3)'), {
      uid: 'panel',
      source: extrusion.replace('9', '99'),
    }),
  ).toThrow()
  expect(JSON.stringify(state)).toEqual(original)
})

test.each([
  [edit('box', 'convertTopology()')],
  [edit('wall', 'bevel(0.1)'), edit('wall', 'applyModifiers()')],
  [edit('panelcopy', 'makeIndependent()'), {uid: 'panel', source: extrusion}],
])('geometry history survives reopening %j', async (...edits: SharedEdit[]) => {
  const state = domainFixture()
  const settings = {actorId: 'alice', scene: 'modeling'}
  const bus = createLocalEditBus({...settings, state})
  expect(await bus.submit(edits, 0)).toMatchObject({
    ok: true,
    receipt: {reversible: true},
  })
  const changed = bus.snapshot().state
  expect(changed).not.toEqual(state)
  const reopened = createLocalEditBus({
    ...settings,
    state: undefined,
    restore: JSON.parse(JSON.stringify(bus.record())),
  })
  expect(await reopened.undo()).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toEqual(state)
  expect(await reopened.redo()).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toEqual(changed)
})

test('topology conversion retains its procedural source for restoration', () => {
  const original = domainFixture()
  const {modelingDocument} = objects(original).Box
  const converted = apply(original, edit('box', 'convertTopology()')).state
  const shape = decode(String(objects(converted).Box.modelingDocument))!
  expect(shape.editable?.generation).toBe(0)
  expect(shape.editableSource).toBe(modelingDocument)
  const restored = apply(converted, edit('box', 'restoreTopology()')).state
  expect(objects(restored).Box.modelingDocument).toBe(modelingDocument)
})

test('stale mesh generation aborts a local batch and leaves the saved receipt history intact', async () => {
  const bus = createLocalEditBus({
    scene: 'fixture',
    state: domainFixture(),
    actorId: 'editor',
  })
  const command = {
    uid: 'panel',
    source: extrusion.slice(0, -1) + ', generation=0)',
  }
  expect(await bus.submit([command], 0)).toMatchObject({ok: true})
  const record = bus.record()
  expect(
    await bus.submit([edit('box', 'position(1,2,3)'), command], 1),
  ).toMatchObject({ok: false, code: 'CONFLICT'})
  expect(bus.record()).toEqual(record)
})

test('split ownership, duplicate, rename and deletion preserve mesh identities and check lifecycle', () => {
  const state = domainFixture()
  const split = apply(state, edit('panelcopy', 'makeIndependent()'))
  expect(split.exclusive).toBe(true)
  expect(split.created).toContain('mesh:embedded:panelcopy')
  const next = apply(split.state, {uid: 'panel', source: extrusion})
  expect(objects(next.state).PanelCopy.modelingDocument).toBe(
    objects(state).PanelCopy.modelingDocument,
  )
  const copy = apply(
    next.state,
    edit('box', 'duplicate("second","Other")'),
    edit('second', 'name("New")'),
  )
  expect(copy.created).toContain('transform:second')
  expect(objects(copy.state).New).toEqual(objects(state).Box)
  const removed = apply(copy.state, edit('second', 'delete()'))
  expect(removed.removed).toContain('mesh:embedded:second')
  expect(objects(removed.state).New).toBeUndefined()
  const created = apply(removed.state, {
    uid: 'second',
    source: 'target = mesh(name="Other")',
  })
  expect(created.created).toContain('object:second')
  expect(
    decode(String(objects(created.state).Other.modelingDocument))?.editable
      ?.vertices,
  ).toEqual([])
  expect(apply(state, edit('panel', 'delete()')).removed).not.toContain(
    'mesh:panels',
  )
})

test('kernel evaluates ordered modifiers, parameter edits, removal and baked mesh', () => {
  const state = domainFixture()
  const mirror = {
    id: 'op1',
    kind: 'mirror',
    enabled: true,
    axis: 'X',
    keep: true,
    offset: 2,
  }
  const array = {
    id: 'op2',
    kind: 'linearArray',
    enabled: true,
    axis: 'Y',
    count: 2,
    spacing: 2,
  }
  const result = apply(
    state,
    edit('wall', 'bevel(0.1)'),
    edit('wall', 'resize("bevel","width",0.05)'),
    edit(
      'wall',
      batch([
        {op: 'append', modifier: mirror},
        {op: 'append', modifier: array},
        {op: 'move', id: 'op2', direction: -1},
      ]),
    ),
  )
  const shape = decode(String(objects(result.state).Wall.modelingDocument))
  expect(shape?.bevel).toBe(0.05)
  expect(shape?.effects?.map((e) => e.id)).toEqual(['op2', 'op1'])
  const removed = apply(
    result.state,
    edit('wall', batch([{op: 'remove', id: 'op1'}])),
  )
  expect(
    decode(String(objects(removed.state).Wall.modelingDocument))?.effects,
  ).toHaveLength(1)
  const baked = apply(removed.state, edit('wall', 'applyModifiers()'))
  expect(
    decode(String(objects(baked.state).Wall.modelingDocument))?.editable?.faces
      .length,
  ).toBeGreaterThan(6)
})

test('authority evaluates Boolean operands in target space and retains linked dependencies', () => {
  const state = domainFixture()
  const moved = apply(state, edit('lamp', 'position(0.35,0.2,0.1)')).state
  const result = apply(
    moved,
    edit('box', 'boolean("lamp","difference",linked=true)'),
  )
  expect(result.reads).toEqual(
    expect.arrayContaining([
      'object:lamp',
      'mesh:embedded:lamp',
      'transform:lamp',
    ]),
  )
  const shape = decode(String(objects(result.state).Box.modelingDocument))!
  expect(shape.effects?.[0]).toMatchObject({
    kind: 'boolean',
    operation: 'difference',
    source: '["Lamp","lamp"]',
  })
  expect(apply(result.state, edit('lamp', 'position(1,0,0)')).writes).toContain(
    'mesh:embedded:box',
  )
  expect(() => apply(result.state, edit('lamp', 'delete()'))).toThrow()
  const freeze = {op: 'freeze', id: shape.effects![0].id}
  const shifted = apply(
    result.state,
    edit('lamp', 'position(0.5,0.2,0.1)'),
  ).state
  const frozen = apply(shifted, edit('box', batch([freeze])))
  const detached = decode(String(objects(frozen.state).Box.modelingDocument))!
    .effects![0]
  expect(detached).not.toHaveProperty('source')
  expect(detached).toHaveProperty('operation', 'difference')
  expect(detached.kind === 'boolean' && detached.triangles).not.toEqual(
    shape.effects![0].kind === 'boolean' && shape.effects![0].triangles,
  )
  expect(() => apply(frozen.state, edit('lamp', 'delete()'))).not.toThrow()
  expect(() =>
    apply(shifted, edit('box', batch([{...freeze, triangles: [1]}]))),
  ).toThrow()
  expect(() => apply(frozen.state, edit('box', batch([freeze])))).toThrow()
  expect(() => apply(moved, edit('box', 'boolean("box","union")'))).toThrow()
})

test('shared loose edges round-trip through modeling and reject invalid endpoints', () => {
  const wire = {
    op: 'wires',
    vertices: [
      [5, 7, 9],
      [6, 7, 8],
    ],
    edges: [[0, 1]],
  }
  const state = domainFixture()
  const added = apply(state, edit('box', batch([wire]))).state
  expect(decode(String(objects(added).Box.modelingDocument))?.wires).toEqual({
    vertices: wire.vertices,
    edges: wire.edges,
  })
  expect(() =>
    apply(state, edit('box', batch([{...wire, edges: [[1, 2]]}]))),
  ).toThrow()
  const removed = apply(
    added,
    edit('box', batch([{op: 'wires', vertices: [], edges: []}])),
  ).state
  expect(
    decode(String(objects(removed).Box.modelingDocument))?.wires,
  ).toBeUndefined()
})

test('changing a constraint source recomputes its bounds on the authority', () => {
  const state = domainFixture()
  const attach = {
    op: 'append',
    modifier: {
      kind: 'constraint',
      id: 'op1',
      enabled: true,
      axis: 'X',
      mode: 'above',
      gap: 0,
      relativeTo: 'lamp',
    },
  }
  const initial = apply(state, edit('box', batch([attach]))).state
  const change = {op: 'setParam', id: 'op1', field: 'relativeTo', value: 'wall'}
  const result = apply(initial, edit('box', batch([change])))
  expect(result.reads).toContain('object:wall')
  expect(
    decode(String(objects(result.state).Box.modelingDocument))?.effects?.[0],
  ).toMatchObject({source: '["Wall","wall"]'})
  expect(() =>
    apply(initial, edit('box', batch([{...change, value: 'box'}]))),
  ).toThrow()
})

test('boolean inputs participate in leases and block removal or rename even when disabled', () => {
  const state = domainFixture()
  objects(state).Wall.modelingDocument = encode({
    kind: 'box',
    effects: [
      {
        id: 'op1',
        enabled: false,
        kind: 'boolean',
        operation: 'difference',
        triangles: Array(36).fill(0),
        source: JSON.stringify(['Box', 'box']),
      },
    ],
  })
  const effect = apply(state, edit('wall', 'position(2,0,0)'))
  expect(effect.reads).toEqual(
    expect.arrayContaining([
      'mesh:embedded:box',
      'transform:box',
      'object:box',
    ]),
  )
  expect(() => apply(state, edit('box', 'delete()'))).toThrow()
  expect(() => apply(state, edit('box', 'name("Other")'))).toThrow()
  const targets = sharedTargets(state)
  expect(targets.find(({uid}) => uid === 'box')?.operations).not.toContain(
    'delete',
  )
  expect(targets.find(({uid}) => uid === 'wall')?.operations).toContain(
    'duplicate',
  )
  const copy = apply(state, edit('wall', 'duplicate("other","Other")'))
  expect(copy.reads).toContain('mesh:embedded:box')
  expect(objects(copy.state).Other.modelingDocument).toBe(
    objects(state).Wall.modelingDocument,
  )
  expect(() => apply(copy.state, edit('box', 'delete()'))).toThrow()
  const authority = createSharedAuthority({
    scene: 'scene',
    state,
    now: () => 100,
    ttl: 10,
  })
  const actor: SharedActor = {
    type: 'human',
    id: 'a',
    session: 'a',
    scene: 'scene',
  }
  const take = (uid: string, session: string) =>
    authority.handle(
      {...actor, session},
      {
        kind: 'acquire',
        incarnation: authority.record().incarnation,
        base: 0,
        intent: {kind: 'edit', edits: [edit(uid, 'position(2,1,0)')]},
      },
    )
  expect(take('wall', 'first').ok).toBe(true)
  expect(take('box', 'second')).toMatchObject({code: 'LOCKED'})
})

test('modifier consumers participate in source authorization and committed versions', () => {
  const state = domainFixture()
  const props = objects(state)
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
  props.Wall.modelingDocument = link('Box', 'box')
  props.Lamp.modelingDocument = link('Wall', 'wall')
  const moveConsumer = edit('wall', 'position(2,0,0)')
  const self = apply(state, moveConsumer)
  expect(self.reads).toContain('modifiers:embedded:wall')
  expect(self.writes).toContain('mesh:embedded:wall')
  const authority = createSharedAuthority({
    scene: 's',
    state,
    now: () => 100,
    ttl: 10,
  })
  const intent = {
    kind: 'edit' as const,
    edits: [edit('box', 'position(1,2,3)')],
  }
  const request = {
    kind: 'acquire' as const,
    base: 0,
    intent,
    incarnation: authority.record().incarnation,
  }
  const agent: SharedActor = {
    type: 'agent',
    id: 'agent',
    session: 'agent',
    scene: 's',
    delegation: {
      from: 'human',
      expires: 200,
      operations: ['position'],
      resources: ['object:box', 'transform:box'],
      maxEdits: 1,
    },
  }
  expect(authority.handle(agent, request)).toMatchObject({code: 'DENIED'})
  expect(authority.record().revision).toBe(0)
  const human: SharedActor = {
    type: 'human',
    id: 'human',
    session: 'human',
    scene: 's',
  }
  const acquired = authority.handle(human, request)
  expect(acquired).toMatchObject({
    ok: true,
    lease: {
      writes: ['mesh:embedded:lamp', 'mesh:embedded:wall', 'transform:box'],
    },
  })
  if (!acquired.ok || !acquired.lease) throw Error('缺少租约')
  const {id, fence} = acquired.lease
  expect(
    authority.handle(human, {
      kind: 'commit',
      id,
      fence,
      requestId: 'move-source',
    }),
  ).toMatchObject({ok: true})
  for (const key of [
    'mesh:embedded:lamp',
    'mesh:embedded:wall',
    'transform:box',
  ])
    expect(authority.record().versions[key].revision).toBe(1)

  props.Box.animationTracks = props.Film.animationTracks
  const animated = createSharedAuthority({
    scene: 's',
    state,
    now: () => 100,
    ttl: 10,
  })
  const animationLease = animated.handle(human, {
    kind: 'acquire',
    base: 0,
    incarnation: animated.record().incarnation,
    intent: {
      kind: 'edit',
      edits: [edit('box', 'move_strip("slide","main",start=2)')],
    },
  })
  expect(animationLease).toMatchObject({
    ok: true,
    lease: {
      writes: expect.arrayContaining([
        'mesh:embedded:lamp',
        'mesh:embedded:wall',
      ]),
    },
  })
  expect(
    animated.handle(
      {...human, session: 'other'},
      {
        kind: 'acquire',
        base: 0,
        incarnation: animated.record().incarnation,
        intent: {kind: 'edit', edits: [moveConsumer]},
      },
    ),
  ).toMatchObject({code: 'LOCKED'})
})

test('an object animation does not offer skeletal blend or root-motion editing', () => {
  const state = domainFixture()
  expect(sharedRuntimeCapabilities()).toEqual({modeling: true, ik: true})
  const film = sharedTargets(state).find(({uid}) => uid === 'film')!
  expect(film.operations).toContain('move_strip')
  expect(film.operations).not.toContain('blend_strip')
  expect(film.operations).not.toContain('root_motion')
  const props = objects(state)
  props.Camera = {aimTarget: 'bone:Actor#head'}
  props.Film.characterPathProgress = 0
  expect(() => apply(state, edit('actor', 'fk("Head",[0,0,3,4])'))).toThrow()
  expect(() =>
    apply(state, edit('film', 'move_strip("slide","main",start=2)')),
  ).toThrow()
})

test('skeletal animation uses Pipe mask weights, blending and root-motion settings', () => {
  const state = domainFixture()
  objects(state).Actor.animationTracks = JSON.stringify({
    version: 2,
    tracks: [
      {
        id: 'main',
        kind: 'bone',
        strips: [
          {
            id: 'walk',
            assetId: 'walk-library',
            rootMotion: {
              mode: 'auto',
              horizontal: 'lock',
              rotation: 'preserve',
              footPlacement: {mode: 'ground', strength: 0.5},
            },
            startMs: 0,
            sourceInMs: 0,
            sourceOutMs: 1000,
          },
        ],
      },
    ],
  })
  const changed = apply(
    state,
    edit('actor', 'blend_track("main",weight=0.8,mode="additive")'),
    edit('actor', 'blend_strip("walk",mask=[["Head",0.5]],fade_in=0.1)'),
    edit('actor', 'root_motion("apply",strip="walk")'),
  )
  expect(changed.reads).toEqual(
    expect.arrayContaining(['binding:actor', 'asset:walk-library']),
  )
  expect(changed.writes).toContain('skeleton:embedded:actor')
  const track = animation(objects(changed.state).Actor.animationTracks)!
    .tracks[0]
  expect(track).toMatchObject({influence: 0.8, blend: 'additive'})
  expect(track.strips[0]).toMatchObject({
    blendInMs: 100,
    mask: {weights: {Head: 0.5}},
    rootMotion: {
      mode: 'apply',
      horizontal: 'lock',
      rotation: 'preserve',
      footPlacement: {mode: 'ground', strength: 0.5},
    },
  })
  const settings = JSON.stringify(
    JSON.stringify({mode: 'original', rootBone: 'Hips'}),
  )
  const trimmed = apply(
    changed.state,
    edit(
      'actor',
      'root_motion("original",strip="walk",settings=' + settings + ')',
    ),
    edit(
      'actor',
      'move_strip("walk","main",source_in=0.1,source_out=0.8,repeat=2,curve=[0.1,0.2,0.8,1])',
    ),
  )
  const clip = animation(objects(trimmed.state).Actor.animationTracks)!
    .tracks[0].strips[0]
  expect(clip.rootMotion).toEqual({mode: 'original', rootBone: 'Hips'})
  expect(clip).toMatchObject({
    sourceInMs: 100,
    sourceOutMs: 800,
    repeat: 2,
    playbackCurve: [0.1, 0.2, 0.8, 1],
  })
  for (const invalid of [
    'repeat=0',
    'repeat=1.5',
    'source_in=2',
    'source_out=2',
    'curve=[0,2,1,1]',
  ]) {
    expect(() =>
      apply(state, edit('actor', 'move_strip("walk","main",' + invalid + ')')),
    ).toThrow()
  }
  expect(() =>
    apply(
      state,
      edit(
        'actor',
        'root_motion("apply",strip="walk",settings=' + settings + ')',
      ),
    ),
  ).toThrow()
})

test('shared material writes every instance with its texture dependencies', () => {
  const state = domainFixture()
  patch(state, 'Box', {materialId: 'paint', textureId: 'map'})
  patch(state, 'Lamp', {materialId: 'paint'})
  const result = apply(state, edit('box', 'material("#fff111",roughness=0.2)'))
  expect(result.writes).toEqual(['material:paint'])
  expect(result.reads).toContain('texture:map')
  expect(objects(result.state).Lamp.materialOverrides).toEqual({
    body_tbs0x9: {color: '#fff111', roughness: 0.2},
  })
})

test('FK changes the persistent pose and refuses missing joints and animated shared rigs', () => {
  const state = domainFixture()
  patch(state, 'Actor', {skeletonId: 'rig'})
  const fk = edit('actor', 'fk("Head",[0,0,3,4])')
  const result = apply(state, fk)
  expect(pose(objects(result.state).Actor.pose)?.Head.rotation).toEqual([
    0, 0, 0.6, 0.8,
  ])
  expect(result.writes).toContain('skeleton:rig')
  expect(() => apply(state, edit('actor', 'fk("unknown",[0,0,0,1])'))).toThrow()
  patch(state, 'Film', {skeletonId: 'rig'})
  expect(() => apply(state, fk)).toThrow()
})

test('local IK uses the complete skeleton chain, protects shared rigs and refuses cycles', () => {
  const state = domainFixture()
  const rig = {
    parents: {Upper: null, Middle: 'Upper', Hand: 'Middle'},
    points: {armL: {root: 'Upper', bone: 'Hand'}},
    scale: 1,
  }
  patch(state, 'Actor', {skeletonId: 'rig', rig})
  const bones = Object.fromEntries(
    ['Upper', 'Middle', 'Hand'].map((name, index) => [
      name,
      {
        position: [index === 0 ? 0 : 1, 0, 0],
        rotation: [0, 0, 0, 1],
      },
    ]),
  )
  objects(state).Actor.pose = JSON.stringify({kind: 'custom', bones})
  const ik = edit('actor', 'ik("armL",[1,1,0],mode="local")')
  const result = apply(state, ik)
  const next = pose(objects(result.state).Actor.pose)!
  expect(next.Upper.rotation).not.toEqual(bones.Upper.rotation)
  expect(result.writes).toContain('skeleton:rig')
  expect(result.reads).toContain('binding:actor')
  patch(state, 'Actor', {
    rig: {
      ...rig,
      parents: {Upper: null, Middle: 'Upper', Hand: 'Upper'},
      points: {armL: {root: 'Middle', bone: 'Hand'}},
    },
  })
  expect(() => apply(state, ik)).toThrow('控制点骨骼不属于指定 IK 链')
  patch(state, 'Actor', {
    rig: {...rig, parents: {Upper: null, Middle: 'Hand', Hand: 'Middle'}},
  })
  expect(() => apply(state, ik)).toThrow()
})

test('move a strip and edit action keys with the same action protected across references', () => {
  const state = domainFixture()
  const film = objects(state).Film
  const doc = animation(film.animationTracks)!
  doc.tracks[0].strips.push({
    ...doc.tracks[0].strips[0],
    id: 'repeat',
    startMs: 5000,
  })
  film.animationTracks = JSON.stringify(doc)
  expect(() =>
    apply(state, edit('film', 'action_move("position",1,0.5,strip="slide")')),
  ).toThrow()
  const result = apply(
    state,
    edit('film', 'move_strip("slide","main",start=2)'),
    edit('film', 'action_move("position",1,0.5,strip="slide",scope="all")'),
    edit(
      'film',
      'action_key("position",0.5,[2,0,0],strip="slide",scope="all")',
    ),
  )
  const changed = animation(objects(result.state).Film.animationTracks)!
  expect(changed.tracks[0].strips[0].startMs).toBe(2000)
  expect(changed.actions![0].channels[0].keys[1]).toMatchObject({
    timeMs: 500,
    value: {x: 2, y: 0, z: 0},
  })
  expect(result.writes).toContain('action:travel')
  expect(() =>
    apply(state, edit('film', 'move_strip("slide","main",start=5)')),
  ).toThrow()
})

test('rejects unverified capabilities, forged bindings, invalid parameters and ambiguous identities', () => {
  const state = domainFixture()
  for (const source of [
    'other | position(0,0,0)',
    'target | position(0,0,0) | rotate(0,0,0)',
    'target | material("#abcdef",slot=1)',
    'target | unknown()',
  ])
    expect(() => sharedOperation({uid: 'box', source})).toThrow()
  patch(state, 'Actor', {uid: 'box'})
  expect(sharedTargets(state)).toEqual([])
  expect(() => apply(state, edit('box', 'position(1,2,3)'))).toThrow()
})

test('ambiguous legacy dependencies and dangling links close the write path', () => {
  const state = domainFixture()
  const link = (id: string) =>
    encode({
      kind: 'box',
      effects: [
        {
          kind: 'boolean',
          id: 'op1',
          enabled: false,
          operation: 'union',
          source: JSON.stringify(['Box', id]),
          triangles: Array(36).fill(0),
        },
      ],
    })
  objects(state).Wall.modelingDocument = link('gone')
  expect(() => apply(state, edit('box', 'position(1,2,3)'))).toThrow()
  state.sheetsById.Scene.staticOverrides.byObject.Wall.modelingDocument =
    link('box')
  patch(state, 'Wall', {procedural: {schema: 1}})
  expect(() => apply(state, edit('box', 'delete()'))).toThrow()
  expect(() => apply(state, edit('box', 'position(1,2,3)'))).toThrow()
})

test.each(['mesh', 'pose', 'action'])(
  '%s leases serialize shared references and let independent owners commit together',
  (kind) => {
    for (const shared of [true, false]) {
      const state = domainFixture()
      const props = objects(state)
      const entries = JSON.parse(String(props.Placements.list))
      const first =
        kind === 'mesh' ? 'Panel' : kind === 'pose' ? 'Actor' : 'Film'
      const second = first + 'Other'
      const source = entries.find((entry: {key: string}) => entry.key === first)
      const other = {...source, key: second, uid: 'other'}
      props[second] = {...props[first]}
      if (kind === 'mesh')
        other.procedural = {
          schema: 1,
          uid: 'other',
          resourceId: shared ? 'panels' : 'independent',
        }
      if (kind === 'pose') {
        source.skeletonId = 'body'
        other.skeletonId = shared ? 'body' : 'independent'
      }
      if (kind === 'action' && !shared)
        props[second].animationTracks = String(
          props[second].animationTracks,
        ).replaceAll('travel', 'independent')
      entries.push(other)
      props.Placements.list = JSON.stringify(entries)
      const host = createSharedAuthority({
        scene: 's',
        state,
        now: () => 100,
        ttl: 50,
      })
      const reserve = (uid: string) => {
        const actor: SharedActor = {
          id: uid,
          session: uid,
          scene: 's',
          type: 'human',
        }
        const change =
          kind === 'mesh'
            ? {uid, source: extrusion}
            : edit(
                uid,
                kind === 'pose'
                  ? 'fk("Head",[0,0,3,4])'
                  : 'move_strip("slide","main",start=2)',
              )
        const result = host.handle(actor, {
          kind: 'acquire',
          incarnation: host.record().incarnation,
          base: 0,
          intent: {kind: 'edit', edits: [change]},
        })
        if (!result.ok) return result.code
        const {id, fence} = result.lease!
        return () =>
          host.handle(actor, {kind: 'commit', id, fence, requestId: uid})
      }
      const a = reserve(first.toLowerCase())
      const b = reserve('other')
      if (typeof a !== 'function') throw Error(a)
      if (shared) expect(b).toBe('LOCKED')
      else {
        if (typeof b !== 'function') throw Error(b)
        expect(b().ok).toBe(true)
      }
      expect(a().ok).toBe(true)
      expect(host.record().revision).toBe(shared ? 1 : 2)
      const final = objects(host.record().state)
      const field =
        kind === 'mesh'
          ? 'modelingDocument'
          : kind === 'pose'
            ? 'pose'
            : 'animationTracks'
      expect(final[first][field]).not.toEqual(props[first][field])
      if (!shared || kind !== 'action')
        expect(final[second][field]).not.toEqual(props[second][field])
    }
  },
)

test('cross-document action updates every reference and rejects absent scope or divergent data', () => {
  const state = domainFixture()
  objects(state).Actor.animationTracks = objects(state).Film.animationTracks
  expect(() =>
    apply(state, edit('film', 'action_move("position",1,0.5,strip="slide")')),
  ).toThrow('scope')
  const command = edit(
    'film',
    'action_move("position",1,0.5,strip="slide",scope="all")',
  )
  const result = apply(state, command)
  expect(result.writes).toEqual(
    expect.arrayContaining([
      'action:travel',
      'clip:["actor","slide"]',
      'clip:["film","slide"]',
    ]),
  )
  const restored = objects(JSON.parse(JSON.stringify(result.state)))
  expect(restored.Actor.animationTracks).toBe(restored.Film.animationTracks)
  expect(
    animation(restored.Actor.animationTracks)?.actions?.[0]?.channels[0]
      ?.keys[1]?.timeMs,
  ).toBe(500)
  const divergent = animation(objects(state).Actor.animationTracks)!
  const action = divergent.actions![0]!
  action.channels = action.channels.map((channel) =>
    channel.kind === 'position'
      ? {
          ...channel,
          keys: channel.keys.map((key) =>
            key.id === 'destination' ? {...key, timeMs: 900} : key,
          ),
        }
      : channel,
  )
  objects(state).Actor.animationTracks = JSON.stringify(divergent)
  expect(() => apply(state, command)).toThrow('共享动作内容不一致')
  const invalid = domainFixture()
  patch(invalid, 'Actor', {uid: undefined, skeletonId: 'shared'})
  expect(() =>
    apply(invalid, edit('film', 'move_strip("slide","main",start=2)')),
  ).toThrow()
})

test('material resets are scoped to scalar fields and preserve unrelated slot bindings', () => {
  const state = domainFixture()
  objects(state).Box.materialOverrides = {
    body_tbs0x9: {color: '#102030', roughness: 0.3, mapBlobId: 'map'},
  }
  const result = apply(
    state,
    edit('box', 'material("#112233",roughness=0.7,metalness=0.8)'),
  )
  expect(apply(result.state, ...result.inverse!).state).toStrictEqual(state)
  for (const clear of [
    '["mapBlobId"]',
    '["__proto__"]',
    '["roughness","roughness"]',
    '["color"]',
    '["slot"]',
    '["roughness"]',
  ]) {
    expect(() =>
      apply(
        state,
        edit('box', 'material("#112233",roughness=0.1,clear=' + clear + ')'),
      ),
    ).toThrow()
  }
  patch(state, 'Box', {materialId: 'paint'})
  patch(state, 'Lamp', {materialId: 'paint'})
  expect(
    apply(state, edit('box', 'material("#abcdef")')).inverse,
  ).toBeUndefined()
})

test('undo preserves sparse transform channels, including inherited nonzero positions', () => {
  const state = domainFixture()
  objects(state).Box.rotation = {y: 0.5}
  const updated = apply(
    state,
    edit('lamp', 'position(2,4,0)'),
    edit('box', 'rotate(1,2,3)'),
    edit('lamp', 'scale(2,3,4)'),
  )
  expect(apply(updated.state, ...updated.inverse!).state).toStrictEqual(state)
  expect(() =>
    apply(state, edit('lamp', 'position(9,0,0,inherit="x")')),
  ).toThrow()
  expect(() =>
    apply(state, edit('lamp', 'scale(1,1,1,inherit="zz")')),
  ).toThrow()
})

test('modeling dimensions coexist with transform curves and validate geometry before commit', async () => {
  const bus = createLocalEditBus({
    scene: 'dimensions',
    state: domainFixture(),
    actorId: 'alice',
  })
  const dimension = (value: number) =>
    edit(
      'box',
      'modeling_key("add_key","modelingParams.width","width",1,' + value + ')',
    )
  const axis = edit('box', 'transform_key("add_key","position.x","x",2,7)')
  for (const command of [
    dimension(0),
    dimension(10001),
    edit(
      'panel',
      'modeling_key("add_key","modelingParams.height","height",1,3)',
    ),
  ]) {
    expect(await bus.submit([command], 0)).toMatchObject({ok: false})
  }
  expect(await bus.submit([dimension(5), axis], 0)).toMatchObject({ok: true})
  const change = edit(
    'box',
    'modeling_key("key","modelingParams.width","width",6)',
  )
  expect(await bus.submit([change], 1)).toMatchObject({ok: true})
  const clear = edit(
    'box',
    'modeling_key("make_static","modelingParams.width",6)',
  )
  expect(await bus.submit([clear], 2)).toMatchObject({ok: true})
  const scene = readScene(bus.snapshot().state)
  expect(scene.objects.Box.modelingParams).toMatchObject({width: 6})
  expect(scene.tracks.Box).toMatchObject({
    trackIdByPropPath: {'["position","x"]': 'curve-position.x'},
  })
  expect(
    (scene.tracks.Box as {trackIdByPropPath: object}).trackIdByPropPath,
  ).not.toHaveProperty('["modelingParams","width"]')
})

test('shared modifier edits resolve cutters on the host and preserve disabled copies', () => {
  const state = apply(
    domainFixture(),
    edit('lamp', 'position(0.35,0.2,0.1)'),
  ).state
  const create = {
    op: 'boolean',
    id: 'op1',
    operation: 'difference',
    operand: 'lamp',
    linked: false,
  }
  const change = {
    op: 'setBooleanOperand',
    id: 'op1',
    operand: 'lamp',
    linked: true,
  }
  const copy = {op: 'duplicateModifier', id: 'op1', newId: 'op2'}
  const run = (ops: unknown[]) => apply(state, edit('box', batch(ops)))
  const result = run([create, change, copy, {op: 'freeze', id: 'op1'}])
  expect(result.reads).toContain('mesh:embedded:lamp')
  const effects = decode(String(objects(result.state).Box.modelingDocument))!
    .effects!
  expect(effects[0]).not.toHaveProperty('source')
  expect(effects[1]).toMatchObject({
    id: 'op2',
    enabled: false,
    source: '["Lamp","lamp"]',
  })
  const linked = run([{...create, linked: true}]).state
  expect(() =>
    apply(linked, edit('box', batch([{...create, id: 'op2'}]))),
  ).toThrow()
  expect(() =>
    apply(linked, edit('box', batch([{...change, linked: false}]))),
  ).not.toThrow()
  expect(() => run([create, {...change, triangles: []}])).toThrow()
  expect(() => run([create, {...copy, newId: 'op1'}])).toThrow()
  expect(() => run([create, {...change, operand: 'box'}])).toThrow()
})
