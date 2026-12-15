import {registerStudio} from '@dreamerbird/workbench/registration'
registerStudio()
import theatre, {getProject, getWorkbenchSync, types} from '@dreamerbird/core'
import type {ISheetObject} from '@dreamerbird/core'
import {globals} from '@dreamerbird/workbench/integration-tests/sceneCoreFixtures'
import {privateAPI} from '@dreamerbird/core'
import {getPathMeta} from '../CameraPath'
import {getPathsRegistry, removePathFromRegistry} from '../pathRegistry'
import {
  buildPathSampler,
  IDENTITY_PATH_TRANSFORM,
  withClosed,
} from '../pathModel'
import type {PathPointEntry} from '../pathModel'
import {
  CHARACTER_PATH_EDITOR,
  characterPathModelOrientProp,
  characterPathOrientationProp,
  characterPathPropConfig,
  evaluateCharacterPath,
  evaluateCharacterPathAt,
  getCharacterPathChannels,
  registerCharacterPathBindingValidator,
  setCharacterPathBinding,
  validateCharacterPathForExport,
} from './index'
import {buildCharacterPathSampler} from './sampler'
import {addCharacterPathClip, updateCharacterPathClip} from './storage'
import {migratedPathTrack, migratePathTrack} from './migration'
import {progressRamp, setProgressKey} from './progress'
import {
  CharacterPathClipOverlapError,
  parseCharacterPathTimeline,
} from './timeline'

test('detail panel exposes the path track without an independent progress channel', () => {
  expect(characterPathPropConfig.characterPathClips.editor).toBe(
    CHARACTER_PATH_EDITOR,
  )
  expect(characterPathPropConfig).not.toHaveProperty('characterPathProgress')
  expect(characterPathPropConfig).not.toHaveProperty('characterPathId')
  expect(characterPathPropConfig.characterPathInfluence.hidden).toBeFalsy()
  expect(characterPathPropConfig).not.toHaveProperty('characterPathOffset')
  expect(characterPathOrientationProp(true).hidden).toBe(false)
  expect(characterPathOrientationProp(false).hidden).toBe(true)
})

const corner: PathPointEntry[] = [
  {key: 'A', position: {x: 0, y: 0, z: 0}},
  {
    key: 'B',
    position: {x: 2, y: 0, z: 0},
    handles: {left: {x: -1, y: 0, z: 0}, right: {x: 0, y: 0, z: 1}},
    u: 0.9,
  },
  {key: 'C', position: {x: 2, y: 0, z: 4}},
]

const straight: PathPointEntry[] = [
  {key: 'A', position: {x: 0, y: 0, z: 0}},
  {key: 'B', position: {x: 10, y: 0, z: 0}},
]

test('samples world distance with explicit pacing anchors and nonuniform scale', () => {
  const transform = {
    ...IDENTITY_PATH_TRANSFORM,
    position: {x: 5, y: 1, z: 1},
    scale: {x: 4, y: 1, z: 1},
  }
  const sampler = buildCharacterPathSampler(corner, transform)!
  const sample = sampler.sample(90)
  expect(sample.totalLength).toBeCloseTo(12)
  expect(sample.distance).toBeCloseTo(8)
  expect(sample.position.toArray()).toEqual([13, 1, 1])
  expect(sampler.sample(45).position.x).toBeCloseTo(9, 3)
  expect(sampler.sample(-1).position.toArray()).toEqual([5, 1, 1])
  expect(sampler.sample(101).position.toArray()).toEqual([13, 1, 5])
  const automatic = buildCharacterPathSampler(
    corner.map((entry) => ({...entry, u: undefined})),
    transform,
  )!
  expect(automatic.sample(50).position.x).toBeCloseTo(11, 3)
})

