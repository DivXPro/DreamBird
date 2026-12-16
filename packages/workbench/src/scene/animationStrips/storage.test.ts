import {registerStudio} from '@dreamerbird/workbench/registration'
registerStudio()
import theatre, {getProject, onChange, types as t, val} from '@dreamerbird/core'
import {globals} from '@dreamerbird/workbench/integration-tests/sceneCoreFixtures'
import {getCoreTicker} from '@dreamerbird/core'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import {
  animationTracksProp,
  addAnimationTrack,
  appendAnimationStrip,
  commitAnimationStripEdit,
  commitAnimationStripTiming,
  commitAnimationStripRootMotion,
  commitAnimationTrackBlend,
  commitAnimationStripBlend,
  insertAnimationStrip,
  insertObjectAnimationStrip,
  moveAnimationStripToTrack,
  removeAnimationTrack,
} from './storage'
import {parseAnimationTracks} from './model'

void theatre.init({workbench: true, usePersistentStorage: false})

test('adding and trimming are one undo each and saved strips reopen with their IDs', async () => {
  const project = getProject('animation-strips-save', {
    state: {
      definitionVersion: globals.currentProjectStateDefinitionVersion,
      revisionHistory: [],
      sheetsById: {
        Scene: {
          staticOverrides: {byObject: {}},
          sequence: {
            type: 'PositionalSequence',
            length: 10,
            subUnitsPerUnit: 24,
            tracksByObject: {},
          },
        },
      },
    },
  })
  await project.ready
  const sheet = project.sheet('Scene')
  const actor = sheet.object('Actor', {
    animationTracks: animationTracksProp,
    label: t.string('Actor'),
  })
  const stop = onChange(actor.props.animationTracks, () => {})
  const read = () => val(actor.props.animationTracks)
  appendAnimationStrip(actor, 'walking', 1200, 1000)
  getCoreTicker().tick()
  const added = read()
  const result = parseAnimationTracks(added)
  if (result.kind !== 'tracks') throw new Error('Expected saved strip')
  const strip = result.document.tracks[0]!.strips[0]!
  commitAnimationStripEdit(actor, strip, 'move', 2000, 1200)
  getCoreTicker().tick()
  const moved = read()
  const movedResult = parseAnimationTracks(moved)
  if (movedResult.kind !== 'tracks') throw new Error('Expected moved strip')
  const movedStrip = movedResult.document.tracks[0]!.strips[0]!
  expect(movedStrip).toMatchObject({
    id: strip.id,
    startMs: 2000,
    sourceOutMs: 1200,
  })
  expect(() =>
    commitAnimationStripEdit(actor, strip, 'end', 1800, 1200),
  ).toThrow('changed during the edit')
  expect(read()).toBe(moved)
  commitAnimationStripEdit(actor, movedStrip, 'end', 2800, 1200)
  getCoreTicker().tick()
  const trimmed = read()
  expect(trimmed).not.toBe(moved)
  const studio = getWorkbench()
  studio.undo()
  getCoreTicker().tick()
  expect(read()).toBe(moved)
  studio.undo()
  getCoreTicker().tick()
  expect(read()).toBe(added)
  studio.undo()
  getCoreTicker().tick()
  expect(read()).toBe('')
  for (const expected of [added, moved, trimmed]) {
    studio.redo()
    getCoreTicker().tick()
    expect(read()).toBe(expected)
  }
  const current = {...movedStrip, sourceOutMs: 800}
  expect(() =>
    commitAnimationStripTiming(
      actor,
      current,
      {startMs: 9500, sourceInMs: 100, sourceOutMs: 900},
      1200,
    ),
  ).toThrow('Invalid animation strip range')
  expect(read()).toBe(trimmed)
  commitAnimationStripTiming(
    actor,
    current,
    {startMs: 3000, sourceInMs: 100, sourceOutMs: 900},
    1200,
  )
  getCoreTicker().tick()
  const edited = parseAnimationTracks(read())
  expect(edited).toMatchObject({
    document: {
      tracks: [
        {
          strips: [
            {...current, startMs: 3000, sourceInMs: 100, sourceOutMs: 900},
          ],
        },
      ],
    },
  })
  studio.undo()
  getCoreTicker().tick()
  expect(read()).toBe(trimmed)

  addAnimationTrack(actor)
  getCoreTicker().tick()
  expect(read()).toBe(trimmed)
  const trackId = result.document.tracks[0]!.id
  expect(() =>
    insertAnimationStrip(actor, trackId, 'turn', 1000, {
      startMs: 2500,
      sourceInMs: 0,
      sourceOutMs: 600,
    }),
  ).toThrow(/overlap/)
  expect(read()).toBe(trimmed)
  insertAnimationStrip(actor, trackId, 'turn', 1000, {
    startMs: 2800,
    sourceInMs: 0,
    sourceOutMs: 600,
  })
  getCoreTicker().tick()
  const withBothClips = read()
  expect(JSON.parse(withBothClips).tracks).toHaveLength(1)
  removeAnimationTrack(actor, trackId)
  getCoreTicker().tick()
  expect(read()).toBe('')
  expect(() =>
    insertAnimationStrip(actor, trackId, 'turn', 1000, {
      startMs: 2800,
      sourceInMs: 0,
      sourceOutMs: 600,
    }),
  ).toThrow(/unavailable/)
  studio.undo()
  getCoreTicker().tick()
  expect(read()).toBe(withBothClips)
  const save = studio.publicApi.createContentOfSaveFile(
    project.address.projectId,
  )
  const reopened = getProject('animation-strips-reopened', {state: save})
  await reopened.ready
  const reopenedActor = reopened.sheet('Scene').object('Actor', {
    animationTracks: animationTracksProp,
    label: t.string('Actor'),
  })
  const stopReopened = onChange(reopenedActor.props.animationTracks, () => {})
  expect(val(reopenedActor.props.animationTracks)).toBe(withBothClips)
  stopReopened()
  stop()
})

