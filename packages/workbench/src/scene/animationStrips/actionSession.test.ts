import {registerStudio} from '@dreamerbird/workbench/registration'
registerStudio()
import theatre, {
  getCoreTicker,
  getProject,
  onChange,
  val,
} from '@dreamerbird/core'
import {globals} from '@dreamerbird/workbench/integration-tests/sceneCoreFixtures'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import {animationTracksProp} from './storage'
import {editableActionFor, inlineObjectActionId} from './model'
import {createStripActionSession, readActionStrip} from './actionSession'

void theatre.init({workbench: true, usePersistentStorage: false})

async function open(name: string) {
  const project = getProject(name, {
    state: {
      definitionVersion: globals.currentProjectStateDefinitionVersion,
      revisionHistory: [],
      sheetsById: {},
    },
  })
  await project.ready
  const actor = project.sheet('Scene').object('Actor', {
    animationTracks: animationTracksProp,
  })
  actor.initialValue = {
    animationTracks: JSON.stringify({
      version: 2,
      tracks: [
        {
          id: 'track',
          kind: 'object',
          strips: [0, 1000].map((startMs, index) => ({
            id: 'strip-' + index,
            assetId: inlineObjectActionId,
            startMs,
            sourceInMs: 0,
            sourceOutMs: index ? 500 : 1000,
            sourceDurationMs: index ? 500 : 1000,
            objectChannels: ['position'],
            actionId: 'shared',
          })),
        },
      ],
      actions: [
        {
          id: 'shared',
          channels: [
            {
              kind: 'position',
              keys: [{id: 'key', timeMs: 0, value: {x: 1, y: 0, z: 0}}],
            },
          ],
        },
      ],
    }),
  }
  const release = onChange(actor.props.animationTracks, () => {})
  const studio = getWorkbench()
  const onClose = jest.fn()
  const session = createStripActionSession({
    object: actor,
    found: readActionStrip(actor, 'strip-0')!,
    skeletalSource: undefined,
    canApply: () => true,
    live: {history: (direction) => studio[direction]()},
    onClose,
  })
  release()
  const read = () => val(actor.props.animationTracks)
  const action = (index = 0) => {
    const {strip, document} = readActionStrip(actor, 'strip-' + index)!
    return editableActionFor(document, strip)!
  }
  return {actor, studio, session, read, action, onClose}
}

const tick = () => getCoreTicker().tick()

test('live edits detach once, follow project history and retain only recorded changes on exit', async () => {
  const {studio, session, read, action, onClose} = await open('live-strip')
  const before = read()
  expect(session.getSnapshot().scope).toBe('strip')
  session.seek(200)
  session.setObjectPreview('position', {x: 2, y: 0, z: 0})
  session.setObjectPreview('position', {x: 3, y: 0, z: 0})
  expect(read()).toBe(before)
  expect(session.recordKey({kind: 'position'})).toBe(true)
  tick()
  const first = read()
  const id = action().id
  expect(id).not.toBe('shared')
  expect(action(1).channels[0]!.keys).toHaveLength(1)
  expect(session.canApplyToAll).toBe(false)
  expect(session.getSnapshot()).toMatchObject({
    status: 'open',
    isDirty: false,
    canUndo: true,
    channels: action().channels,
  })
  expect(session.moveKeys(200)).toBe(true)
  tick()
  expect(action().id).toBe(id)
  const second = read()
  expect(second).not.toEqual(first)
  expect(session.undo()).toBe(true)
  tick()
  expect(read()).toEqual(first)
  expect(session.getSnapshot()).toMatchObject({canRedo: true, localTimeMs: 200})
  studio.undo()
  tick()
  expect(read()).toEqual(before)
  expect(session.canApplyToAll).toBe(true)
  expect(session.getSnapshot()).toMatchObject({
    canUndo: false,
    channels: action().channels,
  })
  expect(session.redo()).toBe(true)
  tick()
  expect(read()).toEqual(first)
  studio.redo()
  tick()
  expect(read()).toEqual(second)
  expect(session.getSnapshot()).toMatchObject({
    canRedo: false,
    channels: action().channels,
  })
  session.setObjectPreview('position', {x: 4, y: 0, z: 0})
  expect(session.exit()).toBe(true)
  expect(onClose).toHaveBeenCalledTimes(1)
  expect(read()).toEqual(second)
  studio.undo()
  tick()
  expect(read()).toEqual(first)
  expect(session.getSnapshot().status).toBe('applied')
})

