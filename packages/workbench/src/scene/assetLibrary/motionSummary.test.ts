import fs from 'fs'
import path from 'path'
import {
  AnimationClip,
  Bone,
  Group,
  QuaternionKeyframeTrack,
  VectorKeyframeTrack,
} from 'three'
import {GLTFLoader} from 'three-stdlib'
import {analyzeRootMotion} from '../rootMotion/analyze'
import {
  motionFingerprint,
  storedMotionSummary,
  summarizeMotion,
} from './motionSummary'
import {StaticCatalogSource} from './staticCatalogSource'
import type {AnimationEntry} from './types'

const entry: AnimationEntry = {
  id: 'a',
  name: 'A',
  kind: 'animation',
  rig: 'rig',
  contentHash: 'hash',
  blobId: 'blob',
  createdAt: 0,
  duration: 2,
}

function source() {
  const root = new Group()
  const hips = new Bone()
  hips.name = 'Hips'
  root.add(hips)
  return root
}

function clip(mid: number[], end: number[]) {
  return new AnimationClip('test', 2, [
    new VectorKeyframeTrack(
      'Hips.position',
      [0, 1, 2],
      [0, 1, 0, ...mid, ...end],
    ),
  ])
}

test('returns retain their path length while extraction and target scale stay independent', () => {
  const model = source()
  const walk = clip([0, 1, 2], [0, 1, 0])
  const summary = summarizeMotion(entry, model, walk)
  expect(summary).toMatchObject({
    status: 'ready',
    kind: 'complex',
    horizontal: true,
    vertical: false,
    turning: false,
    distance: 4,
    displacement: 0,
    speed: 2,
    duration: 2,
    boneName: 'Hips',
  })
  const strip = {
    id: 'a',
    assetId: 'a',
    startMs: 0,
    sourceInMs: 0,
    sourceOutMs: 2000,
  }
  for (const scale of [1, 2]) {
    const target = source()
    target.scale.setScalar(scale)
    const analysis = analyzeRootMotion(target, walk, strip)!
    expect(analysis.distance).toBe(0)
    expect(analysis.resolvedHorizontal).toBe('preserve')
    expect(analysis.features.distance).toBeCloseTo(4 * scale)
  }
  expect(summarizeMotion(entry, model, walk)).toEqual(summary)
})

test('reports forward motion, jumping and rotation together before extraction', () => {
  const jump = clip([0, 1.6, 1], [0, 1, 2])
  jump.tracks.push(
    new QuaternionKeyframeTrack(
      'Hips.quaternion',
      [0, 2],
      [0, 0, 0, 1, 0, 1, 0, 0],
    ),
  )
  const summary = summarizeMotion(entry, source(), jump)
  expect(summary).toMatchObject({
    kind: 'complex',
    horizontal: true,
    vertical: true,
    turning: true,
    distance: 2,
    displacement: 2,
  })
  expect(summary.yaw).toBeCloseTo(Math.PI)
})

test('missing bones, unknown units and unusable clips are distinct from stationary motion', () => {
  const walk = clip([0, 1, 50], [0, 1, 100])
  const model = source()
  expect(summarizeMotion(entry, new Group(), walk)).toMatchObject({
    status: 'missingRoot',
    kind: 'unknown',
  })
  expect(summarizeMotion(entry, model, undefined)).toMatchObject({
    status: 'invalid',
    kind: 'unknown',
  })
  const unknown = summarizeMotion(entry, model, walk, false)
  expect(unknown).toMatchObject({status: 'unknownUnits', kind: 'unknown'})
  expect(unknown.distance).toBeUndefined()
  expect(unknown.speed).toBeUndefined()
  model.name = 'AnimationRig'
  expect(summarizeMotion(entry, model, walk)).toEqual(unknown)
  model.userData.animationMetersPerUnit = 0.01
  expect(summarizeMotion(entry, model, walk)).toMatchObject({
    status: 'ready',
    kind: 'travel',
    distance: 1,
  })
})

test('aliases share summaries and stale content, rig or analysis version invalidate them', () => {
  const motionSummary = summarizeMotion(
    entry,
    source(),
    clip([0, 1, 0], [0, 1, 0]),
  )
  const alias = {...entry, id: 'alias', name: 'Alias', motionSummary}
  expect(motionFingerprint(alias)).toEqual(motionFingerprint(entry))
  expect(storedMotionSummary(alias)).toEqual(motionSummary)
  expect(
    storedMotionSummary({...alias, contentHash: 'replacement'}),
  ).toBeUndefined()
  expect(storedMotionSummary({...alias, rig: 'other'})).toBeUndefined()
  expect(
    storedMotionSummary({
      ...alias,
      motionSummary: {
        ...motionSummary,
        version: 1 as typeof motionSummary.version,
        status: 'missingRoot',
      },
    }),
  ).toBeUndefined()
  expect(storedMotionSummary(entry)).toBeUndefined()
})