test('uses the shared sampler for closed-path position, tangent, tilt and distance', () => {
  const points = withClosed(
    corner.map((entry) => ({...entry, tilt: entry.key === 'B' ? 0.5 : 0})),
    true,
  )
  const transform = {...IDENTITY_PATH_TRANSFORM, scale: {x: 1, y: 2, z: 3}}
  const shared = buildPathSampler(points, transform)!
  const character = buildCharacterPathSampler(points, transform)!
  for (const progress of [-5, 15, 90, 100, 205]) {
    const sample = character.sample(progress)
    expect(character.distanceAt(progress)).toBeCloseTo(
      Math.floor(progress / 100) * shared.totalLength + sample.distance,
    )
    expect(sample).toEqual({
      ...shared.sample(progress / 100),
      yaw: undefined,
      totalLength: shared.totalLength,
    })
  }
})

test('measures a quarter circle and aligns a model facing negative Z to the tangent', () => {
  const radius = 3.18
  const handle = (radius * 4 * (Math.SQRT2 - 1)) / 3
  const sampler = buildCharacterPathSampler(
    [
      {
        key: 'A',
        position: {x: radius, y: 0, z: 0},
        handles: {left: {x: 0, y: 0, z: 0}, right: {x: 0, y: 0, z: handle}},
      },
      {
        key: 'B',
        position: {x: 0, y: 0, z: radius},
        handles: {left: {x: handle, y: 0, z: 0}, right: {x: 0, y: 0, z: 0}},
      },
    ],
    IDENTITY_PATH_TRANSFORM,
  )!
  for (const progress of [0, 25, 50, 75, 100]) {
    const sample = sampler.sample(progress, {x: 0, z: -1})
    const angle = (progress * Math.PI) / 200
    expect(sample.position.x).toBeCloseTo(radius * Math.cos(angle), 2)
    expect(sample.position.z).toBeCloseTo(radius * Math.sin(angle), 2)
    expect(sample.distance).toBeCloseTo(radius * angle, 2)
    expect(Math.sin(sample.yaw!)).toBeCloseTo(Math.sin(angle), 2)
    expect(Math.cos(sample.yaw!)).toBeCloseTo(-Math.cos(angle), 2)
  }
})

test('uses the transformed horizontal tangent and preserves base yaw on vertical paths', () => {
  const sampler = buildCharacterPathSampler(straight, {
    ...IDENTITY_PATH_TRANSFORM,
    rotation: {x: 0, y: Math.PI / 2, z: 0},
  })!
  expect(Math.cos(sampler.sample(100, {x: 0, z: 1}).yaw!)).toBeCloseTo(-1)
  const vertical = buildCharacterPathSampler(straight, {
    ...IDENTITY_PATH_TRANSFORM,
    rotation: {x: 0, y: 0, z: Math.PI / 2},
  })!
  expect(vertical.sample(50, {x: 0, z: 1}).yaw).toBeUndefined()
  expect(
    buildCharacterPathSampler(straight, {
      ...IDENTITY_PATH_TRANSFORM,
      scale: {x: 0, y: 1, z: 1},
    }),
  ).toBeNull()
})

let projectNumber = 0
beforeAll(() => theatre.init({workbench: true, usePersistentStorage: false}))

async function setup() {
  const project = getProject(`character-paths-${++projectNumber}`, {
    state: {
      definitionVersion: globals.currentProjectStateDefinitionVersion,
      revisionHistory: [],
      sheetsById: {
        Scene: {
          staticOverrides: {byObject: {}},
          sequence: {
            type: 'PositionalSequence',
            length: 10,
            subUnitsPerUnit: 30,
            tracksByObject: {},
          },
        },
      },
    } as never,
  })
  await project.ready
  const sheet = project.sheet('Scene')
  const studio = getWorkbenchSync()!
  const character = sheet.object('Character', characterPathPropConfig)
  const second = sheet.object('Second Character', characterPathPropConfig)
  const paths = [{pathKey: 'Pos Path'}, {pathKey: 'Pos Path 2'}]
  studio.transaction(({set}) => {
    set(getPathsRegistry(sheet).props.list, JSON.stringify(paths))
    for (const {pathKey} of paths) {
      set(getPathMeta(sheet, pathKey).props.points, JSON.stringify(straight))
    }
  })
  return {project, sheet, studio, character, second, paths}
}

