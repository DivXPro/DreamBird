import {
  AnimationClip,
  Bone,
  Group,
  QuaternionKeyframeTrack,
  VectorKeyframeTrack,
} from 'three'
import type {
  AnimationStrip,
  AnimationTracks,
  AnimationTrackState,
} from '../animationStrips/model'
import {
  applyAnimationStripFrame,
  createStripSampler,
} from '../animationStrips/sampler'
import {progressRamp} from '../characterPaths/progress'
import {buildCharacterPathSampler} from '../characterPaths/sampler'
import {IDENTITY_PATH_TRANSFORM} from '../pathModel'
import {evaluateRootMotion} from './evaluate'
import {exportStrips, playbackState} from './playback'

const walk: AnimationStrip = {
  id: 'walk',
  assetId: 'walk',
  startMs: 0,
  sourceInMs: 0,
  sourceOutMs: 1000,
  repeat: 3,
  rootMotion: {mode: 'auto'},
}

function layers(...strips: AnimationStrip[]): AnimationTracks {
  return {
    version: 2,
    tracks: strips.map((strip) => ({
      id: strip.id,
      kind: 'bone',
      strips: [strip],
    })),
  }
}

function rig() {
  const model = new Group()
  const root = new Bone()
  root.name = 'Hips'
  root.position.y = 1
  const hand = new Bone()
  hand.name = 'Hand'
  root.add(hand)
  model.add(root)

  const stride = new VectorKeyframeTrack(
    'Hips.position',
    [0, 0.5, 1],
    [0, 1, 0, 0, 1.1, 1, 0, 1, 2],
  )
  const swing = new VectorKeyframeTrack(
    'Hand.position',
    [0, 1],
    [0, 0, 0, 1, 0, 0],
  )
  const turn = new QuaternionKeyframeTrack(
    'Hips.quaternion',
    [0, 1],
    [0, 0, 0, 1, 0, Math.SQRT1_2, 0, Math.SQRT1_2],
  )
  const clips = new Map([
    ['walk', new AnimationClip('walk', 1, [stride, swing])],
    ['turn', new AnimationClip('turn', 1, [stride, turn])],
    ['yaw', new AnimationClip('yaw', 1, [turn])],
    ['wave', new AnimationClip('wave', 1, [swing])],
    ['cover', new AnimationClip('cover', 1, [stride])],
  ])
  const clipFor = (id: string) => clips.get(id)
  const frame = (document: AnimationTracks, timeMs: number) =>
    evaluateRootMotion(model, document, clipFor, timeMs, undefined, 1)

  return {model, root, hand, clipFor, frame}
}

test('repeated trimmed strides give identical results on direct seeks, boundaries and after the last frame', () => {
  const {frame} = rig()
  const trimmed = {...walk, startMs: 1000, sourceInMs: 250, sourceOutMs: 750}
  const document = layers(trimmed)
  for (const [time, distance] of [
    [2250, 2.5],
    [500, 0],
    [1500, 1],
    [2500, 3],
    [9000, 3],
    [2250, 2.5],
  ] as const) {
    expect(frame(document, time)?.displacement.z).toBeCloseTo(distance)
  }
  expect(frame(document, 1500)?.samples.get(trimmed)?.sourceMs).toBe(250)
  expect(frame(document, 2500)?.samples.size).toBe(0)
})

test('a quarter-turn rotates the next stride and the sampler leaves bob and hand animation on the rig', () => {
  const {model, frame, clipFor, root, hand} = rig()
  const sampler = createStripSampler(model)
  const document = layers({...walk, assetId: 'turn'})
  try {
    const motion = frame(document, 1500)!
    expect(motion.displacement.x).toBeCloseTo(1)
    expect(motion.displacement.z).toBeCloseTo(2)
    expect(motion.displacement.yaw).toBeCloseTo((3 * Math.PI) / 4)
    sampler.applyFrame(document, clipFor, 1500, motion)
    expect(root.position.length()).toBeCloseTo(1.1)
    expect(root.quaternion.y).toBeCloseTo(0)

    const walking = layers(walk)
    const state: AnimationTrackState = {kind: 'tracks', document: walking}
    applyAnimationStripFrame(
      sampler,
      state,
      clipFor,
      500,
      () => {},
      undefined,
      frame(walking, 500),
    )
    expect(root.position.z).toBeCloseTo(0)
    expect(root.position.y).toBeCloseTo(1.1)
    expect(hand.position.x).toBeCloseTo(0.5)
    // Sampling the same source again must not observe the staged corrections.
    expect(
      sampler.sample(clipFor('walk')!, 0.5).get('Hips')?.position?.z,
    ).toBeCloseTo(1)
  } finally {
    sampler.dispose()
  }
})

