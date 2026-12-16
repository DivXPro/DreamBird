import {Quaternion} from 'three'
import {
  copyQuaternion,
  isActionEditorChannels,
  sameKeyTime,
  sampleActionEditorChannels,
  type ActionEditorChannel,
  type ActionEditorKey,
  type ActionEditorQuaternion,
  type ActionEditorXYZ,
} from './keys'

export type Refinement =
  | {operation: 'simplify'; tolerance: number}
  | {operation: 'smooth'; strength: number}
  | {operation: 'remap'; exponent: number}
  | {operation: 'loop'}

type Value = ActionEditorKey['value']

function rotation(q: ActionEditorQuaternion) {
  return new Quaternion(q.x, q.y, q.z, q.w).normalize()
}

function blendXYZ(a: ActionEditorXYZ, b: ActionEditorXYZ, t: number) {
  return {
    x: a.x * (1 - t) + b.x * t,
    y: a.y * (1 - t) + b.y * t,
    z: a.z * (1 - t) + b.z * t,
  }
}

function blendRotation(
  a: ActionEditorQuaternion,
  b: ActionEditorQuaternion,
  t: number,
) {
  return copyQuaternion(rotation(a).slerp(rotation(b), t))
}

function blend(a: Value, b: Value, t: number): Value {
  if ('position' in a && 'position' in b)
    return {
      position: blendXYZ(a.position, b.position, t),
      quaternion: blendRotation(a.quaternion, b.quaternion, t),
      scale: blendXYZ(a.scale, b.scale, t),
    }
  if ('position' in a || 'position' in b)
    throw new RangeError('Incompatible key values')
  return 'w' in a && 'w' in b ? blendRotation(a, b, t) : blendXYZ(a, b, t)
}

// Linear distance for translation and scale, shortest angular distance (radians)
// for rotations. A bone must satisfy the tolerance in all three components.
function distance(a: Value, b: Value): number {
  if ('position' in a && 'position' in b)
    return Math.max(
      distance(a.position, b.position),
      distance(a.quaternion, b.quaternion),
      distance(a.scale, b.scale),
    )
  if ('position' in a || 'position' in b)
    throw new RangeError('Incompatible key values')
  if ('w' in a && 'w' in b) return rotation(a).angleTo(rotation(b))
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
}

function estimate(a: ActionEditorKey, b: ActionEditorKey, timeMs: number) {
  return blend(a.value, b.value, (timeMs - a.timeMs) / (b.timeMs - a.timeMs))
}

function linear(key: ActionEditorKey) {
  return (
    !key.componentCurves &&
    (!key.interpolation || key.interpolation === 'linear')
  )
}

// Split linear runs at their worst reconstructed sample until all original
// keys are within tolerance. Pin both ends of every authored curve or hold.
function simplify(keys: ActionEditorKey[], tolerance: number) {
  const keep = new Set([0, keys.length - 1])
  const ranges: [number, number][] = []
  let left = 0
  for (let i = 0; i < keys.length - 1; i++) {
    if (linear(keys[i])) continue
    ranges.push([left, i])
    keep.add(i)
    keep.add(i + 1)
    left = i + 1
  }
  ranges.push([left, keys.length - 1])
  while (ranges.length) {
    const [a, b] = ranges.pop()!
    let worst = tolerance
    let split = -1
    for (let i = a + 1; i < b; i++) {
      const error = distance(
        keys[i].value,
        estimate(keys[a], keys[b], keys[i].timeMs),
      )
      if (error > worst) {
        worst = error
        split = i
      }
    }
    if (split !== -1) {
      keep.add(split)
      ranges.push([a, split], [split, b])
    }
  }
  return keys.filter((_, i) => keep.has(i))
}

function closeLoop(
  channel: ActionEditorChannel,
  keys: ActionEditorKey[],
  start: number,
  end: number,
  newId: () => string,
) {
  const sample = sampleActionEditorChannels([channel], start)
  const value =
    channel.kind === 'bone'
      ? sample.bones[channel.boneName]!
      : sample.object[channel.kind]!
  const last = keys.find((key) => sameKeyTime(key.timeMs, end))
  if (last && !distance(last.value, value)) return keys
  // Pin the sampled start before replacing the end, even when the trim
  // falls between two keys in the original channel.
  if (!keys.some((key) => sameKeyTime(key.timeMs, start)))
    keys.push({id: newId(), timeMs: start, value})
  if (last) keys[keys.indexOf(last)] = {...last, value}
  else keys.push({id: newId(), timeMs: end, value})
  return keys
}

export function refineChannel(
  channel: ActionEditorChannel,
  settings: Refinement,
  start: number,
  end: number,
  newId: () => string,
): ActionEditorChannel {
  const inside = (key: ActionEditorKey) =>
    key.timeMs >= start && key.timeMs <= end
  let keys: ActionEditorKey[] = channel.keys
    .filter(inside)
    .sort((a, b) => a.timeMs - b.timeMs)
  switch (settings.operation) {
    case 'simplify':
      if (!Number.isFinite(settings.tolerance) || settings.tolerance < 0)
        throw new RangeError('Expected nonnegative tolerance')
      if (keys.length >= 3) keys = simplify(keys, settings.tolerance)
      break
    case 'smooth':
      if (
        !Number.isFinite(settings.strength) ||
        settings.strength < 0 ||
        settings.strength > 1
      )
        throw new RangeError('Expected strength between 0 and 1')
      keys = keys.map((key, i) => {
        const a = keys[i - 1],
          b = keys[i + 1]
        if (!a || !b || !linear(a) || !linear(key) || !settings.strength)
          return key
        return {
          ...key,
          value: blend(
            key.value,
            estimate(a, b, key.timeMs),
            settings.strength,
          ),
        }
      })
      break
    case 'remap':
      if (!Number.isFinite(settings.exponent) || settings.exponent <= 0)
        throw new RangeError('Expected positive exponent')
      if (settings.exponent !== 1)
        keys = keys.map((key) => {
          if (key.timeMs === start || key.timeMs === end) return key
          const timeMs =
            start +
            (end - start) *
              Math.pow((key.timeMs - start) / (end - start), settings.exponent)
          if (sameKeyTime(timeMs, start) || sameKeyTime(timeMs, end))
            throw new RangeError('Remapped key collides with trim boundary')
          return {...key, timeMs}
        })
      break
    case 'loop':
      if (channel.keys.length > 1)
        keys = closeLoop(channel, keys, start, end, newId)
      break
  }
  const next = [...channel.keys.filter((key) => !inside(key)), ...keys].sort(
    (a, b) => a.timeMs - b.timeMs,
  )
  const updated = [{...channel, keys: next}]
  if (!isActionEditorChannels(updated))
    throw new RangeError('Invalid refined keys or duplicate times')
  return updated[0]
}