test('all references must support a live edit, and a rejected edit never enters history', async () => {
  const {session, action, read} = await open('live-shared')
  const initial = read()
  expect(session.setScope('all')).toBe(true)
  session.seek(750)
  expect(session.recordKey({kind: 'position'})).toBe(false)
  expect(session.getSnapshot()).toMatchObject({
    canUndo: false,
    commitFailed: true,
  })
  expect(read()).toBe(initial)
  session.seek(250)
  expect(session.recordKey({kind: 'position'})).toBe(true)
  tick()
  expect(action().id).toBe('shared')
  expect(action(1).channels[0]!.keys).toHaveLength(2)
  expect(session.getSnapshot()).toMatchObject({
    scope: 'all',
    commitFailed: false,
  })
  expect(session.undo()).toBe(true)
  tick()
  expect(read()).toEqual(initial)
  session.exit()
})

test('consecutive edits and coalesced undo keep the redo branch, including repeated values', async () => {
  const {session, studio, read} = await open('live-consecutive')
  const initial = read()
  expect(session.setScope('all')).toBe(true)
  for (const x of [2, 1, 3]) {
    session.setObjectPreview('position', {x, y: 0, z: 0})
    expect(session.recordKey({kind: 'position'})).toBe(true)
  }
  tick()
  const final = read()
  studio.undo()
  studio.undo()
  tick()
  expect(session.getSnapshot().values.object.position?.x).toBe(2)
  expect(session.redo()).toBe(true)
  expect(read()).toBe(initial)
  expect(session.redo()).toBe(true)
  expect(read()).toBe(final)
  expect(session.getSnapshot().canRedo).toBe(false)
  session.exit()
})

test('connected action drafts never write local tracks and submit only at the captured revision', async () => {
  const {actor, session, read} = await open('shared-action')
  session.exit()
  const before = read()
  let revision = 2
  const submit = jest
    .fn(async () => true)
    .mockResolvedValueOnce(false)
    .mockRejectedValueOnce(new Error('offline'))
  const closed = jest.fn()
  const draft = createStripActionSession({
    object: actor,
    found: readActionStrip(actor, 'strip-0')!,
    skeletalSource: undefined,
    shared: {
      base: 2,
      editor: {
        ready: () => true,
        revision: () => revision,
        accepts: () => true,
        subscribe: () => () => {},
        ikPoints: () => undefined,
        submit,
      },
    },
    canApply: () => true,
    onClose: closed,
  })
  draft.seek(200)
  draft.setObjectPreview('position', {x: 3, y: 2, z: 1})
  expect(draft.recordKey({kind: 'position'})).toBe(true)
  expect(read()).toBe(before)
  expect(() => draft.apply('strip')).toThrow()
  revision++
  expect(() => draft.apply('all')).toThrow()
  expect(submit).not.toHaveBeenCalled()
  revision = 2
  const channels = draft.getSnapshot().channels
  for (let i = 0; i < 2; i++) {
    expect(draft.apply('all')).toBe(true)
    expect(draft.getSnapshot()).toMatchObject({
      status: 'open',
      submitting: true,
    })
    expect(draft.apply('all')).toBe(false)
    expect(draft.cancel()).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(draft.getSnapshot()).toMatchObject({
      status: 'open',
      commitFailed: true,
      isDirty: true,
      channels,
      submitting: false,
    })
    expect(closed).not.toHaveBeenCalled()
  }
  expect(draft.apply('all')).toBe(true)
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(draft.getSnapshot()).toMatchObject({
    status: 'applied',
    submitting: false,
    commitFailed: false,
  })
  expect(closed).toHaveBeenCalledTimes(1)
  expect(submit).toHaveBeenCalledTimes(3)
  expect(submit).toHaveBeenCalledWith(
    [
      {
        object: actor,
        operation: 'action_key',
        args: ['position', 0.2, [3, 2, 1]],
        options: expect.objectContaining({
          scope: 'all',
          strip: 'strip-0',
          keyId: expect.any(String),
        }),
      },
    ],
    2,
  )
  expect(read()).toBe(before)
})