function firstClip(character: ISheetObject<any>) {
  const timeline = parseCharacterPathTimeline(
    character.value.characterPathClips,
  )
  if (timeline.kind !== 'clips') throw new Error('expected a path clip')
  return timeline.document.clips[0]!
}
function setConstant(character: ISheetObject<any>, value: number) {
  const clip = firstClip(character)
  updateCharacterPathClip(character, clip.id, {
    startMs: clip.startMs,
    endMs: clip.endMs,
    progressCurve: progressRamp(value, value),
  })
}

test('ordinary models opt into orientation independently of legacy orientation values', async () => {
  const {sheet, studio} = await setup()
  const model = sheet.object('Ordinary model', {
    ...characterPathPropConfig,
    characterPathModelOrient: characterPathModelOrientProp,
  })
  expect(setCharacterPathBinding(model, {pathKey: 'Pos Path'})).toEqual({
    ok: true,
  })
  studio.transaction(({set}) => {
    set(model.props.characterPathOrient, true)
  })
  setConstant(model, 25)
  expect(evaluateCharacterPath(sheet, model.value)).toMatchObject({
    status: 'active',
    orient: false,
    distance: 2.5,
  })
  expect(
    setCharacterPathBinding(model, {
      pathKey: 'Pos Path',
      orient: true,
      influence: 0.25,
      tilt: true,
    }),
  ).toEqual({ok: true})
  expect(model.value).toMatchObject({
    characterPathModelOrient: true,
    characterPathInfluence: 0.25,
    characterPathTilt: true,
  })
  expect(evaluateCharacterPath(sheet, model.value)).toMatchObject({
    status: 'active',
    orient: true,
    distance: 2.5,
  })
})

test('shares geometry across characters with independent progress and channel ownership', async () => {
  const {sheet, character, second} = await setup()
  expect(
    setCharacterPathBinding(character, {pathKey: 'Pos Path', orient: true}),
  ).toEqual({ok: true})
  expect(
    setCharacterPathBinding(second, {pathKey: 'Pos Path', orient: false}),
  ).toEqual({ok: true})
  setConstant(character, 25)
  setConstant(second, 75)
  expect(firstClip(character).pathId).toBe(firstClip(second).pathId)
  expect(getCharacterPathChannels(character.value)).toEqual({
    position: true,
    rotation: true,
  })
  expect(getCharacterPathChannels(second.value)).toEqual({
    position: true,
    rotation: false,
  })
  const firstSample = evaluateCharacterPath(sheet, character.value)
  const secondSample = evaluateCharacterPath(sheet, second.value)
  expect(firstSample).toMatchObject({
    status: 'active',
    distance: 2.5,
    yaw: Math.PI / 2,
  })
  expect(secondSample).toMatchObject({
    status: 'active',
    distance: 7.5,
    yaw: undefined,
  })
  if (firstSample.status !== 'active' || secondSample.status !== 'active') {
    throw new Error('Expected two active character paths')
  }
  expect(firstSample.position.x).toBeCloseTo(2.5, 3)
  expect(secondSample.position.x).toBeCloseTo(7.5, 3)
})

test('accepts legacy object values without character path properties', async () => {
  const {sheet} = await setup()
  const values = {animationTracks: ''}
  expect(getCharacterPathChannels(values)).toEqual({
    position: false,
    rotation: false,
  })
  expect(evaluateCharacterPath(sheet, values)).toEqual({status: 'unbound'})
  expect(validateCharacterPathForExport(sheet, values)).toBeUndefined()
})

test('blocks a conflicting binding and preserves the previous values', async () => {
  const {sheet, character} = await setup()
  setCharacterPathBinding(character, {pathKey: 'Pos Path', orient: false})
  const before = character.value
  const pathsBefore = getPathsRegistry(sheet).value.list
  const unregister = registerCharacterPathBindingValidator(
    character,
    ({rotation}) =>
      rotation ? 'Turn strip owns rotation from 1s to 2s' : undefined,
  )
  expect(
    setCharacterPathBinding(character, {pathKey: 'Pos Path 2', orient: true}),
  ).toEqual({
    ok: false,
    message: 'Turn strip owns rotation from 1s to 2s',
  })
  expect(character.value).toEqual(before)
  expect(getPathsRegistry(sheet).value.list).toBe(pathsBefore)
  expect(evaluateCharacterPath(sheet, character.value)).toMatchObject({
    status: 'active',
    pathKey: 'Pos Path',
  })
  unregister()
  expect(
    setCharacterPathBinding(character, {pathKey: 'Pos Path 2', orient: true}),
  ).toEqual({ok: true})
})