test('path matching drives all pose channels and root correction at the same source phase', () => {
  const {model, clipFor, root, hand} = rig()
  const sampler = createStripSampler(model)
  const document = layers({
    ...walk,
    rootMotion: {mode: 'auto', synchronization: 'distance'},
  })
  const path = buildCharacterPathSampler(
    [
      {key: 'from', position: {x: 0, y: 0, z: 0}},
      {key: 'to', position: {x: 0, y: 0, z: 1}},
    ],
    IDENTITY_PATH_TRANSFORM,
  )!
  const binding = {pathId: 'road', pathKey: 'road', orient: true}
  const motion = evaluateRootMotion(
    model,
    document,
    clipFor,
    500,
    {
      ...binding,
      ...path.sample(50),
      status: 'active',
      progress: 50,
      holding: false,
      clip: {
        ...binding,
        id: 'route',
        startMs: 0,
        endMs: 1000,
        progressCurve: progressRamp(),
      },
    },
    1,
  )
  try {
    sampler.applyFrame(document, clipFor, 500, motion)
    // Half a meter of travel is a quarter of the two-meter stride.
    expect(hand.position.x).toBeCloseTo(0.25)
    expect(root.position.y).toBeCloseTo(1.05)
    expect(root.position.z).toBeCloseTo(0)
  } finally {
    sampler.dispose()
  }
})

test('an authored position takes over, then free movement resumes at its endpoint', () => {
  const {frame} = rig()
  const document = layers(walk)
  document.tracks.push({
    kind: 'object',
    id: 'position',
    strips: [
      {
        id: 'move',
        assetId: 'move',
        startMs: 500,
        sourceInMs: 0,
        sourceOutMs: 1000,
        actionId: 'move',
        objectChannels: ['position'],
      },
    ],
  })
  document.actions = [
    {
      id: 'move',
      channels: [
        {
          kind: 'position',
          keys: [
            {id: 'a', timeMs: 0, value: {x: 0, y: 0, z: 1}},
            {id: 'b', timeMs: 1000, value: {x: 0, y: 0, z: 9}},
          ],
        },
      ],
    },
  ]
  const during = frame(document, 1000)!
  expect(during.anchor?.position?.z).toBeCloseTo(5)
  expect(during.displacement.z).toBeCloseTo(0)
  const after = frame(document, 2250)!
  expect(after.anchor?.position?.z).toBeCloseTo(9)
  expect(after.displacement.z).toBeCloseTo(1.5)
  expect(frame(document, 250)?.displacement.z).toBeCloseTo(0.5)
})

test('a hand-only layer leaves travel intact and an in-place root masks only its own interval', () => {
  const {frame} = rig()
  const upper: AnimationStrip = {
    ...walk,
    id: 'upper',
    assetId: 'wave',
    repeat: 1,
    startMs: 500,
    rootMotion: {mode: 'inPlace'},
  }
  expect(frame(layers(walk, upper), 1250)?.displacement.z).toBeCloseTo(2.5)
  const document = layers(walk, {...upper, assetId: 'cover'})
  expect(frame(document, 1250)?.displacement.z).toBeCloseTo(1)
  expect(frame(document, 2250)?.displacement.z).toBeCloseTo(2.5)
})

test('a rotation-only root layer changes heading without masking the lower stride', () => {
  const {frame, model, root, clipFor} = rig()
  const document = layers(walk, {
    ...walk,
    id: 'heading',
    assetId: 'yaw',
    repeat: 1,
  })
  const during = frame(document, 500)!
  expect(during.displacement.z).toBeCloseTo(1)
  expect(during.displacement.yaw).toBeCloseTo(Math.PI / 4)
  const after = frame(document, 1500)!
  expect(after.displacement.x).toBeCloseTo(1)
  expect(after.displacement.z).toBeCloseTo(2)
  expect(after.displacement.yaw).toBeCloseTo(Math.PI / 2)
  const sampler = createStripSampler(model)
  try {
    sampler.applyFrame(document, clipFor, 500, during)
    expect(root.position.z).toBeCloseTo(0)
    expect(root.quaternion.y).toBeCloseTo(0)
  } finally {
    sampler.dispose()
  }
})

