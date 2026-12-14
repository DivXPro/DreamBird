import fs from 'fs'
import path from 'path'
import {
  AnimationClip,
  Bone,
  Group,
  Quaternion,
  QuaternionKeyframeTrack,
  Vector3,
  VectorKeyframeTrack,
} from 'three'
import {GLTFLoader} from 'three-stdlib'
import {animationClipForModel} from '../assetLibrary/animationClipForModel'
import type {AnimationStrip} from '../animationStrips/model'
import {analyzeRootMotion} from './analyze'

const strip: AnimationStrip = {
  id: 'a',
  assetId: 'clip',
  startMs: 2500,
  sourceInMs: 0,
  sourceOutMs: 1000,
}

function rig() {
  const model = new Group()
  const root = new Bone()
  root.name = 'Root'
  const hips = new Bone()
  hips.name = 'mixamorigHips'
  root.add(hips)
  model.add(root)
  return {model, root, hips}
}

test('resolves animated hips below a static root, excluding the actor transform and honoring trim and units', () => {
  const {model, root, hips} = rig()
  const actor = new Group()
  actor.scale.setScalar(8)
  actor.add(model)
  model.scale.setScalar(0.01)
  root.rotation.x = -Math.PI / 2
  const motion = new VectorKeyframeTrack(
    hips.name + '.position',
    [0, 1],
    [0, 0, 100, 0, 200, 110],
  )
  const clip = new AnimationClip('walk', 1, [
    motion,
    new VectorKeyframeTrack('Root.position', [0], [0, 0, 0]),
  ])
  const trimmed = {...strip, sourceInMs: 250, sourceOutMs: 750}
  const result = analyzeRootMotion(model, clip, trimmed)!
  expect(result.boneName).toBe(hips.name)
  expect(result.kind).toBe('travel')
  expect(result.speed).toBeCloseTo(2)
  expect(result.distance).toBeCloseTo(1)
  expect(result.sample(500).z).toBeCloseTo(-0.5)
  expect(result.sample(500).y).toBe(0)
  expect(result.sourceAtDistance(0.5)).toBeCloseTo(500)
  expect(result.sourceAtDistance(2)).toBe(750)
  const pose = new Vector3(0, 100, 105)
  result.correct(pose, undefined, 500)
  expect(pose.y).toBeCloseTo(0)
  expect(pose.z).toBeCloseTo(105)
  expect(Array.from(motion.values)).toEqual([0, 0, 100, 0, 200, 110])
  expect(hips.position.toArray()).toEqual([0, 0, 0])
  expect(analyzeRootMotion(model, clip, {...trimmed, repeat: 5})).toBe(result)
  expect(analyzeRootMotion(model, clip, strip)).not.toBe(result)
  expect(
    analyzeRootMotion(model, clip, {
      ...strip,
      rootMotion: {mode: 'apply', rootBone: 'missing'},
    }),
  ).toBeUndefined()
  expect(
    analyzeRootMotion(model, clip, {
      ...strip,
      rootMotion: {mode: 'apply', rootBone: 'Root'},
    })?.boneName,
  ).toBe('Root')
})

test('leaves bob and lateral sway in the pose, with separate horizontal and vertical lock controls', () => {
  const {model} = rig()
  const clip = new AnimationClip('walk', 1, [
    new VectorKeyframeTrack(
      'Root.position',
      [0, 0.5, 1],
      [0, 1, 0, 0.05, 1.1, 1, 0, 1, 2],
    ),
  ])
  const auto = analyzeRootMotion(model, clip, strip)!
  const pose = new Vector3(0.05, 1.1, 1)
  auto.correct(pose, undefined, 500)
  expect(pose.toArray()).toEqual([0.05, 1.1, 0])
  const lock = analyzeRootMotion(model, clip, {
    ...strip,
    rootMotion: {mode: 'inPlace', horizontal: 'lock', vertical: 'lock'},
  })!
  pose.set(0.05, 1.1, 1)
  lock.correct(pose, undefined, 500)
  expect(pose.x).toBeCloseTo(0)
  expect(pose.y).toBeCloseTo(1)
  expect(pose.z).toBeCloseTo(0)
})

test('locks between sampling ticks and isolates the cached curve from changes to the source', () => {
  const {model} = rig()
  const track = new VectorKeyframeTrack(
    'Root.position',
    [0, 0.201, 1],
    [0, 1, 0, 1, 2, 3, 0, 1, 0],
  )
  const clip = new AnimationClip('jump', 1, [track])
  const lock = analyzeRootMotion(model, clip, {
    ...strip,
    rootMotion: {mode: 'apply', horizontal: 'lock', vertical: 'extract'},
  })!
  track.values.fill(0)
  const pose = new Vector3(1, 2, 3)
  lock.correct(pose, undefined, 201)
  expect(pose.x).toBeCloseTo(0, 5)
  expect(pose.y).toBeCloseTo(1, 5)
  expect(pose.z).toBeCloseTo(0, 5)
})

test('preserves an out-and-back motion by default, with smooth arc-length lookup available', () => {
  const {model} = rig()
  const clip = new AnimationClip('return', 1, [
    new VectorKeyframeTrack(
      'Root.position',
      [0, 0.5, 1],
      [0, 0, 0, 1, 0, 0, 0, 0, 0],
    ),
  ])
  expect(analyzeRootMotion(model, clip, strip)).toMatchObject({
    kind: 'complex',
    distance: 0,
  })
  const smooth = analyzeRootMotion(model, clip, {
    ...strip,
    rootMotion: {mode: 'apply', horizontal: 'smooth'},
  })!
  expect(smooth.distance).toBeGreaterThan(1.5)
  expect(smooth.distance).toBeLessThan(2)
  expect(smooth.sample(1000).x).toBe(0)
  expect(smooth.sourceAtDistance(smooth.sample(725).distance)).toBeCloseTo(725)
  expect(smooth.sourceAtDistance(smooth.sample(210).distance)).toBeCloseTo(210)
})