test('retimes clip-local keys and never reactivates a global progress track', async () => {
  const {sheet, character} = await setup()
  setCharacterPathBinding(character, {pathKey: 'Pos Path'})
  const clip = firstClip(character)
  expect(
    privateAPI(character)
      .template.getMapOfValidSequenceTracks_forStudio()
      .getValue().characterPathProgress,
  ).toBeUndefined()
  updateCharacterPathClip(character, clip.id, {
    startMs: 1000,
    endMs: 5000,
    progressCurve: setProgressKey(progressRamp(80, 20), 0.25, 35),
  })
  expect(evaluateCharacterPathAt(sheet, character.value, 2000)).toMatchObject({
    progress: 35,
  })
  updateCharacterPathClip(character, clip.id, {startMs: 2000, endMs: 10000})
  expect(evaluateCharacterPathAt(sheet, character.value, 4000)).toMatchObject({
    progress: 35,
  })
  setCharacterPathBinding(character, {pathKey: ''})
  expect(evaluateCharacterPath(sheet, character.value)).toEqual({
    status: 'unbound',
  })
})

test('migrates the old binding with Theatre interpolation, preserves dormant keys and removes the original track', async () => {
  const {sheet, studio, character} = await setup()
  setCharacterPathBinding(character, {pathKey: 'Pos Path'})
  const clip = firstClip(character)
  const legacy = sheet.object('Legacy', {
    ...characterPathPropConfig,
    characterPathId: types.string(''),
    characterPathProgress: types.number(0),
  })
  sheet.sequence.position = 2
  studio.transaction(({set, sequenceProp}) => {
    set(legacy.props.characterPathId, clip.pathId)
    sequenceProp(legacy.props.characterPathProgress)
  })
  studio.transaction(({set}) => set(legacy.props.characterPathProgress, 20))
  sheet.sequence.position = 5
  studio.transaction(({set}) => set(legacy.props.characterPathProgress, 80))
  const json = migratedPathTrack(legacy)!
  expect(JSON.parse(json).clips[0].progressCurve).toHaveLength(4)
  const reopened = getProject('legacy-track-' + ++projectNumber, {
    state: JSON.parse(
      JSON.stringify(studio.createContentOfSaveFile(sheet.address.projectId)),
    ),
  })
  await reopened.ready
  const migrated = reopened
    .sheet('Scene')
    .object('Legacy', characterPathPropConfig)
  expect(migratedPathTrack(migrated)).toEqual(json)
  migratePathTrack(migrated, json)
  expect(migratedPathTrack(migrated)).toBeUndefined()
  expect(migrated.value.characterPathClips).toBe(json)
  for (const t of [0, 2, 2.2, 3, 4.85, 5, 7]) {
    sheet.sequence.position = t
    const result = evaluateCharacterPathAt(
      sheet,
      {characterPathClips: json},
      t * 1000,
    )
    if (result.status !== 'active') throw new Error('missing migrated clip')
    expect(result.progress).toBeCloseTo(legacy.value.characterPathProgress, 5)
  }
  studio.transaction(({set}) =>
    set(legacy.props.characterPathClips, character.value.characterPathClips),
  )
  const both = migratedPathTrack(legacy)!
  expect(JSON.parse(both).archivedCurve).toHaveLength(4)
  migratePathTrack(legacy, both)
  expect(migratedPathTrack(legacy)).toBeUndefined()
  expect(legacy.value.characterPathId).toBe('')
  expect(
    privateAPI(legacy)
      .sheet.getSequence()
      .getKeyframesOfSimpleProp(legacy.props.characterPathProgress),
  ).toEqual([])
  expect(firstClip(legacy)).toEqual(clip)
  setCharacterPathBinding(legacy, {pathKey: ''})
  expect(evaluateCharacterPath(sheet, legacy.value)).toEqual({
    status: 'unbound',
  })
})