test('root motion updates are atomic, undoable and reject stale or object strips', async () => {
  const project = getProject('root-motion-storage')
  await project.ready
  const actor = project
    .sheet('Scene')
    .object('Actor', {animationTracks: animationTracksProp})
  const timing = {startMs: 0, sourceInMs: 0, sourceOutMs: 1000}
  insertAnimationStrip(actor, undefined, 'walk', 1000, timing, {
    mode: 'inPlace',
  })
  insertObjectAnimationStrip(actor, undefined, timing, ['position'])
  const read = () => val(actor.props.animationTracks)
  const saved = read()
  const state = parseAnimationTracks(saved)
  if (state.kind !== 'tracks') throw new Error('Missing tracks')
  const strip = state.document.tracks[0]!.strips[0]!
  const transform = state.document.tracks[1]!.strips[0]!
  expect(strip.rootMotion).toEqual({mode: 'inPlace'})
  expect(transform.rootMotion).toBeUndefined()
  const settings = {
    mode: 'apply',
    rootBone: 'Hips',
    horizontal: 'smooth',
    vertical: 'lock',
    rotation: 'extract',
    synchronization: 'speed',
    footPlacement: {
      mode: 'lock',
      surface: 'scene',
      lockSpace: 'surface',
      strength: 0.8,
      maxPelvisOffset: 0.12,
      groundHeight: -0.4,
      blendMs: 50,
    },
  } as const
  expect(() =>
    commitAnimationStripRootMotion(actor, transform, settings),
  ).toThrow()
  expect(read()).toEqual(saved)
  commitAnimationStripRootMotion(actor, strip, settings)
  const updated = read()
  expect(parseAnimationTracks(updated)).toMatchObject({
    kind: 'tracks',
    document: {
      tracks: [{strips: [{rootMotion: settings}]}, state.document.tracks[1]],
    },
  })
  expect(JSON.parse(updated).tracks[0].strips[0]).toEqual({
    ...strip,
    rootMotion: settings,
  })
  expect(() =>
    commitAnimationStripRootMotion(actor, strip, {mode: 'auto'}),
  ).toThrow('changed during the edit')
  getWorkbench().undo()
  getCoreTicker().tick()
  expect(read()).toEqual(saved)
  getWorkbench().redo()
  getCoreTicker().tick()
  expect(read()).toEqual(updated)
})

test('自动选择空闲轨道，跨通道冲突不留下空轨，创建片段与轨道可一次撤销', async () => {
  const project = getProject('automatic-animation-tracks')
  await project.ready
  const actor = project
    .sheet('Scene')
    .object('Actor', {animationTracks: animationTracksProp})
  const read = () => val(actor.props.animationTracks)
  const timing = {startMs: 0, sourceInMs: 0, sourceOutMs: 1000}
  const position = insertObjectAnimationStrip(actor, undefined, timing, [
    'position',
  ])
  const first = read()
  const rotation = insertObjectAnimationStrip(actor, undefined, timing, [
    'quaternion',
  ])
  const both = read()
  getWorkbench().undo()
  getCoreTicker().tick()
  expect(read()).toEqual(first)
  getWorkbench().redo()
  getCoreTicker().tick()
  expect(read()).toEqual(both)
  expect(() =>
    insertObjectAnimationStrip(actor, undefined, timing, ['position']),
  ).toThrow()
  expect(read()).toEqual(both)
  const second = insertObjectAnimationStrip(
    actor,
    undefined,
    {...timing, startMs: 1000},
    ['position'],
  )
  const walk = appendAnimationStrip(actor, 'walk', 1000, 0)
  expect(parseAnimationTracks(read())).toMatchObject({
    document: {
      tracks: [
        {kind: 'object', strips: [{id: position}, {id: second}]},
        {kind: 'object', strips: [{id: rotation}]},
        {kind: 'bone', strips: [{id: walk}]},
      ],
    },
  })
})