test.each([2250, 3500])(
  'one-frame exports at %i ms include completed masks of ongoing and completed travel',
  (time) => {
    const {frame, model, clipFor} = rig()
    const mask: AnimationStrip = {
      ...walk,
      id: 'mask',
      assetId: 'cover',
      startMs: 500,
      repeat: 1,
      rootMotion: {mode: 'inPlace'},
    }
    const document = layers({...walk, playbackCurve: [0.42, 0, 0.58, 1]}, mask)
    const assets = new Set(
      exportStrips({kind: 'tracks', document}, time, time).map(
        (s) => s.assetId,
      ),
    )
    const exported = evaluateRootMotion(
      model,
      document,
      (id) => (assets.has(id) ? clipFor(id) : undefined),
      time,
      undefined,
      1,
    )
    expect(exported?.displacement).toEqual(frame(document, time)?.displacement)
  },
)

test('legacy playback remains unchanged and explicitly opted-in standalone actions loop without writing strips', () => {
  const {frame, model, clipFor, root} = rig()
  const legacy: AnimationTrackState = {kind: 'legacy'}
  expect(playbackState(legacy, 'walk', '', 1)).toBe(legacy)
  expect(playbackState(legacy, 'walk', 'broken', 1)).toBe(legacy)
  const settings = JSON.stringify({mode: 'auto'})
  const opted = playbackState(legacy, 'walk', settings, 1)
  if (opted.kind !== 'tracks') throw new Error('Expected an implicit strip')
  expect(frame(opted.document, 4750)?.displacement.z).toBeCloseTo(9.5)
  expect(legacy).toEqual({kind: 'legacy'})

  const document = layers({...walk, rootMotion: undefined})
  const state: AnimationTrackState = {kind: 'tracks', document}
  expect(playbackState(state, 'walk', settings, 1)).toBe(state)
  expect(frame(document, 500)).toBeUndefined()
  const sampler = createStripSampler(model)
  try {
    sampler.applyFrame(document, clipFor, 500)
    expect(root.position.z).toBeCloseTo(1)
  } finally {
    sampler.dispose()
  }
})

test('eased strides keep the hand pose and accumulated root motion in phase across seeks', () => {
  const {model, frame, clipFor, hand} = rig()
  const sampler = createStripSampler(model)
  const document = layers({...walk, playbackCurve: [1 / 3, 0, 2 / 3, 1 / 3]})
  try {
    for (const ms of [1500, 500, 2500]) {
      const motion = frame(document, ms)!
      expect(motion.displacement.z).toBeCloseTo(2 * Math.floor(ms / 1000) + 0.5)
      sampler.applyFrame(document, clipFor, ms, motion)
      expect(hand.position.x).toBeCloseTo(0.25)
    }
    expect(frame(document, 3000)!.displacement.z).toBeCloseTo(6)
  } finally {
    sampler.dispose()
  }
})

test('fading layers blend travel before extraction, ignore muted assets and export the same completed distance', () => {
  const {model, root, frame, clipFor} = rig()
  const cover: AnimationStrip = {
    ...walk,
    id: 'cover',
    assetId: 'cover',
    repeat: 1,
    blendInMs: 500,
    blendOutMs: 500,
    rootMotion: {mode: 'inPlace'},
  }
  const document = layers(walk, cover, {
    ...walk,
    id: 'disabled',
    assetId: 'turn',
  })
  document.tracks[2]!.mute = true
  const sampler = createStripSampler(model)
  try {
    for (const [ms, distance] of [
      [1500, 2],
      [500, 0.5],
      [250, 0.375],
      [1000, 1],
      [500, 0.5],
    ]) {
      const preview = frame(document, ms)!
      expect(preview.displacement.z).toBeCloseTo(distance)
      expect(preview.displacement.yaw).toBe(0)
      sampler.resetBase()
      sampler.applyFrame(document, clipFor, ms, preview)
      expect(root.position.z).toBeCloseTo(0)
      const assets = exportStrips({kind: 'tracks', document}, ms, ms).map(
        (s) => s.assetId,
      )
      expect(assets).not.toContain('turn')
      const exported = evaluateRootMotion(
        model,
        document,
        (id) => (assets.includes(id) ? clipFor(id) : undefined),
        ms,
        undefined,
        1,
      )
      expect(exported?.displacement).toEqual(preview.displacement)
    }
  } finally {
    sampler.dispose()
  }
})