test('reports a deleted path during export even if its name has been reused', async () => {
  const {sheet, studio, character, paths} = await setup()
  setCharacterPathBinding(character, {pathKey: paths[0]!.pathKey, orient: true})
  removePathFromRegistry(sheet, paths[0]!)
  expect(evaluateCharacterPath(sheet, character.value)).toMatchObject({
    status: 'missing',
  })
  studio.transaction(({set}) => {
    set(getPathsRegistry(sheet).props.list, JSON.stringify(paths))
    set(
      getPathMeta(sheet, paths[0]!.pathKey).props.points,
      JSON.stringify(straight),
    )
  })
  expect(validateCharacterPathForExport(sheet, character.value)).toMatchObject({
    code: 'RESOURCE_LOAD_FAILED',
    pathId: firstClip(character).pathId,
  })
  expect(
    setCharacterPathBinding(character, {
      pathKey: paths[0]!.pathKey,
      orient: true,
    }),
  ).toEqual({ok: true})
  expect(validateCharacterPathForExport(sheet, character.value)).toBeUndefined()
})

test('undo restores the binding and the saved scene resolves it before viewport mount', async () => {
  const {project, sheet, studio, character} = await setup()
  setCharacterPathBinding(character, {pathKey: 'Pos Path', orient: false})
  const pathId = firstClip(character).pathId
  setConstant(character, 65)
  setCharacterPathBinding(character, {pathKey: '', orient: false})
  studio.undo()
  expect(firstClip(character).pathId).toBe(pathId)
  expect(evaluateCharacterPath(sheet, character.value)).toMatchObject({
    status: 'active',
    distance: 6.5,
  })

  const reopened = getProject(`character-paths-reopen-${++projectNumber}`, {
    state: JSON.parse(
      JSON.stringify(studio.createContentOfSaveFile(project.address.projectId)),
    ),
  })
  await reopened.ready
  const reopenedSheet = reopened.sheet('Scene')
  const reopenedCharacter = reopenedSheet.object(
    'Character',
    characterPathPropConfig,
  )
  expect(
    evaluateCharacterPath(reopenedSheet, reopenedCharacter.value),
  ).toMatchObject({
    status: 'active',
    pathId,
    yaw: undefined,
    distance: 6.5,
  })
})

test('plays paths in order and holds the last endpoint through gaps and after the final clip', async () => {
  const {sheet, studio, character, paths} = await setup()
  const [pathA, pathB] = paths
  studio.transaction(({set}) => {
    set(getPathMeta(sheet, pathB!.pathKey).props.position.x, 10)
  })
  addCharacterPathClip(character, {
    pathKey: pathA!.pathKey,
    startMs: 1000,
    endMs: 3000,
    orient: true,
  })
  const second = addCharacterPathClip(character, {
    pathKey: pathB!.pathKey,
    startMs: 4000,
    endMs: 7000,
    orient: false,
  })
  expect(evaluateCharacterPathAt(sheet, character.value, 500)).toEqual({
    status: 'unbound',
  })
  for (const [time, x, holding, orient] of [
    [2000, 5, false, true],
    [3000, 10, true, true],
    [3500, 10, true, true],
    [4000, 10, false, false],
    [5500, 15, false, false],
    [8000, 20, true, false],
    [1500, 2.5, false, true],
  ] as const) {
    const sample = evaluateCharacterPathAt(sheet, character.value, time)
    expect(sample).toMatchObject({status: 'active', holding, orient})
    if (sample.status === 'active') {
      expect(sample.position.x).toBeCloseTo(x)
      expect(sample.motion?.distanceBetween(1500, time)).toBeCloseTo(x - 2.5)
    }
  }
  expect(() =>
    updateCharacterPathClip(character, second.id, {
      pathKey: pathB!.pathKey,
      startMs: 2500,
      endMs: 5500,
      orient: false,
    }),
  ).toThrow(CharacterPathClipOverlapError)
  expect(evaluateCharacterPathAt(sheet, character.value, 3500)).toMatchObject({
    holding: true,
  })
})

