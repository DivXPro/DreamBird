import {
  AnimationClip,
  Bone,
  BoxGeometry,
  Group,
  Matrix4,
  Quaternion,
  Mesh,
  Vector3,
  VectorKeyframeTrack,
} from 'three'
import {createPlacementTransform} from '../placementTransform'
import {createStripSampler} from '../animationStrips/sampler'
import type {AnimationStrip, AnimationTracks} from '../animationStrips/model'
import {evaluateRootMotion} from './evaluate'
import {footPlant} from './plant'
import {groundAt, type SurfaceSamplers} from './ground'
import type {Object3D} from 'three'
import {prepareFootPass} from './feet'
import type {FootPlacementSettings} from './types'
import type {CharacterPathEvaluation} from '../characterPaths'

function character() {
  const actor = new Group(),
    model = new Group(),
    hips = new Bone()
  actor.add(model)
  model.add(hips)
  hips.name = 'Hips'
  hips.position.y = 1
  for (const side of ['Left', 'Right']) {
    const hip = new Bone(),
      knee = new Bone(),
      foot = new Bone()
    hip.name = side + 'UpLeg'
    knee.name = side + 'Leg'
    foot.name = side + 'Foot'
    hip.position.x = side === 'Left' ? -0.1 : 0.1
    knee.position.set(0, -0.45, 0.12)
    foot.position.set(0, -0.45, -0.12)
    hips.add(hip)
    hip.add(knee)
    knee.add(foot)
  }
  const clip = new AnimationClip('step', 1, [
    new VectorKeyframeTrack('Hips.position', [0, 1], [0, 1, 0, 0, 1, 0.2]),
  ])
  const clipFor = () => clip
  const sampler = createStripSampler(model)
  const update = createPlacementTransform()
  const world = () =>
    model.getObjectByName('LeftFoot')!.getWorldPosition(new Vector3())
  const render = (
    timeMs: number,
    footPlacement: FootPlacementSettings,
    surfaces: ReadonlySet<Object3D> = new Set(),
    samplers?: SurfaceSamplers,
    mask?: AnimationStrip['mask'],
  ) => {
    const strip: AnimationStrip = {
      id: 's',
      assetId: 'walk',
      startMs: 0,
      sourceInMs: 0,
      sourceOutMs: 1000,
      repeat: 2,
      mask,
      rootMotion: {mode: 'auto', footPlacement},
    }
    const document: AnimationTracks = {
      version: 2,
      tracks: [{id: 'track', strips: [strip]}],
    }
    const motion = evaluateRootMotion(
      model,
      document,
      clipFor,
      timeMs,
      undefined,
      1,
    )!
    const pass = prepareFootPass({
      model,
      motion,
      clipFor,
      values: {},
      modelScale: 1,
      supportsOrientation: true,
      state: {kind: 'tracks', document},
      timeMs,
    })
    sampler.resetBase()
    sampler.applyFrame(document, clipFor, timeMs, motion)
    update(actor, {}, undefined, undefined, 0, true, true, motion)
    pass?.(actor, surfaces, undefined, samplers)
    return {
      pos: world(),
      rotation: model
        .getObjectByName('LeftFoot')!
        .getWorldQuaternion(new Quaternion()),
      actor: actor.position.clone(),
      sample: motion.samples.get(strip)!,
      strip,
    }
  }
  return {render, dispose: sampler.dispose}
}

test('a world lock cancels horizontal slip without altering the actor, and is independent of seek order', () => {
  const {render, dispose} = character()
  try {
    const unlocked = render(750, {mode: 'off'})
    const lock = {mode: 'lock' as const, groundHeight: 0.1}
    const a = render(750, lock)
    expect(a.actor.z).toBeCloseTo(0.15)
    expect(a.actor).toEqual(unlocked.actor)
    expect(unlocked.pos.z).toBeCloseTo(0.15)
    expect(a.pos.z).toBeCloseTo(0, 5)
    expect(a.pos.y).toBeCloseTo(0.2, 5)
    expect(render(200, lock).pos.distanceTo(a.pos)).toBeLessThan(1e-5)
    expect(render(750, {...lock, strength: 0}).pos).toEqual(unlocked.pos)
    expect(render(750, lock).pos).toEqual(a.pos)
    const ground = render(750, {mode: 'ground', groundHeight: 0.1})
    expect(ground.pos.z).toBeCloseTo(unlocked.pos.z)
    expect(ground.pos.y).toBeCloseTo(0.2, 5)
    expect(render(750, {...lock, strength: 0.5}).pos.z).toBeCloseTo(0.075, 5)
  } finally {
    dispose()
  }
})