test('unwraps a complete turn about model up and retains the initial tilt', () => {
  const {model, root} = rig()
  root.rotation.x = -Math.PI / 2
  const up = new Vector3(0, 0, 1)
  const tilt = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.4)
  const times = [0, 0.25, 0.5, 0.75, 1]
  const at = (t: number) =>
    new Quaternion().setFromAxisAngle(up, 2 * Math.PI * t).multiply(tilt)
  const clip = new AnimationClip('spin', 1, [
    new VectorKeyframeTrack('Root.position', [0], [0, 0, 0]),
    new QuaternionKeyframeTrack(
      'mixamorigHips.quaternion',
      times,
      times.flatMap((t) => at(t).toArray()),
    ),
  ])
  const turn = analyzeRootMotion(model, clip, strip)!
  expect(turn.kind).toBe('turn')
  expect(turn.sample(1000).yaw).toBeCloseTo(2 * Math.PI)
  const q = at(0.75)
  turn.correct(undefined, q, 750)
  expect(q.angleTo(tilt)).toBeCloseTo(0)
  expect(
    analyzeRootMotion(model, clip, {
      ...strip,
      rootMotion: {mode: 'inPlace'},
    })?.sample(750).yaw,
  ).toBe(0)
})

test('reconstructs a turning stride around the model pivot, including off-axis hip motion', () => {
  const {model} = rig()
  model.position.set(0.25, 0, 0.5)
  const up = new Vector3(0, 1, 0)
  const clip = new AnimationClip('curve', 1, [
    new VectorKeyframeTrack(
      'Root.position',
      [0, 0.5, 1],
      [0, 1, 0, 0.8, 1.1, 0.2, 1, 1, 1],
    ),
    new QuaternionKeyframeTrack(
      'Root.quaternion',
      [0, 1],
      [0, 0, 0, 1, 0, 1, 0, 0],
    ),
  ])
  const analysis = analyzeRootMotion(model, clip, strip)!
  expect(analysis.kind).toBe('complex')
  const pose = new Vector3(0.8, 1.1, 0.2)
  const rotation = new Quaternion().setFromAxisAngle(up, Math.PI / 2)
  analysis.correct(pose, rotation, 500)
  const {x, y, z, yaw} = analysis.sample(500)
  expect(yaw).toBeCloseTo(Math.PI / 2)
  expect(rotation.angleTo(new Quaternion())).toBeCloseTo(0)
  pose
    .add(model.position)
    .applyAxisAngle(up, yaw)
    .add(new Vector3(x, y, z))
  expect(pose.x).toBeCloseTo(1.05)
  expect(pose.y).toBeCloseTo(1.1)
  expect(pose.z).toBeCloseTo(0.7)
})

test('measures real Mixamo clips on the Y Bot rig after catalog unit conversion', async () => {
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
    return analyzeRootMotion(model, clip, {
      ...strip,
      sourceOutMs: clip.duration * 1000,
    })!
  }
  const walk = await analyze('Walking')
  expect(walk.kind).toBe('travel')
  expect(walk.distance).toBeCloseTo(1.657, 2)
  expect(walk.speed).toBeCloseTo(1.6, 2)
  expect((await analyze('Left Strafe')).sample(2000).x).toBeCloseTo(2.895, 2)
  expect(await analyze('Jump')).toMatchObject({kind: 'jump', distance: 0})
  expect(await analyze('Idle')).toMatchObject({kind: 'still', distance: 0})
  expect(await analyze('Right Turn 90')).toMatchObject({
    kind: 'turn',
    distance: 0,
  })
})

test('short cuts of a traveling clip keep the skipped stride out of the hips', () => {
  const {model} = rig()
  const clip = new AnimationClip('walk', 1, [
    new VectorKeyframeTrack('Root.position', [0, 1], [0, 1, 0, 0, 1, 2]),
  ])
  const cut = analyzeRootMotion(model, clip, {
    ...strip,
    sourceInMs: 900,
    sourceOutMs: 925,
  })!
  const hips = new Vector3(0, 1, 1.85)
  cut.correct(hips, undefined, 925)
  expect(hips.z).toBeCloseTo(0)
  expect(cut.distance).toBeCloseTo(0.05)
})

test('explicit extraction captures a short shuffle that automatic classification treats as sway', () => {
  const {model} = rig()
  const clip = new AnimationClip('shuffle', 1, [
    new VectorKeyframeTrack('Root.position', [0, 1], [0, 1, 0, 0.08, 1, 0]),
  ])
  expect(analyzeRootMotion(model, clip, strip)?.distance).toBe(0)
  for (const mode of ['apply', 'inPlace'] as const) {
    const analysis = analyzeRootMotion(model, clip, {
      ...strip,
      rootMotion: {mode},
    })!
    const hips = new Vector3(0.08, 1, 0)
    analysis.correct(hips, undefined, 1000)
    expect(hips.x).toBeCloseTo(0)
    expect(analysis.distance).toBeCloseTo(0.08)
  }
})
