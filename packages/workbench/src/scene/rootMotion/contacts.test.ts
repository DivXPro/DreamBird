import fs from 'fs'
import path from 'path'
import {
  AnimationClip,
  Bone,
  Group,
  VectorKeyframeTrack,
  QuaternionKeyframeTrack,
  Quaternion,
  Vector3,
} from 'three'
import {GLTFLoader} from 'three-stdlib'
import {animationClipForModel} from '../assetLibrary/animationClipForModel'
import type {AnimationStrip, AnimationTracks} from '../animationStrips/model'
import {createStripSampler} from '../animationStrips/sampler'
import {createPlacementTransform} from '../placementTransform'
import {evaluateRootMotion} from './evaluate'
import {prepareFootPass} from './feet'
import {analyzeFootContacts, type FootTrack} from './contacts'

function strip(clip: AnimationClip): AnimationStrip {
  return {
    id: 'a',
    assetId: 'clip',
    startMs: 2500,
    sourceInMs: 0,
    sourceOutMs: clip.duration * 1000,
  }
}

function planted(foot: FootTrack, time: number) {
  return foot.contacts.some(
    ({startMs, endMs}) => startMs <= time && time <= endMs,
  )
}

function skeleton() {
  const model = new Group()
  function joint(name: string, y: number) {
    const bone = new Bone()
    bone.name = name
    bone.position.y = y
    return bone
  }
  const pelvis = joint('pelvis', 1)
  model.add(pelvis)
  for (const side of ['l', 'r']) {
    const hip = joint('thigh_' + side, 0)
    const knee = joint('calf_' + side, -0.45)
    pelvis.add(hip)
    hip.add(knee)
    knee.add(joint('foot_' + side, -0.45))
  }
  return {model, pelvis}
}

test('samples detached model-space positions and rotations without refreshing live transforms', () => {
  const {model, pelvis} = skeleton()
  const actor = new Group()
  actor.scale.setScalar(5)
  actor.add(model)
  model.rotation.y = Math.PI / 2
  model.scale.setScalar(2)
  pelvis.position.y = 9
  pelvis.matrixWorld.makeTranslation(99, 80, 30)
  const clip = new AnimationClip('motion', 1, [
    new VectorKeyframeTrack('pelvis.position', [0, 1], [0, 1, 0, 0, 1, 1]),
    new QuaternionKeyframeTrack(
      'foot_l.quaternion',
      [0, 1],
      [0, 0, 0, 1, Math.SQRT1_2, 0, 0, Math.SQRT1_2],
    ),
  ])
  const result = analyzeFootContacts(model, clip, strip(clip))!
  expect(result.pelvis).toBe('pelvis')
  const at = result.left.sampleAnkle(500)
  expect(at.position.x).toBeCloseTo(1)
  expect(at.position.y).toBeCloseTo(0.2)
  const expected = model.quaternion
    .clone()
    .multiply(
      new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 4),
    )
  expect(at.rotation.angleTo(expected)).toBeCloseTo(0)
  expect(result.left.soleHeight).toBeCloseTo(0.2)
  expect(result.right.sampleAnkle(200).position.x).toBeCloseTo(0.4)
  expect(result.left.sampleAnkle(500)).toEqual(at)
  expect(pelvis.position.y).toBe(9)
  expect(pelvis.matrixWorld.elements[12]).toBe(99)
  expect(model.matrix.elements[0]).toBe(1)
})

test('uses the clip floor for airborne trims and caches by model, clip and source interval', () => {
  const {model} = skeleton()
  const clip = new AnimationClip('jump', 1, [
    new VectorKeyframeTrack(
      'pelvis.position',
      [0, 0.2, 0.4, 0.6, 0.8, 1],
      [0, 1, 0, 0, 1, 0, 0, 1.7, 0, 0, 1.7, 0, 0, 1, 0, 0, 1, 0],
    ),
  ])
  const cut = {...strip(clip), sourceInMs: 425, sourceOutMs: 575}
  const result = analyzeFootContacts(model, clip, cut)!
  expect(result.left.contacts).toEqual([])
  expect(result.right.contacts).toEqual([])
  expect(result.left.soleHeight).toBeCloseTo(0.1)
  expect(
    analyzeFootContacts(model, clip, {...cut, startMs: 0, repeat: 3}),
  ).toBe(result)
  const full = analyzeFootContacts(model, clip, strip(clip))!
  expect(full.left.contacts).toHaveLength(2)
  expect(full.left.contacts[0]?.startMs).toBe(0)
  expect(full.left.contacts[1]?.endMs).toBe(1000)
  const trimmed = analyzeFootContacts(model, clip, {
    ...strip(clip),
    sourceInMs: 50,
    sourceOutMs: 910,
  })!
  expect(trimmed.left.contacts[0]?.startMs).toBe(50)
  expect(trimmed.left.contacts[1]?.endMs).toBe(910)
})

test('detects backward-moving stance in an in-place gait while rejecting a raised foot', () => {
  const {model} = skeleton()
  const clip = new AnimationClip('step', 1, [
    new VectorKeyframeTrack(
      'foot_l.position',
      [0, 0.5, 0.75, 1],
      [0, -0.45, 0.4, 0, -0.45, -0.4, 0, -0.25, 0, 0, -0.45, 0.4],
    ),
    new VectorKeyframeTrack(
      'foot_r.position',
      [0, 1],
      [0, -0.25, 0, 0, -0.25, 0],
    ),
  ])
  const result = analyzeFootContacts(model, clip, strip(clip))!
  expect(planted(result.left, 250)).toBe(true)
  expect(planted(result.left, 750)).toBe(false)
  expect(result.right.contacts).toEqual([])
})