test('scene ground ray skips self and invisible meshes and follows the step normal', () => {
  const actor = new Group(),
    self = new Mesh(new BoxGeometry(1, 0.1, 1)),
    floor = new Mesh(new BoxGeometry(3, 0.2, 3))
  self.position.y = 0.3
  actor.add(self)
  floor.rotation.z = Math.PI / 6
  actor.updateMatrixWorld(true)
  floor.updateMatrixWorld(true)
  const surfaces = new Set([actor, floor])
  const sample = () => groundAt(new Vector3(0, 0.1, 0), -0.1, actor, surfaces)
  expect(sample().height).toBeCloseTo(0.1 / Math.cos(Math.PI / 6))
  expect(sample().normal.x).toBeCloseTo(-0.5)
  floor.visible = false
  expect(sample().height).toBe(-0.1)
})

test('contacts spanning the loop boundary keep a single anchor and fade around liftoff', () => {
  const {render, dispose} = character()
  try {
    const {sample, strip} = render(200, {mode: 'off'})
    const foot = {
      contacts: [
        {startMs: 0, endMs: 200},
        {startMs: 800, endMs: 1000},
      ],
    }
    const at = (time: number) =>
      footPlant(
        foot,
        strip,
        {...sample, sourceMs: time % 1000},
        time,
        undefined,
        1,
        60,
      )
    expect(at(100)?.anchorMs).toBe(0)
    expect(at(950)).toEqual({anchorMs: 800, weight: 1})
    expect(at(1050)).toEqual(at(950))
    expect(at(1170)?.weight).toBeCloseTo(0.5)
    expect(at(1300)).toBeUndefined()
  } finally {
    dispose()
  }
})

test.each(['distance', 'speed'] as const)(
  'inverts signed %s matching through a pause and reversal',
  (synchronization) => {
    const {render, dispose} = character()
    try {
      const {sample, strip} = render(200, {mode: 'off'})
      strip.rootMotion = {mode: 'auto', synchronization}
      const foot = {contacts: [{startMs: 200, endMs: 600}]}
      const phase = (t: number) => (t < 500 ? t : t < 700 ? 500 : 1200 - t)
      const path = {
        status: 'active',
        clip: {
          startMs: 0,
          endMs: 1000,
          progressCurve: [0, 0.5, 0.7, 1].map((time) => ({time})),
        },
        motion: {
          firstStartMs: 0,
          influence: 1,
          distanceBetween: (a: number, b: number) =>
            ((phase(b) - phase(a)) * sample.analysis.distance) / 1000,
        },
      } as CharacterPathEvaluation
      for (const t of [400, 650, 800, 450]) {
        const state = footPlant(
          foot,
          strip,
          {...sample, sourceMs: phase(t)},
          t,
          path,
          1,
          30,
        )
        expect(state?.anchorMs).toBeCloseTo(200, 2)
      }
    } finally {
      dispose()
    }
  },
)

test('locks to the support at touchdown across yaw, lift and translation without advancing the actor', () => {
  const {render, dispose} = character()
  const platform = new Group().add(new Mesh(new BoxGeometry(0.28, 0.1, 0.12)))
  const surfaces = new Set([platform])
  const initial = new Matrix4()
  const samplers = new Map<Object3D, (time: number) => Matrix4>([
    [
      platform,
      (ms) => {
        expect(ms).toBe(0)
        return initial
      },
    ],
  ])
  const settings = {
    mode: 'lock',
    surface: 'scene',
    lockSpace: 'surface',
  } as const
  function sample(time: number) {
    platform.rotation.y = ((Math.PI / 2) * time) / 750
    platform.position.set(
      (0.12 * time) / 750,
      (0.05 * time) / 750,
      (0.02 * time) / 750,
    )
    platform.updateMatrixWorld(true)
    return render(time, settings, surfaces, samplers)
  }
  try {
    const current = sample(750)
    expect(current.pos.x).toBeCloseTo(0.12, 5)
    expect(current.pos.y).toBeCloseTo(0.2, 5)
    expect(current.pos.z).toBeCloseTo(0.12, 5)
    expect(current.rotation.angleTo(platform.quaternion)).toBeLessThan(0.001)
    expect(current.actor.z).toBeCloseTo(0.15)
    const fixed = render(
      750,
      {mode: 'lock', surface: 'scene'},
      surfaces,
      samplers,
    )
    expect(fixed.pos.x).toBeCloseTo(-0.1)
    expect(fixed.pos.z).toBeCloseTo(0)
    expect(sample(0).pos.x).toBeCloseTo(-0.1)
    sample(350)
    expect(sample(750).pos.distanceTo(current.pos)).toBeLessThan(1e-5)
    expect(initial.equals(new Matrix4())).toBe(true)
    const plane = render(
      750,
      {...settings, surface: 'plane'},
      surfaces,
      samplers,
    )
    expect(plane.pos.distanceTo(fixed.pos)).toBeLessThan(1e-5)
  } finally {
    dispose()
  }
})

