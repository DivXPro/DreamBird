import {
  AnimationClip,
  Bone,
  Group,
  Quaternion,
  QuaternionKeyframeTrack,
  Vector3,
  VectorKeyframeTrack,
} from 'three'
import type {AnimationTrackState} from './model'
import {parseAnimationTracks} from './model'
import {applyAnimationStripFrame, createStripSampler} from './sampler'
import {hasRootTravel} from './rootTravel'

test('samples an absolute frame after an earlier frame, a later frame and a pose override', () => {
  const model = new Group()
  const hip = new Bone()
  hip.name = 'Hip'
  hip.position.set(3, 3, 3)
  model.add(hip)
  const movement = new AnimationClip('Walk', 4, [
    new VectorKeyframeTrack('Hip.position', [0, 4], [0, 0, 0, 4, 8, 12]),
    new QuaternionKeyframeTrack(
      'Hip.quaternion',
      [0, 4],
      [0, 0, 0, 1, 0, 1, 0, 0],
    ),
  ])
  const sampler = createStripSampler(model)
  sampler.apply(movement, 2.5)
  const expected = [...hip.position.toArray(), ...hip.quaternion.toArray()]
  expect(hip.position.toArray()).toEqual([2.5, 5, 7.5])
  sampler.apply(movement, 0)
  sampler.apply(movement, 3)
  hip.position.set(9, 9, 9)
  sampler.apply(movement, 2.5)
  expect([...hip.position.toArray(), ...hip.quaternion.toArray()]).toEqual(
    expected,
  )
  hip.scale.setScalar(5)
  sampler.resetBase()
  expect(hip.position.toArray()).toEqual([3, 3, 3])
  expect(hip.scale.toArray()).toEqual([1, 1, 1])
  sampler.dispose()
})

test('samples without writing the model and applies the returned pose explicitly', () => {
  const model = new Group()
  const hip = new Bone()
  hip.name = 'Hip'
  hip.position.set(3, 3, 3)
  model.add(hip)
  const movement = new AnimationClip('Walk', 4, [
    new VectorKeyframeTrack('Hip.position', [0, 4], [0, 0, 0, 4, 8, 12]),
    new VectorKeyframeTrack('Hip.scale', [0, 4], [1, 1, 1, 5, 5, 5]),
    new QuaternionKeyframeTrack(
      'Hip.quaternion',
      [0, 4],
      [0, 0, 0, 1, 0, 1, 0, 0],
    ),
  ])
  const sampler = createStripSampler(model)

  const pose = sampler.sample(movement, 2.5)
  expect(hip.position.toArray()).toEqual([3, 3, 3])

  sampler.applyPose(pose)
  const captured = sampler.capturePose()
  const quaternion = hip.quaternion.toArray()
  sampler.sample(movement, 3)
  sampler.apply(movement, 1)

  for (const snapshot of [pose, captured]) {
    expect(snapshot.get('Hip')?.position?.toArray()).toEqual([2.5, 5, 7.5])
    expect(snapshot.get('Hip')?.quaternion?.toArray()).toEqual(quaternion)
    expect(snapshot.get('Hip')?.scale?.toArray()).toEqual([3.5, 3.5, 3.5])
  }
  pose.get('Hip')?.position?.setScalar(0)
  expect(captured.get('Hip')?.position?.toArray()).toEqual([2.5, 5, 7.5])
  expect(hip.position.toArray()).toEqual([1, 2, 3])

  sampler.applyPose(captured)
  expect(hip.position.toArray()).toEqual([2.5, 5, 7.5])
  sampler.dispose()
})

