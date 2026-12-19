import {
  AnimationClip,
  Bone,
  Group,
  Quaternion,
  QuaternionKeyframeTrack,
  Vector3,
  VectorKeyframeTrack,
} from 'three'
import {
  parseAnimationTracks,
  type AnimationTracks,
} from '../animationStrips/model'
import {createStripSampler} from '../animationStrips/sampler'
import {evaluateRootMotion} from '../rootMotion/evaluate'
import {planTransition} from './transition'

const A = {id: 'a', assetId: 'a', startMs: 0, sourceInMs: 0, sourceOutMs: 1000}
const B = {...A, id: 'b', assetId: 'b', startMs: 1000}
const document: AnimationTracks = {
  version: 1,
  tracks: [{id: 'track', strips: [A, B]}],
}
const options = {
  fromStripId: 'a',
  toStripId: 'b',
  blendMs: 200,
  phaseWindowMs: 300,
}

function rig() {
  const model = new Group()
  const joint = (name: string, y = 0) => {
    const bone = new Bone()
    bone.name = name
    bone.position.y = y
    return bone
  }
  const root = joint('pelvis', 1)
  model.add(root)
  const arm = joint('arm')
  root.add(arm)
  const a = new AnimationClip('a', 1, [
    new VectorKeyframeTrack('pelvis.position', [0, 1], [0, 1, 0, 0, 1, 1]),
    new QuaternionKeyframeTrack('pelvis.quaternion', [0], [0, 0, 0, 1]),
    new QuaternionKeyframeTrack('arm.quaternion', [0], [0, 0, 0, 1]),
  ])
  const b = new AnimationClip('b', 1, [
    new VectorKeyframeTrack('pelvis.position', [0, 1], [9, 3, 4, 10, 3, 4]),
    new QuaternionKeyframeTrack(
      'pelvis.quaternion',
      [0],
      [0, Math.SQRT1_2, 0, Math.SQRT1_2],
    ),
    new QuaternionKeyframeTrack(
      'arm.quaternion',
      [0, 0.2, 1],
      [0, 1, 0, 0, 0, 0, 0, 1, 0, 1, 0, 0],
    ),
  ])
  const clipFor = (id: string) => (id === 'a' ? a : b)
  return {model, root, clipFor, a, b, joint}
}

test.each([false, true])(
  'matches root and heading with phase trim, reverse stack %s',
  (reverse) => {
    const {model, root, clipFor} = rig()
    const before: AnimationTracks = reverse
      ? {
          version: 2,
          tracks: [
            {id: 'first', strips: [{...B, startMs: 800}]},
            {id: 'second', strips: [A]},
          ],
        }
      : document
    const original = JSON.stringify(before)
    const plan = planTransition(model, before, clipFor, options)
    expect(JSON.stringify(before)).toBe(original)
    expect(root.position.toArray()).toEqual([0, 1, 0])
    expect(plan.result.phaseMs).toBeCloseTo(200)
    expect(plan.result.offset.yaw).toBeCloseTo(-Math.PI / 2)
    const state = parseAnimationTracks(plan.raw)
    if (state.kind !== 'tracks') throw new Error('Invalid saved transition')
    expect(state.document.tracks).toHaveLength(2)
    const sampler = createStripSampler(model)
    for (const ms of [1000, 799, 900, 1250, 800, 1000]) {
      const motion = evaluateRootMotion(
        model,
        state.document,
        clipFor,
        ms,
        undefined,
        1,
      )!
      sampler.resetBase()
      sampler.applyFrame(state.document, clipFor, ms, motion)
      expect(root.position.distanceTo(new Vector3(0, 1, 0))).toBeCloseTo(0)
      expect(root.quaternion.angleTo(new Quaternion())).toBeCloseTo(0)
      expect(motion.displacement.z).toBeCloseTo(ms / 1000)
      expect(motion.displacement.x).toBeCloseTo(0)
    }
    sampler.dispose()
  },
)