test('chooses the nearest surface at touchdown, ignores later arrivals and preserves the platform transform', () => {
  const scene = new Group(),
    actor = new Group()
  const base = new Mesh(new BoxGeometry(2, 0.1, 2))
  const platform = new Group().add(new Mesh(new BoxGeometry(1, 0.2, 1)))
  const intruder = new Mesh(new BoxGeometry(1, 0.4, 1))
  const otherScene = new Mesh(new BoxGeometry(1, 0.6, 1))
  scene.add(actor, base, platform, intruder)
  platform.position.set(3, 0.25, 0)
  platform.rotation.z = Math.PI / 6
  platform.scale.set(1, 2, 1)
  scene.updateMatrixWorld(true)
  const before = platform.matrixWorld.clone()
  const surfaces = new Set([base, platform, intruder, otherScene])
  const samplers = new Map<Object3D, () => Matrix4>([
    [platform, () => new Matrix4()],
    [intruder, () => new Matrix4().makeTranslation(4, 0, 0)],
  ])
  const hit = () =>
    groundAt(new Vector3(0, 0.1, 0), -1, actor, surfaces, {
      samplers,
      timeMs: 120,
    })
  const support = hit()
  expect(
    support.point!.distanceTo(new Vector3(0, 0.1, 0).applyMatrix4(before)),
  ).toBeLessThan(1e-6)
  expect(support.normal.x).toBeCloseTo(-0.5)
  expect(support.rotation!.angleTo(platform.quaternion)).toBeLessThan(1e-5)
  expect(platform.matrixWorld.equals(before)).toBe(true)
  platform.visible = false
  expect(hit().height).toBeCloseTo(0.05)
  platform.visible = true
  samplers.set(platform, () => new Matrix4().makeScale(1, 0, 1))
  expect(hit().height).toBeCloseTo(0.05)
  base.visible = false
  expect(hit().height).toBe(-1)
})

test('an eased contact spanning a loop resolves to its original scene-time anchor', () => {
  const {render, dispose} = character()
  try {
    const {sample, strip} = render(200, {mode: 'off'})
    strip.playbackCurve = [1 / 3, 0, 2 / 3, 1 / 3]
    const foot = {
      contacts: [
        {startMs: 0, endMs: 100},
        {startMs: 640, endMs: 1000},
      ],
    }
    for (const ms of [900, 1100]) {
      const sourceMs = 1000 * ((ms % 1000) / 1000) ** 2
      expect(
        footPlant(foot, strip, {...sample, sourceMs}, ms, undefined, 1, 0)
          ?.anchorMs,
      ).toBeCloseTo(800, 2)
    }
  } finally {
    dispose()
  }
})

test('foot lock leaves excluded chains untouched and follows the weakest joint weight', () => {
  const {render, dispose} = character()
  try {
    const lock = {mode: 'lock' as const, groundHeight: 0.1}
    const masked = (mask: AnimationStrip['mask']) =>
      render(750, lock, undefined, undefined, mask).pos.z
    expect(masked('lower_body')).toBeCloseTo(0, 5)
    expect(masked({weights: {Hips: 1, LeftUpLeg: 1, LeftFoot: 1}})).toBeCloseTo(
      0.15,
      5,
    )
    expect(
      masked({weights: {Hips: 1, LeftUpLeg: 1, LeftLeg: 0.5, LeftFoot: 1}}),
    ).toBeCloseTo(0.075, 5)
  } finally {
    dispose()
  }
})