test('keeps base channels when a single strip only drives position', () => {
  const model = new Group()
  const hip = new Bone()
  hip.name = 'Hip'
  hip.position.set(3, 3, 3)
  model.add(hip)
  const movement = new AnimationClip('Walk', 4, [
    new VectorKeyframeTrack('Hip.position', [0, 4], [0, 0, 0, 4, 8, 12]),
  ])
  const state: AnimationTrackState = {
    kind: 'tracks',
    document: {
      version: 1,
      tracks: [
        {
          id: 'track',
          strips: [
            {
              id: 'walk',
              assetId: 'walk-asset',
              startMs: 1000,
              sourceInMs: 500,
              sourceOutMs: 3500,
            },
          ],
        },
      ],
    },
  }
  const sampler = createStripSampler(model)
  const baseQuaternion = new Quaternion().setFromAxisAngle(
    new Vector3(0, 1, 0),
    Math.PI / 2,
  )

  applyAnimationStripFrame(
    sampler,
    state,
    (assetId) => (assetId === 'walk-asset' ? movement : undefined),
    2500,
    () => {
      hip.quaternion.copy(baseQuaternion)
    },
  )

  expect(hip.position.toArray()).toEqual([2, 4, 6])
  expect(hip.quaternion.toArray()).toEqual(baseQuaternion.toArray())
  sampler.dispose()
})

test('applies scene pose overlays after the bone action layer', () => {
  const model = new Group()
  const hip = new Bone()
  hip.name = 'Hip'
  hip.position.set(3, 3, 3)
  model.add(hip)
  const movement = new AnimationClip('Walk', 4, [
    new VectorKeyframeTrack('Hip.position', [0, 4], [0, 0, 0, 4, 8, 12]),
  ])
  const state: AnimationTrackState = {
    kind: 'tracks',
    document: {
      version: 1,
      tracks: [
        {
          id: 'track',
          strips: [
            {
              id: 'walk',
              assetId: 'walk-asset',
              startMs: 0,
              sourceInMs: 0,
              sourceOutMs: 4000,
            },
          ],
        },
      ],
    },
  }
  const sampler = createStripSampler(model)
  const scenePose = new Quaternion().setFromAxisAngle(
    new Vector3(0, 1, 0),
    Math.PI / 2,
  )

  applyAnimationStripFrame(
    sampler,
    state,
    (assetId) => (assetId === 'walk-asset' ? movement : undefined),
    2500,
    () => {
      hip.position.set(1, 1, 1)
    },
    () => {
      hip.quaternion.copy(scenePose)
    },
  )

  // 位置归动作片段，旋转归后执行的场景姿势覆盖层。
  expect(hip.position.toArray()).toEqual([2.5, 5, 7.5])
  expect(hip.quaternion.toArray()).toEqual(scenePose.toArray())
  sampler.dispose()
})