test('a new overlay and its fades save in one transaction and blend edits undo independently', async () => {
  const project = getProject('nla-layer-history')
  await project.ready
  const actor = project
    .sheet('Scene')
    .object('Actor', {animationTracks: animationTracksProp})
  const read = () => val(actor.props.animationTracks)
  const stop = onChange(actor.props.animationTracks, () => {})
  try {
    const timing = {startMs: 0, sourceInMs: 0, sourceOutMs: 1000}
    appendAnimationStrip(actor, 'walk', 1000, 0)
    const before = read()
    insertAnimationStrip(
      actor,
      undefined,
      'wave',
      1000,
      {...timing, blendInMs: 400},
      undefined,
      {blend: 'additive', influence: 0.5},
    )
    const inserted = read()
    const state = parseAnimationTracks(inserted)
    if (state.kind !== 'tracks') throw new Error('Missing layers')
    const track = state.document.tracks[1]!
    const strip = track.strips[0]!
    expect(track).toMatchObject({
      blend: 'additive',
      influence: 0.5,
      strips: [{assetId: 'wave', blendInMs: 400}],
    })
    expect(() =>
      commitAnimationTrackBlend(actor, track.id, {influence: Infinity}),
    ).toThrow()
    expect(() =>
      commitAnimationStripBlend(actor, strip, {blendOutMs: -1}),
    ).toThrow()
    expect(read()).toEqual(inserted)
    commitAnimationTrackBlend(actor, track.id, {solo: true})
    const solo = read()
    commitAnimationStripBlend(actor, strip, {influence: 0.7, blendOutMs: 200})
    const edited = read()
    expect(JSON.parse(edited).tracks[1]).toMatchObject({
      solo: true,
      blend: 'additive',
      strips: [{influence: 0.7, blendInMs: 400, blendOutMs: 200}],
    })
    for (const previous of [solo, inserted, before]) {
      getWorkbench().undo()
      getCoreTicker().tick()
      expect(read()).toEqual(previous)
    }
    getWorkbench().redo()
    getCoreTicker().tick()
    expect(read()).toEqual(inserted)
  } finally {
    stop()
  }
})

test('moves a masked strip in time and across tracks as one validated undo', async () => {
  const project = getProject('move-masked-strip')
  await project.ready
  const actor = project
    .sheet('Scene')
    .object('Actor', {animationTracks: animationTracksProp})
  const read = () => val(actor.props.animationTracks)
  const stop = onChange(actor.props.animationTracks, () => {})
  try {
    appendAnimationStrip(actor, 'walk', 1000, 0)
    const stripId = insertAnimationStrip(actor, undefined, 'wave', 1000, {
      startMs: 500,
      sourceInMs: 0,
      sourceOutMs: 1000,
      mask: 'upper_body',
      autoCrossfade: true,
    })
    const saved = read()
    const state = parseAnimationTracks(saved)
    if (state.kind !== 'tracks') throw new Error('Missing layers')
    const [lower, upper] = state.document.tracks
    const strip = upper!.strips[0]!
    expect(() =>
      moveAnimationStripToTrack(actor, strip, lower!.id, 1000, 900),
    ).toThrow('overlap')
    expect(() =>
      moveAnimationStripToTrack(actor, strip, lower!.id, 1000, -5),
    ).toThrow('range')
    expect(read()).toBe(saved)
    moveAnimationStripToTrack(actor, strip, lower!.id, 1000, 1000)
    const moved = read()
    expect(parseAnimationTracks(moved)).toMatchObject({
      document: {
        tracks: [
          {strips: [{assetId: 'walk'}, {...strip, id: stripId, startMs: 1000}]},
          {strips: []},
        ],
      },
    })
    expect(() =>
      moveAnimationStripToTrack(actor, strip, upper!.id, 1000),
    ).toThrow('changed')
    getWorkbench().undo()
    getCoreTicker().tick()
    expect(read()).toBe(saved)
    getWorkbench().redo()
    getCoreTicker().tick()
    expect(read()).toBe(moved)
    const relocated = {...strip, startMs: 1000}
    moveAnimationStripToTrack(actor, relocated, lower!.id, 1000, 1500)
    commitAnimationStripBlend(
      actor,
      {...strip, startMs: 1500},
      {mask: {weights: {RightHand: 0.5}}, autoCrossfade: false},
    )
    expect(JSON.parse(read()).tracks[0].strips[1]).toMatchObject({
      startMs: 1500,
      mask: {weights: {RightHand: 0.5}},
      autoCrossfade: false,
    })
  } finally {
    stop()
  }
})