test('matches the supporting foot before minimizing joint angle error', () => {
  const {model, root, a, b, clipFor, joint} = rig()
  for (const side of ['l', 'r']) {
    const hip = joint('thigh_' + side)
    const knee = joint('calf_' + side, -0.45)
    root.add(hip)
    hip.add(knee)
    knee.add(joint('foot_' + side, -0.45))
  }
  for (const clip of [a, b]) {
    clip.tracks[0] = new VectorKeyframeTrack(
      'pelvis.position',
      [0, 1],
      [0, 1, 0, 0, 1, 0],
    )
    clip.tracks.push(
      new VectorKeyframeTrack(
        'foot_r.position',
        [0, 1],
        [0, -0.2, 0, 0, -0.2, 0],
      ),
    )
  }
  b.tracks.push(
    new VectorKeyframeTrack(
      'foot_l.position',
      [0, 0.25, 0.35, 1],
      [0, -0.2, 0, 0, -0.2, 0, 0, -0.45, 0, 0, -0.45, 0],
    ),
  )
  const {result} = planTransition(model, document, clipFor, {
    ...options,
    phaseWindowMs: 400,
  })
  expect(result.phaseMs).toBeGreaterThan(300)
  expect(result.matchedFeet).toEqual(['left'])
})

test('rejects unavailable, conflicting and malformed transitions', () => {
  const {model, clipFor} = rig()
  expect(() =>
    planTransition(model, document, () => undefined, options),
  ).toThrow(/ready/)
  expect(() =>
    planTransition(model, document, clipFor, {...options, blendMs: 1000}),
  ).toThrow(/duration/)
  expect(() =>
    planTransition(
      model,
      {
        version: 2,
        tracks: [...document.tracks, {id: 'third', strips: [{...A, id: 'c'}]}],
      },
      clipFor,
      options,
    ),
  ).toThrow(/intersects/)
  const invalid = {...B, rootAlignment: {yaw: 'bad'}}
  expect(
    parseAnimationTracks(
      JSON.stringify({version: 2, tracks: [{id: 't', strips: [invalid]}]}),
    ).kind,
  ).toBe('invalid')
})

test('shared alignment reconstructs a sampled transition and rejects invalid timing and offsets', async () => {
  const {applySharedEdits} = await import('../collaboration/domain')
  const {createLocalEditBus} = await import('../collaboration/editBus')
  const {domainFixture} = await import('../collaboration/domainFixture')
  const {bindEdit} = await import('../agent/editCommands')
  const {readScene} = await import('../collaboration/domainScene')
  const {model, clipFor} = rig()
  const state = domainFixture()
  const raw = JSON.stringify(document)
  state.sheetsById.Scene.staticOverrides.byObject.Actor.animationTracks = raw
  const plan = planTransition(model, document, clipFor, options)
  const {x, y, z, yaw} = plan.result.offset
  const command = (phase = plan.result.phaseMs, offset = [x, y, z, yaw]) =>
    bindEdit('actor', {
      operation: 'align_strips',
      args: ['a', 'b', plan.result.blendMs, phase, offset],
    })
  const apply = (phase?: number, offset?: number[]) =>
    applySharedEdits(state, [command(phase, offset)])
  const next = apply()
  expect(readScene(next.state).objects.Actor.animationTracks).toBe(plan.raw)
  expect(next.created).toEqual(['track:["actor","transition-b"]'])
  expect(next.reads).toEqual(expect.arrayContaining(['asset:a', 'asset:b']))
  expect(() => apply(-1)).toThrow()
  expect(() => apply(501)).toThrow()
  expect(() => apply(0, [0, 1, 2, Math.PI + 0.1])).toThrow()
  const scene = 'match-motion'
  const alice = createLocalEditBus({scene, actorId: 'alice', state})
  expect(await alice.submit([command()], 0)).toMatchObject({
    ok: true,
    receipt: {reversible: true},
  })
  const reopened = createLocalEditBus({
    scene,
    actorId: 'alice',
    state: undefined,
    restore: JSON.parse(JSON.stringify(alice.record())),
  })
  expect(await reopened.undo()).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toEqual(state)
  expect(await reopened.redo()).toMatchObject({ok: true})
  expect(reopened.snapshot().state).toEqual(next.state)

  const bob = createLocalEditBus({
    scene,
    actorId: 'bob',
    state: undefined,
    restore: reopened.record(),
  })
  const blend = bindEdit('actor', {
    operation: 'blend_strip',
    args: ['b'],
    options: {influence: 0.5},
  })
  expect(await bob.submit([blend], 3)).toMatchObject({ok: true})
  const conflicted = createLocalEditBus({
    scene,
    actorId: 'alice',
    state: undefined,
    restore: bob.record(),
  })
  expect(await conflicted.undo()).toMatchObject({ok: false, code: 'CONFLICT'})
  expect(conflicted.snapshot().state).toEqual(bob.snapshot().state)

  state.sheetsById.Scene.sequence.length = 1
  expect(() => apply()).toThrow()
  expect(
    state.sheetsById.Scene.staticOverrides.byObject.Actor.animationTracks,
  ).toBe(raw)
})