test('combines repeated and offset samples of a shared clip with a sparse edit across seeks', () => {
  const model = new Group()
  const hip = new Bone()
  hip.name = 'Hip'
  hip.position.setScalar(7)
  const hand = new Bone()
  hand.name = 'Hand'
  hip.add(hand)
  model.add(hip)

  const movement = new AnimationClip('Walk', 4, [
    new VectorKeyframeTrack('Hip.position', [0, 4], [0, 0, 0, 4, 0, 0]),
    new VectorKeyframeTrack('Hand.position', [0, 4], [0, 0, 0, 0, 4, 0]),
  ])
  const edited = {
    id: 'edited',
    assetId: 'walk-asset',
    startMs: 0,
    sourceInMs: 0,
    sourceOutMs: 1000,
    repeat: 3,
    actionId: 'edit',
  }
  const offset = {
    id: 'offset',
    assetId: 'walk-asset',
    startMs: 3000,
    sourceInMs: 2000,
    sourceOutMs: 3000,
  }
  const state = parseAnimationTracks(
    JSON.stringify({
      version: 2,
      tracks: [
        {id: 'edited-track', strips: [edited]},
        {id: 'offset-track', strips: [offset]},
        {
          id: 'object-track',
          kind: 'object',
          strips: [
            {...offset, id: 'object', sourceInMs: 3000, sourceOutMs: 4000},
          ],
        },
      ],
      actions: [
        {
          id: 'edit',
          channels: [
            {
              kind: 'bone',
              boneName: 'Hip',
              keys: [
                {
                  id: 'start',
                  timeMs: 0,
                  value: {
                    position: {x: 10, y: 0, z: 0},
                    quaternion: {x: 0, y: 0, z: 0, w: 1},
                    scale: {x: 1, y: 1, z: 1},
                  },
                },
                {
                  id: 'end',
                  timeMs: 1000,
                  value: {
                    position: {x: 14, y: 0, z: 0},
                    quaternion: {x: 0, y: 1, z: 0, w: 0},
                    scale: {x: 3, y: 3, z: 3},
                  },
                },
              ],
            },
          ],
        },
      ],
    }),
  )
  expect(state.kind).toBe('tracks')
  const sampler = createStripSampler(model)
  for (const [timeMs, hipX, handY, hipScale, hipRotation] of [
    [3250, 2.25, 2.25, 1, 0],
    [4000, 7, 0, 1, 0],
    [2250, 11, 0.25, 1.5, Math.PI / 4],
    [3000, 2, 2, 1, 0],
    [1250, 11, 0.25, 1.5, Math.PI / 4],
    [3250, 2.25, 2.25, 1, 0],
  ]) {
    applyAnimationStripFrame(
      sampler,
      state,
      (assetId) => (assetId === 'walk-asset' ? movement : undefined),
      timeMs,
      () => hand.scale.setScalar(2),
    )
    expect(hip.position.x).toBe(hipX)
    expect(hand.position.y).toBe(handY)
    expect(hip.scale.toArray()).toEqual([hipScale, hipScale, hipScale])
    expect(hip.quaternion.y).toBeCloseTo(Math.sin(hipRotation / 2))
    expect(hand.scale.toArray()).toEqual([2, 2, 2])
  }
  sampler.dispose()
})

test('distinguishes root travel from a returning hip sway and its vertical motion', () => {
  const actor = new Group()
  const root = new Bone()
  root.name = 'Hip'
  actor.add(root)
  const walk = new AnimationClip('Walk', 1, [
    new VectorKeyframeTrack(
      'Hip.position',
      [0, 0.5, 1],
      [0, 0, 0, 0.1, 1, 0, 0, 0.1, 0],
    ),
  ])
  const travel = new AnimationClip('Travel', 1, [
    new VectorKeyframeTrack('Hip.position', [0, 1], [0, 0, 0, 0, 0, 2]),
  ])
  expect(hasRootTravel(actor, walk)).toBe(false)
  expect(hasRootTravel(actor, travel)).toBe(true)
})

test.each(['replace', 'additive'] as const)(
  'applies %s relative to the lower pose and seeks independently of earlier samples',
  (blend) => {
    const model = new Group()
    const hip = new Bone()
    hip.name = 'Hip'
    model.add(hip)
    const base = new AnimationClip('base', 2, [
      new VectorKeyframeTrack('Hip.position', [0, 2], [10, 0, 0, 10, 0, 0]),
      new VectorKeyframeTrack('Hip.scale', [0, 2], [2, 2, 2, 2, 2, 2]),
    ])
    const overlay = new AnimationClip('wave', 2, [
      new VectorKeyframeTrack('Hip.position', [0, 2], [2, 0, 0, 10, 0, 0]),
      new VectorKeyframeTrack('Hip.scale', [0, 2], [1, 1, 1, 5, 5, 5]),
      new QuaternionKeyframeTrack(
        'Hip.quaternion',
        [0, 2],
        [0, 0, 0, 1, 0, 1, 0, 0],
      ),
    ])
    const strip = {
      id: 'base',
      assetId: 'base',
      sourceInMs: 0,
      sourceOutMs: 2000,
      startMs: 0,
    }
    const state = parseAnimationTracks(
      JSON.stringify({
        version: 2,
        tracks: [
          {id: 'base', strips: [strip]},
          {
            id: 'wave',
            blend,
            influence: 0.5,
            strips: [
              {
                ...strip,
                id: 'wave',
                assetId: 'wave',
                sourceInMs: 500,
                blendInMs: 500,
              },
            ],
          },
        ],
      }),
    )
    const sampler = createStripSampler(model)
    const apply = (ms: number) =>
      applyAnimationStripFrame(
        sampler,
        state,
        (id) => (id === 'base' ? base : overlay),
        ms,
        () => {},
      )
    try {
      for (const ms of [500, 1000, 0, 500]) {
        apply(ms)
        if (ms === 0) expect(hip.position.x).toBeCloseTo(10)
        if (ms !== 500) continue
        expect(hip.position.x).toBeCloseTo(blend === 'replace' ? 8 : 11)
        expect(hip.scale.x).toBeCloseTo(2.5)
        expect(hip.quaternion.angleTo(new Quaternion())).toBeCloseTo(
          blend === 'replace' ? Math.PI / 4 : Math.PI / 8,
        )
      }
      expect(sampler.sample(overlay, 1).get('Hip')?.position?.x).toBeCloseTo(6)
    } finally {
      sampler.dispose()
    }
  },
)

