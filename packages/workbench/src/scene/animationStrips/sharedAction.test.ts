import {bindEdit} from '../agent/editCommands'
import {applySharedEdits} from '../collaboration/domain'
import {domainFixture} from '../collaboration/domainFixture'
import {animation} from '../collaboration/domainAnimation'
import {readScene} from '../collaboration/domainScene'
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

test('unsupported component curves never become a lossy shared value edit', () => {
  const before = read(domainFixture())
  expect(() =>
    sharedActionEdits(object, before, {
      stripId: 'slide',
      scope: 'strip',
      channels: [
        {
          kind: 'position',
          keys: [
            {
              id: 'origin',
              timeMs: 0,
              value: {x: 0, y: 0, z: 0},
              componentCurves: {'position.x': {interpolation: 'hold'}},
            },
          ],
        },
      ],
    }),
  ).toThrow(/Component curves/)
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