test('resolves inherited and explicit clip headings and ignores both for ordinary objects', async () => {
  const {sheet, studio, character, paths} = await setup()
  const first = addCharacterPathClip(character, {
    pathKey: paths[0]!.pathKey,
    startMs: 1000,
    endMs: 3000,
  })
  const second = addCharacterPathClip(character, {
    pathKey: paths[1]!.pathKey,
    startMs: 4000,
    endMs: 7000,
    orient: false,
  })
  const sample = (time: number, supportsOrientation = true) =>
    evaluateCharacterPathAt(
      sheet,
      character.value,
      time,
      undefined,
      supportsOrientation,
    )
  expect(sample(3500)).toMatchObject({orient: true, holding: true})
  expect(sample(4500)).toMatchObject({orient: false, yaw: undefined})
  expect(sample(3500, false)).toMatchObject({
    orient: false,
    holding: true,
    yaw: undefined,
  })
  expect(getCharacterPathChannels(character.value, false)).toEqual({
    position: true,
    rotation: false,
  })

  studio.transaction(({set}) => set(character.props.characterPathOrient, false))
  expect(sample(2000)).toMatchObject({orient: false, clip: {id: first.id}})
  expect(getCharacterPathChannels(character.value)).toEqual({
    position: true,
    rotation: false,
  })
  updateCharacterPathClip(character, first.id, {
    startMs: 1000,
    endMs: 3000,
    orient: true,
  })
  expect(sample(2000)).toMatchObject({orient: true, clip: {id: first.id}})
  updateCharacterPathClip(character, second.id, {
    startMs: 4000,
    endMs: 7000,
    orient: null,
  })
  studio.transaction(({set}) => set(character.props.characterPathOrient, true))
  expect(sample(4500)).toMatchObject({orient: true, clip: {id: second.id}})
})

test('export validates the clip at the start of a gap and every clip reached by the export', async () => {
  const {sheet, character, paths} = await setup()
  const [pathA, pathB] = paths
  const first = addCharacterPathClip(character, {
    pathKey: pathA!.pathKey,
    startMs: 1000,
    endMs: 3000,
    orient: true,
  })
  const second = addCharacterPathClip(character, {
    pathKey: pathB!.pathKey,
    startMs: 4000,
    endMs: 7000,
    orient: false,
  })
  removePathFromRegistry(sheet, pathB!)
  expect(
    validateCharacterPathForExport(sheet, character.value, {
      startMs: 3500,
      endMs: 4000,
    }),
  ).toMatchObject({clipId: second.id})
  removePathFromRegistry(sheet, pathA!)
  expect(
    validateCharacterPathForExport(sheet, character.value, {
      startMs: 3500,
      endMs: 3750,
    }),
  ).toMatchObject({clipId: first.id})
  expect(
    validateCharacterPathForExport(sheet, character.value, {
      startMs: 4500,
      endMs: 5000,
    }),
  ).toMatchObject({clipId: second.id})
})