test('catalog summaries require no binary requests and match the shipped GLBs', async () => {
  const fetcher = jest.fn()
  const catalog = new StaticCatalogSource({includeBuiltinPoses: false, fetcher})
  const entries = (await catalog.listEntries('animation')) as AnimationEntry[]
  expect(entries.every((a) => storedMotionSummary(a)?.status === 'ready')).toBe(
    true,
  )
  expect(fetcher).not.toHaveBeenCalled()
  for (const [name, kind] of [
    ['Mixamo Locomotion - Walking', 'travel'],
    ['Mixamo Locomotion - Idle', 'still'],
    ['Mixamo Locomotion - Jump', 'jump'],
    ['Mixamo Locomotion - Left Turn 90', 'turn'],
    ['Mixamo Walk In Place', 'still'],
  ]) {
    const asset = entries.find((a) => a.name === name)!
    const bytes = fs.readFileSync(
      path.resolve(__dirname, '../../../assets/animations', name + '.glb'),
    )
    const {scene, animations} = await new GLTFLoader().parseAsync(
      Uint8Array.from(bytes).buffer,
      '',
    )
    const measured = summarizeMotion(asset, scene, animations[0])
    expect(measured.kind).toEqual(kind)
    expect(asset.motionSummary).toMatchObject({
      kind,
      boneName: 'mixamorigHips',
      duration: measured.duration,
    })
    expect(asset.motionSummary?.distance).toBeCloseTo(measured.distance!, 5)
    expect(asset.motionSummary?.displacement).toBeCloseTo(
      measured.displacement!,
      5,
    )
    expect(asset.motionSummary?.yaw).toBeCloseTo(measured.yaw!, 5)
    if (kind === 'travel') {
      expect(measured.displacement).toBeCloseTo(1.657, 3)
      expect(
        ((await catalog.getEntry(asset.aliases![0].id)) as AnimationEntry)
          .motionSummary,
      ).toEqual(asset.motionSummary)
    }
  }
})

test.each(['mixamorigHips', 'Pelvis', 'RootMotion'])(
  'measures unskinned %s below a constant root',
  (name) => {
    const model = new Group()
    const root = new Group()
    root.name = 'Root'
    root.scale.setScalar(0.01)
    const joint = new Group()
    joint.name = name
    model.add(root)
    root.add(joint)
    const walk = clip([0, 1, 50], [0, 1, 100])
    walk.tracks[0].name = name + '.position'
    walk.tracks.push(
      new VectorKeyframeTrack('Root.position', [0, 2], [0, 0, 0, 0, 0, 0]),
    )
    const before = walk.clone()
    expect(summarizeMotion(entry, model, walk)).toMatchObject({
      status: 'ready',
      boneName: name,
      distance: 1,
    })
    expect(walk.tracks).toEqual(before.tracks)
    root.scale.x = 0
    expect(summarizeMotion(entry, model, walk).status).toBe('invalidTransform')
  },
)

test('plain scene nodes require explicit selection or a rig and matching channels', () => {
  const model = new Group()
  const node = new Group()
  node.name = 'Platform'
  model.add(node)
  const turn = new AnimationClip('turn', 2, [
    new QuaternionKeyframeTrack(
      'Platform.quaternion',
      [0, 2],
      [0, 0, 0, 1, 0, 1, 0, 0],
    ),
  ])
  expect(summarizeMotion(entry, model, turn).status).toBe('missingRoot')
  expect(
    analyzeRootMotion(model, turn, {
      id: 'a',
      assetId: 'a',
      startMs: 0,
      sourceInMs: 0,
      sourceOutMs: 2000,
      rootMotion: {mode: 'auto', rootBone: 'Platform'},
    })?.boneName,
  ).toBe('Platform')
  model.name = 'AnimationRig'
  model.userData.animationMetersPerUnit = 1
  const hips = new Group()
  hips.name = 'Hips'
  node.add(hips)
  turn.tracks.push(...clip([0, 1, 1], [0, 1, 2]).tracks)
  expect(summarizeMotion(entry, model, turn)).toMatchObject({
    boneName: 'Platform',
    kind: 'turn',
  })
  const scale = new AnimationClip('scale', 2, [
    new VectorKeyframeTrack('Hips.scale', [0, 2], [1, 1, 1, 2, 2, 2]),
  ])
  expect(summarizeMotion(entry, model, scale).status).toBe('missingRoot')
})
