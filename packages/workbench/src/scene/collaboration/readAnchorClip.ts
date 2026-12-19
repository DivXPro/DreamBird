import {
  AnimationClip,
  InterpolateDiscrete,
  InterpolateLinear,
  Interpolant,
  Quaternion,
  PropertyBinding,
  QuaternionKeyframeTrack,
  VectorKeyframeTrack,
} from 'three'
import {ensure, identifier} from './domainPipe'

// glTF stores [incoming tangent, value, outgoing tangent] per key.
// Preserve this layout through Three's track cloning and mixer bindings.
class SkeletalSpline extends Interpolant {
  copySampleValue_(index: number) {
    const offset = (3 * index + 1) * this.valueSize
    for (let i = 0; i < this.valueSize; i++)
      this.resultBuffer[i] = this.sampleValues[offset + i]
    return this.resultBuffer
  }

  interpolate_(next: number, from: number, time: number, to: number) {
    const dt = to - from
    const t = (time - from) / dt
    const square = t * t
    const cube = square * t
    const end = 3 * square - 2 * cube
    const inWeight = cube - square
    const outWeight = inWeight - square + t
    const {valueSize, sampleValues: samples, resultBuffer: result} = this
    for (let i = 0; i < valueSize; i++) {
      const incoming = next * 3 * valueSize + i
      result[i] =
        (1 - end) * samples[incoming - 2 * valueSize] +
        outWeight * (dt * samples[incoming - valueSize]) +
        end * samples[incoming + valueSize] +
        inWeight * (dt * samples[incoming])
    }
    if (valueSize === 4)
      splineRotation.fromArray(result).normalize().toArray(result)
    return result
  }
}
const splineRotation = new Quaternion()

function createSpline(
  this: VectorKeyframeTrack | QuaternionKeyframeTrack,
  result?: Float32Array,
) {
  return new SkeletalSpline(
    this.times,
    this.values,
    this.getValueSize() / 3,
    result,
  )
}
createSpline.isInterpolantFactoryMethodGLTFCubicSpline = true