test('folds a saved constant offset into the clip without losing handles or closed-path laps', async () => {
  const {sheet, studio} = await setup()
  const points = withClosed(corner, true)
  const legacy = sheet.object('Legacy Offset', {
    ...characterPathPropConfig,
    characterPathOffset: types.number(0),
  })
  studio.transaction(({set}) => {
    set(getPathMeta(sheet, 'Pos Path').props.points, JSON.stringify(points))
    set(legacy.props.characterPathOffset, 25)
  })
  const curve = progressRamp(10, 100)
  curve[0]!.interpolation = 'bezier'
  curve[0]!.handles = [0.5, 1, 0.6, 0.2]
  addCharacterPathClip(legacy, {
    pathKey: 'Pos Path',
    startMs: 1000,
    endMs: 4000,
    progressCurve: curve,
  })
  const json = migratedPathTrack(legacy)!
  expect(JSON.parse(json).clips[0].progressCurve).toEqual(
    curve.map((k) => ({...k, value: k.value + 25})),
  )
  expect(firstClip(legacy).progressCurve).toEqual(curve)
  const path = evaluateCharacterPathAt(sheet, {characterPathClips: json}, 4000)
  if (path.status !== 'active') throw new Error('missing clip')
  const sampler = buildCharacterPathSampler(points, IDENTITY_PATH_TRANSFORM)!
  expect(path.progress).toBe(125)
  expect(path.position.distanceTo(sampler.sample(25).position)).toBeCloseTo(
    0,
    5,
  )
  expect(path.motion?.distanceBetween(1000, 4000)).toBeCloseTo(
    sampler.distanceAt(125) - sampler.distanceAt(35),
    5,
  )
  migratePathTrack(legacy, json)
  expect(migratedPathTrack(legacy)).toBeUndefined()
  expect(legacy.value.characterPathOffset).toBe(0)
  expect(validateCharacterPathForExport(sheet, legacy.value)).toBeUndefined()
})

test('bakes animated offsets into each clip and preserves movement during gaps, including after reopening', async () => {
  const {sheet, studio} = await setup()
  const legacy = sheet.object('Legacy Motion', {
    ...characterPathPropConfig,
    characterPathOffset: types.number(0),
  })
  addCharacterPathClip(legacy, {
    pathKey: 'Pos Path',
    startMs: 1000,
    endMs: 2000,
    progressCurve: [
      {time: 0, value: 30, interpolation: 'hold'},
      {time: 1, value: 65, interpolation: 'linear'},
    ],
  })
  addCharacterPathClip(legacy, {
    pathKey: 'Pos Path 2',
    startMs: 3000,
    endMs: 5000,
    progressCurve: progressRamp(45, 25),
  })
  studio.transaction(({sequenceProp}) =>
    sequenceProp(legacy.props.characterPathOffset),
  )
  for (const [at, v] of [
    [1, -10],
    [2.5, 20],
    [4, -15],
  ] as const) {
    sheet.sequence.position = at
    studio.transaction(({set}) => set(legacy.props.characterPathOffset, v))
  }
  const reopened = getProject('legacy-offset-' + ++projectNumber, {
    state: JSON.parse(
      JSON.stringify(studio.createContentOfSaveFile(sheet.address.projectId)),
    ),
  })
  await reopened.ready
  const migrated = reopened
    .sheet('Scene')
    .object('Legacy Motion', characterPathPropConfig)
  const json = migratedPathTrack(migrated)!
  expect(JSON.parse(json).clips).toHaveLength(3)
  expect(migratedPathTrack(migrated)).toBe(json)
  expect(
    evaluateCharacterPathAt(sheet, {characterPathClips: json}, 900).status,
  ).toBe('unbound')
  migratePathTrack(migrated, json)
  expect(migratedPathTrack(migrated)).toBeUndefined()
  const left = evaluateCharacterPathAt(sheet, migrated.value, 1999.99)
  const right = evaluateCharacterPathAt(sheet, migrated.value, 2000)
  if (left.status !== 'active' || right.status !== 'active')
    throw new Error('missing path at hold boundary')
  expect(right.progress - left.progress).toBeCloseTo(35, 2)
  for (const frame of [30, 32, 48, 60, 63, 75, 89, 90, 113, 120, 150, 180]) {
    sheet.sequence.position = frame / 30
    const before = evaluateCharacterPathAt(
      sheet,
      legacy.value,
      (frame * 1000) / 30,
    )
    const after = evaluateCharacterPathAt(
      sheet,
      migrated.value,
      (frame * 1000) / 30,
    )
    if (before.status !== 'active' || after.status !== 'active')
      throw new Error('missing path')
    expect(after.progress).toBeCloseTo(
      before.progress + legacy.value.characterPathOffset,
      5,
    )
    expect(after.pathId).toBe(before.pathId)
  }
})