test('replace and additive layers affect travel at their own weight, including solo exports', () => {
  const {frame} = rig()
  const upper = {...walk, id: 'overlay', assetId: 'cover', influence: 0.5}
  const document = layers(walk, upper)
  document.tracks[1]!.blend = 'additive'
  document.tracks[1]!.influence = 0.5
  expect(frame(document, 1000)?.displacement.z).toBeCloseTo(2.5)
  const solo = layers(walk, upper)
  solo.tracks[1]!.solo = true
  expect(frame(solo, 1000)?.displacement.z).toBeCloseTo(1)
  expect(exportStrips({kind: 'tracks', document: solo}, 1000, 1100)).toEqual([
    upper,
  ])
})

test('a muted stack keeps the authored base pose without activating the legacy clip', () => {
  const {model, root, frame} = rig()
  const document = layers(walk)
  document.tracks[0]!.mute = true
  const state: AnimationTrackState = {kind: 'tracks', document}
  expect(playbackState(state, 'turn', '{"mode":"auto"}', 1)).toBe(state)
  expect(frame(document, 500)).toBeUndefined()
  expect(exportStrips(state, 500, 500)).toEqual([])
  const sampler = createStripSampler(model)
  const load = jest.fn()
  try {
    applyAnimationStripFrame(sampler, state, load, 500, () => {
      root.position.z = 3
    })
    expect(load).not.toHaveBeenCalled()
    expect(root.position.z).toBe(3)
  } finally {
    sampler.dispose()
  }
})

test('an upper-body override cannot suppress travel or take over foot placement', () => {
  const {frame, model, clipFor, root, hand} = rig()
  const upper: AnimationStrip = {
    ...walk,
    id: 'upper',
    startMs: 500,
    mask: 'upper_body',
    rootMotion: {mode: 'inPlace'},
  }
  const document = layers(walk, upper)
  const preview = frame(document, 750)!
  expect(preview.footOwner).toBe(walk)
  expect(preview.samples.has(upper)).toBe(false)
  expect(preview.displacement.z).toBeCloseTo(1.5)
  const sampler = createStripSampler(model)
  try {
    sampler.applyFrame(document, clipFor, 750, preview)
    expect(root.position.z).toBeCloseTo(0)
    expect(hand.position.x).toBeCloseTo(0.25)
  } finally {
    sampler.dispose()
  }
  const partial = layers(walk, {...upper, mask: {weights: {Hips: 0.25}}})
  expect(frame(partial, 750)?.displacement.z).toBeCloseTo(1.375)
})

test('auto fades integrate travel across the overlap on direct seek and one-frame export', () => {
  const {frame, model, clipFor} = rig()
  const cover: AnimationStrip = {
    ...walk,
    id: 'cover',
    assetId: 'cover',
    startMs: 500,
    repeat: 1,
    autoCrossfade: true,
    rootMotion: {mode: 'inPlace'},
  }
  const document = layers({...walk, repeat: 1}, cover)
  for (const [time, distance] of [
    [1600, 1.5],
    [750, 1.375],
    [500, 1],
    [1250, 1.5],
  ] as const) {
    const assets = new Set(
      exportStrips({kind: 'tracks', document}, time, time).map(
        (s) => s.assetId,
      ),
    )
    const result = evaluateRootMotion(
      model,
      document,
      (id) => (assets.has(id) ? clipFor(id) : undefined),
      time,
      undefined,
      1,
    )
    expect(frame(document, time)?.displacement.z).toBeCloseTo(distance)
    expect(result?.displacement.z).toBeCloseTo(distance)
  }
})