// Decode only the named skeletal tracks emitted by exportAnimationGLB and
// shipped in the catalog. The caller has validated the GLB and scene graph.
export function readAnchorClip(
  gltf: any,
  binary: Uint8Array,
  nodeBindings?: ReadonlyMap<number, string>,
): AnimationClip {
  const animation = gltf.animations?.[0]
  ensure(
    Array.isArray(gltf.animations) &&
      gltf.animations.length === 1 &&
      Array.isArray(animation?.channels) &&
      animation.channels.length > 0 &&
      animation.channels.length <= 4096 &&
      Array.isArray(animation.samplers) &&
      animation.parameters === undefined &&
      (animation.name === undefined || typeof animation.name === 'string') &&
      Array.isArray(gltf.nodes) &&
      gltf.nodes.length <= 16384 &&
      Array.isArray(gltf.accessors) &&
      Array.isArray(gltf.bufferViews),
    'Invalid animation',
  )

  // A name collision would let GLTFLoader suffix a bone based on traversal
  // order. Reject ambiguous bindings instead of moving a different joint.
  const labels = new Set<string>()
  function label(name: string | undefined) {
    if (!name) return
    ensure(typeof name === 'string', 'Invalid animation node')
    const key = PropertyBinding.sanitizeNodeName(name)
    ensure(identifier(key) && !labels.has(key), 'Ambiguous animation node')
    labels.add(key)
    return key
  }
  label(gltf.scenes?.[gltf.scene ?? 0]?.name)
  const names = gltf.nodes.map((node: {name?: string}, i: number) =>
    nodeBindings ? nodeBindings.get(i) : label(node?.name),
  )

  // Charge each use, even if many channels alias a single accessor.
  let remaining = 8_000_000
  const data = new DataView(binary.buffer, binary.byteOffset, binary.byteLength)
  function floats(index: number, size: 1 | 3 | 4) {
    ensure(Number.isSafeInteger(index), 'Invalid animation index')
    const accessor = gltf.accessors[index]
    ensure(
      Number.isSafeInteger(accessor?.bufferView) &&
        accessor.componentType === 5126 &&
        accessor.type === (size === 1 ? 'SCALAR' : 'VEC' + size) &&
        !accessor.normalized &&
        !accessor.sparse &&
        Number.isSafeInteger(accessor.count) &&
        accessor.count > 0,
      'Invalid animation accessor',
    )
    const view = gltf.bufferViews[accessor.bufferView]
    const start = view?.byteOffset ?? 0
    const offset = accessor.byteOffset ?? 0
    const length = accessor.count * size
    ensure(
      view?.buffer === 0 &&
        !view.extensions &&
        view.byteStride === undefined &&
        Number.isSafeInteger(start) &&
        start >= 0 &&
        start % 4 === 0 &&
        Number.isSafeInteger(offset) &&
        offset >= 0 &&
        offset % 4 === 0 &&
        Number.isSafeInteger(view.byteLength) &&
        start + view.byteLength <= binary.byteLength &&
        offset + length * 4 <= view.byteLength &&
        length <= remaining,
      'Invalid animation buffer',
    )
    remaining -= length
    const values = new Float32Array(length)
    for (let i = 0; i < length; i++) {
      const value = data.getFloat32(start + offset + i * 4, true)
      ensure(Number.isFinite(value), 'Invalid animation value')
      if (size === 1)
        ensure(
          value >= 0 && (!i || value > values[i - 1]),
          'Invalid animation time',
        )
      values[i] = value
    }
    return values
  }

  const bindings = new Set<string>()
  const tracks = animation.channels.map(
    (channel: {sampler: number; target: {node: number; path: string}}) => {
      const target = channel?.target
      ensure(
        Number.isSafeInteger(channel?.sampler) &&
          Number.isSafeInteger(target?.node) &&
          names[target.node] &&
          ['rotation', 'translation', 'scale'].includes(target.path),
        'Invalid animation target',
      )
      const sampler = animation.samplers[channel.sampler]
      ensure(
        sampler &&
          (sampler.interpolation === undefined ||
            sampler.interpolation === 'LINEAR' ||
            sampler.interpolation === 'CUBICSPLINE' ||
            sampler.interpolation === 'STEP'),
        'Unsupported animation sampler',
      )
      const rotation = target.path === 'rotation'
      const property = rotation
        ? 'quaternion'
        : target.path === 'translation'
          ? 'position'
          : 'scale'
      const name = names[target.node] + '.' + property
      ensure(!bindings.has(name), 'Duplicate animation channel')
      bindings.add(name)
      const mode =
        sampler.interpolation === 'STEP'
          ? InterpolateDiscrete
          : InterpolateLinear
      const times = floats(sampler.input, 1)
      const size = rotation ? 4 : 3
      const values = floats(sampler.output, size)
      const cubic = sampler.interpolation === 'CUBICSPLINE'
      const stride = cubic ? size * 3 : size
      ensure(
        values.length === times.length * stride,
        'Invalid animation key count',
      )
      if (rotation) {
        for (let i = cubic ? size : 0; i < values.length; i += stride) {
          const norm = Math.hypot(
            values[i],
            values[i + 1],
            values[i + 2],
            values[i + 3],
          )
          ensure(Math.abs(norm - 1) < 1e-4, 'Invalid animation rotation')
        }
      }
      const Track = rotation ? QuaternionKeyframeTrack : VectorKeyframeTrack
      const track = new Track(name, times, values, mode)
      if (cubic) Object.assign(track, {createInterpolant: createSpline})
      return track
    },
  )
  const clip = new AnimationClip(animation.name || 'animation_0', -1, tracks)
  ensure(clip.duration > 0, 'Invalid animation duration')
  return clip
}
