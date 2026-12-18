import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {
  applySharedEdits,
  configureSharedModeling,
  configureSharedTextures,
} from './domain'
import {domainFixture} from './domainFixture'
import {readScene} from './domainScene'
import {createSharedAuthority} from './authority'
import type {SharedActor} from './shared'

configureSharedModeling(
  new WebAssembly.Instance(
    new WebAssembly.Module(
      readFileSync(join(__dirname, '../modeling/kernel.wasm')),
    ),
  ),
)
const paste = {uid: 'box', source: 'target | paste_object("lamp")'}

test('paste copies resolved static values from the server, preserving placement identity and resource scope', () => {
  const state = domainFixture()
  const {objects} = readScene(state)
  objects.Lamp.position = {y: 1}
  objects.Lamp.modelingParams = {width: 3}
  objects.Box.rotation = {x: 3}
  objects.Lamp.scale = {x: 2}
  objects.Lamp.materialOverrides = {
    body_tbs0x9: {color: '#cc0099', mapBlobId: 'img'},
  }
  expect(() => applySharedEdits(state, [paste])).toThrow()
  const result = applySharedEdits(
    state,
    [paste],
    configureSharedTextures(['img']),
  )
  const index = readScene(result.state)
  expect(index.items.get('box')!.position).toEqual([2, 1, 0])
  expect(index.objects.Box).toEqual({
    ...objects.Lamp,
    position: {x: 2, y: 1, z: 0},
    modelingParams: {width: 3, height: 1, depth: 1},
  })
  expect(index.objects.Placements.list).toBe(objects.Placements.list)
  expect(objects.Box.rotation).toEqual({x: 3})
  expect(result.reads).toEqual(
    expect.arrayContaining([
      'object:lamp',
      'mesh:embedded:lamp',
      'transform:lamp',
      'material:embedded:lamp',
      'texture:img',
    ]),
  )
  expect(result.writes).toEqual(
    expect.arrayContaining([
      'transform:box',
      'mesh:embedded:box',
      'modifiers:embedded:box',
      'material:embedded:box',
      'textureBinding:embedded:box',
    ]),
  )
})

test('rejects linked, locked, animated, incompatible and fabricated sources without any earlier writes', () => {
  for (const source of ['panel', 'box', 'film', 'unknown', 'lamp", "payload']) {
    expect(() =>
      applySharedEdits(domainFixture(), [
        {...paste, source: 'target | paste_object("' + source + '")'},
      ]),
    ).toThrow()
  }
  for (const key of ['Box', 'Lamp']) {
    for (const patch of [
      {locked: true},
      {materialOverrides: {body_tbs0x9: {unknown: 2}}},
      {
        animationTracks:
          readScene(domainFixture()).objects.Film.animationTracks,
      },
    ]) {
      const state = domainFixture()
      Object.assign(readScene(state).objects[key], patch)
      const before = JSON.stringify(state)
      expect(() =>
        applySharedEdits(state, [
          {uid: 'wall', source: 'target | position(1,2,3)'},
          paste,
        ]),
      ).toThrow()
      expect(JSON.stringify(state)).toBe(before)
    }
  }
})

test('a stale clipboard cannot read a newer source or acquire a partial lease', () => {
  const state = domainFixture()
  const host = createSharedAuthority({
    scene: 'paste',
    state,
    now: () => 100,
    ttl: 50,
  })
  const actor: SharedActor = {
    type: 'human',
    scene: 'paste',
    id: 'alice',
    session: 'a',
  }
  const acquire = (edit: typeof paste) =>
    host.handle(actor, {
      kind: 'acquire',
      incarnation: host.record().incarnation,
      base: 0,
      intent: {kind: 'edit', edits: [edit]},
    })
  const result = acquire({uid: 'lamp', source: 'target | position(2,2,2)'})
  if (!result.ok || !result.lease) throw Error('expected lease')
  const {id, fence} = result.lease
  expect(
    host.handle(actor, {kind: 'commit', id, fence, requestId: 'move'}),
  ).toMatchObject({ok: true})
  const before = host.record()
  expect(acquire(paste)).toMatchObject({code: 'CONFLICT'})
  expect(host.record()).toEqual(before)
})
