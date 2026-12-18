import {createSharedAuthority} from './authority'
import {domainFixture} from './domainFixture'
import {createLocalEditBus} from './editBus'
import type {SharedActor, SharedEdit} from './shared'

const scene = 'sequence'
const settings = {scene, actorId: 'alice'}
const edit = (uid: string, source: string): SharedEdit => ({
  uid,
  source: 'target | ' + source,
})
const move = edit('box', 'transform_key("move_key","position.x","b",3)')
const remove = edit('box', 'transform_key("delete_key","position.x","a")')
const paste = edit(
  'box',
  'transform_key("paste_key","position.x","copy",5,4,"hold",[0.2,0,0.8,1],false)',
)

function fixture(extra = {}) {
  const state = domainFixture()
  const {
    sequence,
    staticOverrides: {byObject},
  } = state.sheetsById.Scene
  byObject.Cameras = {list: JSON.stringify([{cameraKey: 'Shot'}])}
  byObject.Shot = {fov: 50}
  byObject.Paths = {
    list: JSON.stringify([{pathKey: 'Rail', characterPathId: 'rail'}]),
  }
  byObject.Rail = {
    progress: 0.5,
    points: JSON.stringify(
      [0, 1, 2].map((x) => ({key: 'P' + x, position: {x, y: 0, z: 0}})),
    ),
  }
  function track(prop: string, value: number) {
    const frame = (id: string, position: number) => ({
      id,
      position,
      value,
      handles: [0.2, -1, 0.8, 2],
      type: 'hold',
      connectedRight: false,
    })
    return {
      trackIdByPropPath: {[JSON.stringify(prop.split('.'))]: 'original'},
      trackData: {
        original: {
          type: 'BasicKeyframedTrack',
          keyframes: {
            byId: {a: {...frame('a', 1), ...extra}, b: frame('b', 2)},
            allIds: {a: true, b: true},
          },
        },
      },
    }
  }
  Object.assign(sequence.tracksByObject, {
    Box: track('position.x', 4),
    Rail: track('progress', 0.5),
    Shot: track('fov', 50),
  })
  return state
}

test.each([
  {
    name: 'overlapping move and value batch',
    edits: [
      move,
      edit('path:Rail', 'path("move_key","progress","a",4)'),
      edit('box', 'transform_key("move_key","position.x","a",2)'),
      edit('camera:Shot', 'camera("key","fov","b",70)'),
      edit('camera:Shot', 'camera("curve","fov","a","bezier",[0,0,1,1])'),
    ],
  },
  {
    name: 'paste batch',
    edits: [
      paste,
      edit(
        'camera:Shot',
        'camera("paste_key","fov","copy",5,60,"hold",[0.2,0,0.8,1],false)',
      ),
    ],
  },
  {name: 'delete on a surviving custom track', edits: [remove]},
])('undo and redo $name across reopen', async ({edits}) => {
  const state = fixture()
  const bus = createLocalEditBus({...settings, state})
  expect(await bus.submit(edits, 0)).toMatchObject({
    ok: true,
    receipt: {reversible: true},
  })
  const after = bus.snapshot().state
  expect(after).not.toEqual(state)
  const reopened = createLocalEditBus({
    ...settings,
    state: undefined,
    restore: JSON.parse(JSON.stringify(bus.record())),
  })
  expect(await reopened.undo()).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toStrictEqual(state)
  expect(await reopened.redo()).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toStrictEqual(after)
})

test.each([
  {name: 'extra metadata', extra: {label: 'custom'}, edits: [remove]},
  {name: 'implicit interpolation', extra: {type: undefined}, edits: [remove]},
  {
    name: 'unsupported handles',
    extra: {handles: [2, 0, 1, 1]},
    edits: [remove],
  },
  {
    name: 'whole track',
    extra: {},
    edits: [
      remove,
      edit('box', 'transform_key("delete_key","position.x","b")'),
    ],
  },
])('deleting $name is a history boundary', async ({extra, edits}) => {
  const bus = createLocalEditBus({...settings, state: fixture(extra)})
  expect(await bus.submit([move], 0)).toMatchObject({ok: true})
  expect(await bus.submit(edits, 1)).toMatchObject({
    ok: true,
    receipt: {reversible: false},
  })
  expect(await bus.undo()).toMatchObject({ok: false, code: 'BOUNDARY'})
})

test('a peer edit to the same track blocks undo without changing state', () => {
  const host = createSharedAuthority({
    scene,
    state: fixture(),
    now: () => 10,
    ttl: 50,
  })
  const alice: SharedActor = {scene, id: 'alice', session: 'a', type: 'human'}
  const bob: SharedActor = {scene, id: 'bob', session: 'b', type: 'human'}
  const acquire = (actor: SharedActor, command?: SharedEdit) =>
    host.handle(actor, {
      kind: 'acquire',
      incarnation: host.record().incarnation,
      base: host.record().revision,
      intent: command ? {kind: 'edit', edits: [command]} : {kind: 'undo'},
    })
  function commit(actor: SharedActor, command: SharedEdit) {
    const result = acquire(actor, command)
    if (!result.ok || !result.lease) throw Error(JSON.stringify(result))
    const {id, fence} = result.lease
    expect(
      host.handle(actor, {kind: 'commit', id, fence, requestId: actor.id}),
    ).toMatchObject({ok: true})
  }
  commit(alice, move)
  expect(acquire({...alice, canEdit: false})).toMatchObject({
    ok: false,
    code: 'DENIED',
  })
  commit(bob, paste)
  const before = host.record()
  expect(acquire(alice)).toMatchObject({ok: false, code: 'CONFLICT'})
  expect(host.record()).toStrictEqual(before)
})

test('timeline history is conditional and preflight checks the selected track', async () => {
  const bus = createLocalEditBus({...settings, state: fixture()})
  for (const operation of ['transform_key', 'camera', 'path']) {
    expect(bus.describeEdits()).toContainEqual(
      expect.objectContaining({operation, history: 'conditional'}),
    )
  }
  expect(await bus.preflight([remove], 0)).toMatchObject({
    ok: true,
    reversible: true,
  })
  expect(
    await bus.preflight(
      [remove, edit('box', 'transform_key("delete_key","position.x","b")')],
      0,
    ),
  ).toMatchObject({ok: true, reversible: false})
})

test('a last camera key can be restored only for canonical tracks and default frame metadata', async () => {
  const bus = createLocalEditBus({...settings, state: fixture()})
  const command = (source: string) => edit('camera:Shot', source)
  const remove = [command('camera("delete_key","position.x","start")')]
  expect(
    await bus.submit(
      [command('camera("add_key","position.x","start",0,5)')],
      0,
    ),
  ).toMatchObject({ok: true})
  const before = bus.snapshot().state
  expect(await bus.submit(remove, 1)).toMatchObject({
    ok: true,
    receipt: {reversible: true},
  })
  expect(await bus.undo()).toMatchObject({ok: true})
  expect(bus.snapshot().state).toStrictEqual(before)
  expect(
    await bus.submit(
      [command('camera("curve","position.x","start","hold",[0,0,1,1])')],
      3,
    ),
  ).toMatchObject({ok: true})
  expect(await bus.preflight(remove, 4)).toMatchObject({
    ok: true,
    reversible: false,
  })
})
