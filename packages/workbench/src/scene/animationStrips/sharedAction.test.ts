import {sampleActionEditorChannels} from '../actionEditor/keys'
import {bindEdit} from '../agent/editCommands'
import {applySharedEdits} from '../collaboration/domain'
import {domainFixture} from '../collaboration/domainFixture'
import {animation} from '../collaboration/domainAnimation'
import {readScene} from '../collaboration/domainScene'
import {createLocalEditBus} from '../collaboration/editBus'
import {sharedActionEdits} from './sharedAction'
import type {AnimationTracksObject} from './storage'

const object = {} as AnimationTracksObject
const read = (state: unknown) =>
  animation(readScene(state).objects.Film.animationTracks)!.actions![0].channels

test('apply stages identity-preserving move, delete, curve and insert as a single domain batch', () => {
  const state = domainFixture()
  const before = read(state)
  const channels = [
    {
      kind: 'position' as const,
      keys: [
        {
          id: 'destination',
          timeMs: 300,
          value: {x: 7, y: 8, z: 9},
          interpolation: 'hold' as const,
        },
        {id: 'inserted', timeMs: 900, value: {x: 2, y: 3, z: 4}},
      ],
    },
  ]
  const edits = sharedActionEdits(object, before, {
    stripId: 'slide',
    scope: 'strip',
    channels,
  })
  expect(edits.map((edit) => edit.operation)).toEqual([
    'action_delete',
    'action_move',
    'action_key',
    'action_key',
  ])
  const after = applySharedEdits(
    state,
    edits.map((edit) => bindEdit('film', edit)),
  )
  expect(read(after.state)).toEqual(channels)
  expect(read(state)).toEqual(before)
})

test('component-only edits preserve other axes, survive reload and can be cleared', () => {
  const state = domainFixture()
  const before = read(state)
  const componentCurves = {
    'position.x': {interpolation: 'hold'},
    'position.y': {interpolation: 'bezier', handles: [0.25, 2, 0.75, 2]},
  } as const
  const channels = [
    {
      kind: 'position' as const,
      keys: [
        {id: 'origin', timeMs: 0, value: {x: 0, y: 0, z: 0}, componentCurves},
        {id: 'destination', timeMs: 1000, value: {x: 1, y: 0, z: 0}},
      ],
    },
  ]
  const edits = sharedActionEdits(object, before, {
    stripId: 'slide',
    scope: 'strip',
    channels,
  })
  expect(edits).toHaveLength(1)
  const result = applySharedEdits(
    state,
    edits.map((edit) => bindEdit('film', edit)),
  )
  const loaded = read(JSON.parse(JSON.stringify(result.state)))
  expect(loaded).toEqual(channels)
  const value = sampleActionEditorChannels(loaded, 500).object.position!
  expect(value.x).toBe(0)
  expect(value.y).toBeGreaterThan(0)
  const legacy = bindEdit('film', {
    operation: 'action_key',
    args: ['position', 0, [0, 0, 1]],
    options: {strip: 'slide'},
  })
  const changed = applySharedEdits(result.state, [legacy])
  expect(read(changed.state)[0].keys[0].componentCurves).toEqual(
    componentCurves,
  )
  const clear = sharedActionEdits(object, loaded, {
    stripId: 'slide',
    scope: 'strip',
    channels: before,
  })
  expect(clear[0].options?.componentCurves).toBe('{}')
  expect(
    read(
      applySharedEdits(
        result.state,
        clear.map((edit) => bindEdit('film', edit)),
      ).state,
    ),
  ).toEqual(before)
})

test.each([
  'bad-json',
  'null',
  '[]',
  '{"scale.x":{"interpolation":"linear"}}',
  '{"position.x":{"interpolation":"bezier"}}',
  '{"position.x":{"interpolation":"bezier","handles":[-1,0,1,0]}}',
  '{"position.x":{"interpolation":"hold","extra":1}}',
])('rejects invalid component curves %s', (componentCurves) => {
  expect(() =>
    bindEdit('film', {
      operation: 'action_key',
      args: ['position', 0, [0, 0, 0]],
      options: {strip: 'slide', componentCurves},
    }),
  ).toThrow()
})

test.each([0, 350])(
  'replace all keys without temporarily dropping the last channel at %d ms',
  (timeMs) => {
    const state = domainFixture()
    const channels = [
      {
        kind: 'position' as const,
        keys: [{id: 'new', timeMs, value: {x: 4, y: 3, z: 2}}],
      },
    ]
    const edits = sharedActionEdits(object, read(state), {
      stripId: 'slide',
      scope: 'strip',
      channels,
    })
    expect(edits[0].operation).toBe('action_key')
    const result = applySharedEdits(
      state,
      edits.map((edit) => bindEdit('film', edit)),
    )
    expect(read(result.state)).toEqual(channels)
    const next = [
      {
        kind: 'position' as const,
        keys: [{id: 'final', timeMs, value: {x: 1, y: 2, z: 3}}],
      },
    ]
    const replacement = sharedActionEdits(object, channels, {
      stripId: 'slide',
      scope: 'strip',
      channels: next,
    })
    expect(replacement).toHaveLength(1)
    expect(replacement[0].options).toMatchObject({
      keyId: 'final',
      replaces: 'new',
    })
    expect(
      read(
        applySharedEdits(
          result.state,
          replacement.map((edit) => bindEdit('film', edit)),
        ).state,
      ),
    ).toEqual(next)
  },
)

test.each([
  {keyId: 'new', replaces: 'missing'},
  {keyId: 'destination', replaces: 'origin'},
  {keyId: 'origin', replaces: 'origin'},
  {keyId: 'new', replaces: 'destination'},
  {replaces: 'origin'},
  {keyId: 'new'},
])(
  'replacement checks the exact previous identity, time and unique new ID %j',
  (options) => {
    const state = domainFixture()
    expect(() =>
      applySharedEdits(state, [
        bindEdit('film', {
          operation: 'action_key',
          args: ['position', 0, [1, 2, 3]],
          options: {strip: 'slide', ...options},
        }),
      ]),
    ).toThrow()
    expect(read(state)[0].keys.map((k) => k.id)).toEqual([
      'origin',
      'destination',
    ])
  },
)

test('dense key removal submits one reversible action edit transaction', async () => {
  const state = domainFixture()
  const film = state.sheetsById.Scene.staticOverrides.byObject.Film
  const doc = animation(film.animationTracks)!
  const keys = Array.from({length: 149}, (_, i) => ({
    id: String(i),
    timeMs: i * 5,
    value: {x: i, y: 0, z: 0},
  }))
  const original = [{kind: 'position' as const, keys}]
  doc.actions![0].channels = original
  film.animationTracks = JSON.stringify(doc)
  const channels = [{kind: 'position' as const, keys: [keys[0], keys[148]]}]
  const edits = sharedActionEdits(object, original, {
    stripId: 'slide',
    scope: 'strip',
    channels,
  })
  expect(edits).toHaveLength(147)
  const bus = createLocalEditBus({
    scene: 'dense-action',
    actorId: 'alice',
    state,
  })
  expect(
    await bus.submit(
      edits.map((edit) => bindEdit('film', edit)),
      0,
    ),
  ).toMatchObject({ok: true, receipt: {revision: 1, reversible: true}})
  expect(read(bus.snapshot().state)).toEqual(channels)
  expect(await bus.undo()).toMatchObject({ok: true})
  expect(read(bus.snapshot().state)).toEqual(original)
  expect(await bus.redo()).toMatchObject({ok: true})
  expect(read(bus.snapshot().state)).toEqual(channels)
})
