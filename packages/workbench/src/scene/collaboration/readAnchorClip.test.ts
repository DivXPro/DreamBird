import fs from 'fs'
import path from 'path'
import {
  AnimationClip,
  Bone,
  InterpolateDiscrete,
  QuaternionKeyframeTrack,
  VectorKeyframeTrack,
} from 'three'
import {GLTFLoader} from 'three-stdlib'
import {exportAnimationGLB} from '../assetLibrary/exportGLB'
import {validateGlb} from './domainAssets'
import {readAnchorClip} from './readAnchorClip'

async function compareWithLoader(buffer: ArrayBuffer) {
  const {gltf, binary} = validateGlb(new Uint8Array(buffer), true)
  const clip = readAnchorClip(gltf, binary)
  const {
    animations: [expected],
  } = await new GLTFLoader().parseAsync(buffer, '')
  expect(clip.name).toBe(expected.name)
  expect(clip.duration).toBe(expected.duration)
  expect(clip.tracks).toHaveLength(expected.tracks.length)
  clip.tracks.forEach((track, i) => {
    const reference = expected.tracks[i]
    expect(track.name).toBe(reference.name)
    expect(track.ValueTypeName).toBe(reference.ValueTypeName)
    expect(track.getInterpolation()).toBe(reference.getInterpolation())
    expect(track.times).toEqual(reference.times)
    expect(track.values).toEqual(reference.values)
  })
  return {clip, expected}
}

test('samples the same skeletal tracks as the browser for a bundled walk with STEP channels', async () => {
  const file = path.resolve(
    __dirname,
    '../../../assets/animations/Mixamo Walk In Place.glb',
  )
  await compareWithLoader(Uint8Array.from(fs.readFileSync(file)).buffer)
})

function exported() {
  const root = new Bone()
  root.name = 'Hips'
  const times = [0, 1]
  const clip = new AnimationClip('move', 1, [
    new VectorKeyframeTrack('Hips.position', times, [0, 0, 0, 1, 2, 3]),
    new QuaternionKeyframeTrack(
      'Hips.quaternion',
      times,
      [0, 0, 0, 1, 0, 1, 0, 0],
    ),
    new VectorKeyframeTrack(
      'Hips.scale',
      times,
      [1, 1, 1, 2, 2, 2],
      InterpolateDiscrete,
    ),
  ])
  return exportAnimationGLB(root, clip)
}

test('matches GLTFLoader for animation library exports', async () => {
  await compareWithLoader(await exported())
})

test('rejects unsupported samplers, ambiguous targets and invalid key data', async () => {
  const buffer = await exported()
  const {gltf, binary} = validateGlb(new Uint8Array(buffer), true)
  const read = () => readAnchorClip(gltf, binary)
  const animation = gltf.animations[0]
  const sampler = animation.samplers[0]
  sampler.interpolation = 'SMOOTH'
  expect(read).toThrow('Unsupported animation sampler')
  sampler.interpolation = 'CUBICSPLINE'
  expect(read).toThrow('Invalid animation key count')
  delete sampler.interpolation
  const position = gltf.accessors[sampler.output]
  position.count = 1
  expect(read).toThrow('Invalid animation key count')
  position.count = 2
  const view = gltf.bufferViews[position.bufferView]
  view.byteLength -= 4
  expect(read).toThrow('Invalid animation buffer')
  view.byteLength += 4
  animation.channels.push(animation.channels[0])
  expect(read).toThrow('Duplicate animation channel')
  animation.channels.pop()
  const time = gltf.accessors[sampler.input]
  const offset =
    (gltf.bufferViews[time.bufferView].byteOffset ?? 0) + (time.byteOffset ?? 0)
  const data = new DataView(binary.buffer, binary.byteOffset, binary.byteLength)
  data.setFloat32(offset + 4, 0, true)
  expect(read).toThrow('Invalid animation time')
  data.setFloat32(offset + 4, NaN, true)
  expect(read).toThrow('Invalid animation value')
})

test('rejects names that collide after Three.js sanitization', async () => {
  const {gltf, binary} = validateGlb(new Uint8Array(await exported()), true)
  gltf.nodes.push({name: 'Hi:ps'})
  expect(() => readAnchorClip(gltf, binary)).toThrow('Ambiguous animation node')
})

test('rejects a zero quaternion before it reaches the mixer', async () => {
  const {gltf, binary} = validateGlb(new Uint8Array(await exported()), true)
  const rotation = gltf.accessors[gltf.animations[0].samplers[1].output]
  const start =
    (gltf.bufferViews[rotation.bufferView].byteOffset ?? 0) +
    (rotation.byteOffset ?? 0)
  binary.fill(0, start, start + 16)
  expect(() => readAnchorClip(gltf, binary)).toThrow(
    'Invalid animation rotation',
  )
})

test('matches GLTFLoader cubic tangents, normalized rotations and boundary samples after export', async () => {
  const root = new Bone()
  root.name = 'Hips'
  const times = [0, 2]
  const source = new AnimationClip('spline', 2, [
    new VectorKeyframeTrack('Hips.position', times, [
      ...[0, 0, 0],
      ...[0, 1, 0],
      ...[1, -2, 3],
      ...[0, 1, 0],
      ...[3, 4, 5],
      ...[0, 0, 0],
    ]),
    new QuaternionKeyframeTrack('Hips.quaternion', times, [
      ...[0, 0, 0, 0],
      ...[0, 0, 0, 1],
      ...[0, 0, 0.4, 0],
      ...[0.6, 0, 0, 0],
      ...[0, 1, 0, 0],
      ...[0, 0, 0, 0],
    ]),
  ])
  // GLTFExporter uses this marker to emit a spline accessor.
  for (const track of source.tracks)
    Object.assign(track, {
      createInterpolant: {isInterpolantFactoryMethodGLTFCubicSpline: true},
    })
  const {clip, expected} = await compareWithLoader(
    await exportAnimationGLB(root, source),
  )
  const interpolants = (animation: AnimationClip) =>
    animation.clone().tracks.map((track) =>
      (
        track as typeof track & {
          createInterpolant(): {evaluate(t: number): Float32Array}
        }
      ).createInterpolant(),
    )
  const actual = interpolants(clip)
  const reference = interpolants(expected)
  for (const time of [-1, 0, 0.5, 1, 1.9, 2, 3]) {
    expect(actual[0].evaluate(time)).toEqual(reference[0].evaluate(time))
    const rotation = actual[1].evaluate(time)
    expect(rotation).toEqual(reference[1].evaluate(time))
    expect(Math.hypot(...rotation)).toBeCloseTo(1, 6)
  }
})
