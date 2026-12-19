import {bindEdit} from '../agent/editCommands'
import {createLocalEditBus} from './editBus'
import {applySharedEdits} from './domain'
import {domainFixture} from './domainFixture'
import type {SharedResult} from './shared'

function settings() {
  return {scene: 'p41-action-history', actorId: 'alice'}
}

test('action key add, update, move and delete are reversible across reopen', async () => {
  const state = domainFixture()
  const original = JSON.parse(JSON.stringify(state))
  const bus = createLocalEditBus({...settings(), state})
  const edits = [
    bindEdit('film', {
      operation: 'action_key',
      args: ['position', 0.5, [2, 0, 0]],
      options: {strip: 'slide', keyId: 'middle'},
    }),
    bindEdit('film', {
      operation: 'action_key',
      args: ['position', 0, [1, 0, 0]],
      options: {
        strip: 'slide',
        interpolation: 'bezier',
        handles: [0.2, 0.1, 0.8, 0.9],
        componentCurves: JSON.stringify({
          'position.x': {interpolation: 'hold'},
        }),
      },
    }),
    bindEdit('film', {
      operation: 'action_move',
      args: ['position', 0.5, 0.75],
      options: {strip: 'slide'},
    }),
    bindEdit('film', {
      operation: 'action_delete',
      args: ['position', 1],
      options: {strip: 'slide'},
    }),
  ]
  const committed = await bus.submit(edits, 0)
  if (!committed.ok) throw new Error(JSON.stringify(committed))
  expect(committed).toMatchObject({
    ok: true,
    receipt: {reversible: true},
  })
  const after = JSON.parse(JSON.stringify(bus.snapshot().state))
  expect(after).not.toEqual(original)

  const reopened = createLocalEditBus({
    ...settings(),
    state: undefined,
    restore: JSON.parse(JSON.stringify(bus.record())),
  })
  expect(await reopened.undo()).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toStrictEqual(original)
  expect(await reopened.redo()).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toStrictEqual(after)
  expect(await reopened.undo()).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toStrictEqual(original)
})

test('action delete restoring the last channel key recreates the channel on undo', async () => {
  const state = domainFixture()
  const original = JSON.parse(JSON.stringify(state))
  const bus = createLocalEditBus({...settings(), state})
  const deleted = bindEdit('film', {
    operation: 'action_delete',
    args: ['position', 0],
    options: {strip: 'slide'},
  })
  const result = await bus.submit([deleted], 0)
  expect(result).toMatchObject({ok: true, receipt: {reversible: true}})
  const removed = JSON.parse(JSON.stringify(bus.snapshot().state))
  const doc = JSON.parse(
    String(
      (
        removed as {
          sheetsById: {
            Scene: {
              staticOverrides: {
                byObject: Record<string, Record<string, unknown>>
              }
            }
          }
        }
      ).sheetsById.Scene.staticOverrides.byObject.Film!.animationTracks,
    ),
  ) as {
    actions: Array<{
      channels: Array<{keys: Array<{id: string; timeMs: number}>}>
    }>
  }
  expect(doc.actions[0]!.channels[0]!.keys.map((key) => key.id)).toEqual([
    'destination',
  ])
  expect(await bus.undo()).toMatchObject({ok: true})
  expect(bus.snapshot().state).toStrictEqual(original)
  expect(await bus.redo()).toMatchObject({ok: true})
  expect(bus.snapshot().state).toStrictEqual(removed)
})

test('action fork isolates a shared strip and reverses to the shared action', async () => {
  const state = domainFixture()
  const film = (
    state as unknown as {
      sheetsById: {
        Scene: {staticOverrides: {byObject: {Film: {animationTracks: string}}}}
      }
    }
  ).sheetsById.Scene.staticOverrides.byObject.Film
  const doc = JSON.parse(film.animationTracks) as {
    version: 2
    tracks: Array<{
      id: string
      kind: string
      strips: Array<Record<string, unknown>>
    }>
    actions: Array<Record<string, unknown>>
  }
  doc.tracks.push({
    id: 'copy-track',
    kind: 'object',
    strips: [
      {
        ...doc.tracks[0]!.strips[0],
        id: 'slide-copy',
        startMs: 2000,
      },
    ],
  })
  film.animationTracks = JSON.stringify(doc)
  const original = JSON.parse(JSON.stringify(state))
  const bus = createLocalEditBus({...settings(), state})
  const fork = bindEdit('film', {
    operation: 'action_fork',
    args: ['refined'],
    options: {strip: 'slide'},
  })
  const edit = bindEdit('film', {
    operation: 'action_key',
    args: ['position', 0.5, [3, 4, 5]],
    options: {strip: 'slide', keyId: 'refined-key'},
  })
  const isolated = applySharedEdits(state, [fork])
  expect(isolated.writes).toContain('action:refined')
  const forked = await bus.submit([fork, edit], 0)
  if (!forked.ok) throw new Error(JSON.stringify(forked))
  expect(forked).toMatchObject({
    ok: true,
    receipt: {reversible: true},
  })
  const after = JSON.parse(JSON.stringify(bus.snapshot().state))
  const changed = JSON.parse(film.animationTracks) as typeof doc
  const changedFilm = (
    after as unknown as {
      sheetsById: {
        Scene: {staticOverrides: {byObject: {Film: {animationTracks: string}}}}
      }
    }
  ).sheetsById.Scene.staticOverrides.byObject.Film
  const next = JSON.parse(changedFilm.animationTracks) as typeof doc
  expect(next.tracks[0]!.strips[0]!.actionId).toBe('refined')
  expect(next.tracks[1]!.strips[0]!.actionId).toBe('travel')
  expect(next.actions.find((action) => action.id === 'travel')).toEqual(
    changed.actions.find((action) => action.id === 'travel'),
  )
  expect(
    (
      next.actions.find((action) => action.id === 'refined') as {
        channels: Array<{keys: Array<{id: string}>}>
      }
    ).channels[0]!.keys.map((key) => key.id),
  ).toContain('refined-key')

  expect(await bus.undo()).toMatchObject({ok: true})
  expect(bus.snapshot().state).toStrictEqual(original)
  expect(await bus.redo()).toMatchObject({ok: true})
  expect(bus.snapshot().state).toStrictEqual(after)
})

test('invalid action fork targets and inverse payloads do not leak state', async () => {
  const state = domainFixture()
  const film = (
    state as unknown as {
      sheetsById: {
        Scene: {staticOverrides: {byObject: {Film: {animationTracks: string}}}}
      }
    }
  ).sheetsById.Scene.staticOverrides.byObject.Film
  const doc = JSON.parse(film.animationTracks) as {
    version: 2
    actions: Array<{id: string; channels: unknown[]}>
  }
  doc.actions.push({
    id: 'spare',
    channels: JSON.parse(JSON.stringify(doc.actions[0]!.channels)),
  })
  film.animationTracks = JSON.stringify(doc)
  const bus = createLocalEditBus({...settings(), state})
  const original = JSON.parse(JSON.stringify(bus.snapshot().state))
  for (const target of ['travel', 'spare']) {
    const result: SharedResult = await bus.submit(
      [
        bindEdit('film', {
          operation: 'action_fork',
          args: [target],
          options: {strip: 'slide'},
        }),
      ],
      0,
    )
    expect(result).toMatchObject({ok: false, code: 'INVALID'})
  }
  expect(bus.snapshot().state).toStrictEqual(state)
  expect(bus.snapshot().state).toStrictEqual(original)
})