test.each(['replace', 'additive'] as const)(
  'a %s strip combines the automatic fade with custom weights on edited and source bones',
  (blend) => {
    const model = new Group()
    const hip = Object.assign(new Bone(), {name: 'Hips'})
    const hand = Object.assign(new Bone(), {name: 'RightHand'})
    const head = Object.assign(new Bone(), {name: 'Head'})
    model.add(hip, hand, head)
    const clip = (id: string, start: number, end: number) =>
      new AnimationClip(
        id,
        1,
        [hip, hand, head].map(
          (b) =>
            new VectorKeyframeTrack(
              b.name + '.position',
              [0, 1],
              [start, 0, 0, end, 0, 0],
            ),
        ),
      )
    const base = clip('walk', 10, 10)
    const overlay = clip('wave', 2, 18)
    const strip = {
      id: 'walk',
      assetId: 'walk',
      startMs: 0,
      sourceInMs: 0,
      sourceOutMs: 1000,
    }
    const state = parseAnimationTracks(
      JSON.stringify({
        version: 2,
        tracks: [
          {id: 'base', strips: [strip]},
          {
            id: 'overlay',
            blend,
            strips: [
              {
                ...strip,
                id: 'wave',
                assetId: 'wave',
                actionId: 'edit',
                startMs: 500,
                autoCrossfade: true,
                mask: {weights: {RightHand: 0.5, Head: 1}},
              },
            ],
          },
        ],
        actions: [
          {
            id: 'edit',
            channels: [
              {
                kind: 'bone',
                boneName: 'RightHand',
                keys: [0, 1000].map((timeMs) => ({
                  id: String(timeMs),
                  timeMs,
                  value: {
                    position: {x: 4 + timeMs * 0.032, y: 0, z: 0},
                    quaternion: {x: 0, y: 0, z: 0, w: 1},
                    scale: {x: 1, y: 1, z: 1},
                  },
                })),
              },
            ],
          },
        ],
      }),
    )
    expect(state.kind).toBe('tracks')
    const sampler = createStripSampler(model)
    try {
      for (const time of [750, 1100, 500, 750]) {
        applyAnimationStripFrame(
          sampler,
          state,
          (id) => (id === 'walk' ? base : overlay),
          time,
          () => {},
        )
        if (time === 1100) expect(hip.position.x).toBe(0)
        if (time !== 750) continue
        expect(hip.position.x).toBe(10)
        expect(head.position.x).toBeCloseTo(blend === 'replace' ? 8 : 12)
        expect(hand.position.x).toBeCloseTo(blend === 'replace' ? 10.5 : 12)
      }
    } finally {
      sampler.dispose()
    }
  },
)