test('keeps both halves of a seam-spanning stance with a short leading piece', () => {
  const {model} = skeleton()
  const clip = new AnimationClip('loop', 1, [
    new VectorKeyframeTrack(
      'foot_l.position',
      [0, 0.05, 0.15, 0.7, 0.8, 1],
      [
        0, -0.45, 0, 0, -0.45, 0, 0, -0.2, 0, 0, -0.2, 0, 0, -0.45, 0, 0, -0.45,
        0,
      ],
    ),
  ])
  const result = analyzeFootContacts(model, clip, strip(clip))!
  expect(result.left.contacts).toHaveLength(2)
  expect(result.left.contacts[0]?.startMs).toBe(0)
  expect(result.left.contacts[0]?.endMs).toBeLessThan(60)
  expect(result.left.contacts[1]?.endMs).toBe(1000)
})

test('skips missing legs and rejects a fast horizontal slide at ground level', () => {
  const {model} = skeleton()
  const clip = new AnimationClip('slide', 1, [
    new VectorKeyframeTrack(
      'foot_l.position',
      [0, 1],
      [0, -0.45, 0, 0, -0.45, 2],
    ),
  ])
  expect(analyzeFootContacts(new Group(), clip, strip(clip))).toBeUndefined()
  const result = analyzeFootContacts(model, clip, strip(clip))!
  expect(result.left.contacts).toEqual([])
  expect(result.right.contacts).toEqual([{startMs: 0, endMs: 1000}])
})

test('detects plants, pauses and airtime on the real Y Bot rig', async () => {
  const bytes = fs.readFileSync(
    path.resolve(__dirname, '../../../assets/models/Y Bot.glb'),
  )
  const json = JSON.parse(
    bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)),
  )
  const loader = new GLTFLoader()
  const {scene: model} = await loader.parseAsync(
    JSON.stringify({
      asset: json.asset,
      nodes: json.nodes.map(
        ({mesh, skin, ...node}: Record<string, unknown>) => node,
      ),
      skins: json.skins,
      scenes: json.scenes,
      scene: json.scene,
    }),
    '',
  )
  async function analyze(name: string) {
    const data = fs.readFileSync(
      path.resolve(
        __dirname,
        '../../../assets/animations/Mixamo Male Locomotion - ' + name + '.glb',
      ),
    )
    const gltf = await loader.parseAsync(Uint8Array.from(data).buffer, '')
    const clip = animationClipForModel(gltf, model)!
    const result = analyzeFootContacts(model, clip, strip(clip))!

    return {...result, clip, duration: clip.duration * 1000}
  }
  const walk = await analyze('Walking')
  expect(walk.pelvis).toBe('mixamorigHips')
  expect(walk.left.contacts).toHaveLength(1)
  expect(walk.right.contacts).toHaveLength(2)
  expect(walk.right.contacts[0]?.startMs).toBe(0)
  expect(walk.right.contacts[1]?.endMs).toBe(walk.duration)
  expect(planted(walk.left, 500)).toBe(true)
  expect(planted(walk.right, 500)).toBe(false)
  // Measure the left ankle in world space while the actor is still advancing.
  const actor = new Group()
  actor.add(model)
  const sampler = createStripSampler(model)
  const update = createPlacementTransform()
  const clipFor = () => walk.clip
  const ankle = model.getObjectByName(walk.left.ankle)!
  const sample = (timeMs: number, mode: 'off' | 'lock') => {
    const entry: AnimationStrip = {
      ...strip(walk.clip),
      startMs: 0,
      rootMotion: {mode: 'auto', footPlacement: {mode}},
    }
    const document: AnimationTracks = {
      version: 2,
      tracks: [{id: 'walk', strips: [entry]}],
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
    pass?.(actor, new Set(), undefined)
    return ankle.getWorldPosition(new Vector3()).setY(0)
  }
  try {
    const {startMs, endMs} = walk.left.contacts[0]!
    const times = Array.from(
      {length: 7},
      (_, i) => startMs + 60 + ((endMs - startMs - 120) * i) / 6,
    )
    const drift = (mode: 'off' | 'lock') => {
      const points = times.map((time) => sample(time, mode))
      return Math.max(
        ...points.flatMap((a) => points.map((b) => a.distanceTo(b))),
      )
    }
    const before = drift('off'),
      after = drift('lock')
    expect(before).toBeGreaterThan(0.01)
    expect(after).toBeLessThan(0.001)
    expect(after).toBeLessThan(before)
  } finally {
    sampler.resetBase()
    sampler.dispose()
    actor.remove(model)
  }
  const idle = await analyze('Idle')
  for (const foot of [idle.left, idle.right]) {
    expect(foot.contacts).toEqual([{startMs: 0, endMs: idle.duration}])
    expect(foot.soleHeight).toBeCloseTo(0.1, 1)
  }
  const jump = await analyze('Jump')
  for (const foot of [jump.left, jump.right]) {
    expect(planted(foot, 400)).toBe(true)
    expect(planted(foot, 1000)).toBe(false)
    expect(planted(foot, 1600)).toBe(true)
    expect(foot.sampleAnkle(1000).position.y).toBeGreaterThan(
      foot.soleHeight + 0.4,
    )
  }
})
