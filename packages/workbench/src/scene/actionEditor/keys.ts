import UnitBezier from 'timing-function/lib/UnitBezier'
import {Quaternion} from 'three'

export type ActionEditorXYZ = Readonly<{x: number; y: number; z: number}>
export type ActionEditorQuaternion = ActionEditorXYZ & Readonly<{w: number}>
export type ActionEditorBoneTransform = Readonly<{
  position: ActionEditorXYZ
  quaternion: ActionEditorQuaternion
  scale: ActionEditorXYZ
}>
export type ActionEditorObjectValues = Readonly<{
  position?: ActionEditorXYZ
  quaternion?: ActionEditorQuaternion
  scale?: ActionEditorXYZ
}>
export type ActionEditorValues = Readonly<{
  object: ActionEditorObjectValues
  bones: Readonly<Partial<Record<string, ActionEditorBoneTransform>>>
}>
export type ActionEditorInterpolation = 'linear' | 'hold' | 'bezier'
export type ActionEditorHandles = readonly [number, number, number, number]
export const defaultActionHandles: ActionEditorHandles = [0.42, 0, 0.58, 1]

/** Each key owns the curve to the next key. Legacy actions are linear. */
export type ActionEditorKey<
  Value = ActionEditorXYZ | ActionEditorQuaternion | ActionEditorBoneTransform,
> = Readonly<{
  id: string
  timeMs: number
  value: Value
  interpolation?: ActionEditorInterpolation
  handles?: ActionEditorHandles
}>
export type ActionEditorChannel =
  | Readonly<{
      kind: 'position' | 'scale'
      keys: readonly ActionEditorKey<ActionEditorXYZ>[]
    }>
  | Readonly<{
      kind: 'quaternion'
      keys: readonly ActionEditorKey<ActionEditorQuaternion>[]
    }>
  | Readonly<{
      kind: 'bone'
      boneName: string
      keys: readonly ActionEditorKey<ActionEditorBoneTransform>[]
    }>
export type ActionEditorObjectChannel = Exclude<
  ActionEditorChannel['kind'],
  'bone'
>
export type ActionEditorChannelRef =
  | Readonly<{kind: ActionEditorObjectChannel}>
  | Readonly<{kind: 'bone'; boneName: string}>
export type ActionEditorKeyRef = ActionEditorChannelRef &
  Readonly<{keyId: string}>

export function channelId(channel: ActionEditorChannelRef): string {
  return channel.kind === 'bone' ? `bone:${channel.boneName}` : channel.kind
}

export function sameKeyTime(left: number, right: number): boolean {
  return Math.abs(left - right) <= 0.000001
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isXYZ(value: unknown): value is ActionEditorXYZ {
  return (
    isRecord(value) &&
    Number.isFinite(value.x) &&
    Number.isFinite(value.y) &&
    Number.isFinite(value.z)
  )
}

export function isQuaternion(value: unknown): value is ActionEditorQuaternion {
  if (!isRecord(value)) return false
  const {w} = value
  if (typeof w !== 'number' || !Number.isFinite(w) || !isXYZ(value))
    return false
  const length = Math.hypot(value.x, value.y, value.z, w)
  return Number.isFinite(length) && length > 0
}

export function isBoneTransform(
  value: unknown,
): value is ActionEditorBoneTransform {
  return (
    isRecord(value) &&
    isXYZ(value.position) &&
    isQuaternion(value.quaternion) &&
    isXYZ(value.scale)
  )
}

export function validActionCurve(interpolation: unknown, handles: unknown) {
  if (interpolation !== 'bezier')
    return (
      (interpolation === undefined ||
        interpolation === 'hold' ||
        interpolation === 'linear') &&
      handles === undefined
    )
  return (
    handles === undefined ||
    (Array.isArray(handles) &&
      handles.length === 4 &&
      [0, 1, 2, 3].every(
        (i) =>
          Number.isFinite(handles[i]) &&
          (i % 2 === 1 || (handles[i] >= 0 && handles[i] <= 1)),
      ))
  )
}

export function isActionEditorChannels(
  value: unknown,
  durationMs = Infinity,
): value is ActionEditorChannel[] {
  if (!Array.isArray(value) || !(durationMs >= 0)) return false
  const channelIds = new Set<string>()
  for (const channel of value) {
    if (
      !isRecord(channel) ||
      !Array.isArray(channel.keys) ||
      !channel.keys.length
    )
      return false
    let id: string
    let validValue: (value: unknown) => boolean
    switch (channel.kind) {
      case 'position':
      case 'scale':
        id = channel.kind
        validValue = isXYZ
        break
      case 'quaternion':
        id = channel.kind
        validValue = isQuaternion
        break
      case 'bone':
        if (typeof channel.boneName !== 'string' || !channel.boneName)
          return false
        id = `bone:${channel.boneName}`
        validValue = isBoneTransform
        break
      default:
        return false
    }
    if (channelIds.has(id)) return false
    channelIds.add(id)
    const keyIds = new Set<string>()
    const times: number[] = []
    for (const key of channel.keys) {
      if (
        !isRecord(key) ||
        typeof key.id !== 'string' ||
        !key.id ||
        keyIds.has(key.id) ||
        typeof key.timeMs !== 'number' ||
        !Number.isFinite(key.timeMs) ||
        key.timeMs < 0 ||
        key.timeMs > durationMs ||
        !validActionCurve(key.interpolation, key.handles) ||
        !validValue(key.value)
      ) {
        return false
      }
      keyIds.add(key.id)
      times.push(key.timeMs)
    }
    times.sort((left, right) => left - right)
    if (
      times.some(
        (time, index) => index > 0 && sameKeyTime(time, times[index - 1]),
      )
    )
      return false
  }
  return true
}

export function copyXYZ({x, y, z}: ActionEditorXYZ): ActionEditorXYZ {
  return {x, y, z}
}

export function copyQuaternion({
  x,
  y,
  z,
  w,
}: ActionEditorQuaternion): ActionEditorQuaternion {
  const length = Math.hypot(x, y, z, w)
  return {x: x / length, y: y / length, z: z / length, w: w / length}
}

export function copyBone({
  position,
  quaternion,
  scale,
}: ActionEditorBoneTransform): ActionEditorBoneTransform {
  return {
    position: copyXYZ(position),
    quaternion: copyQuaternion(quaternion),
    scale: copyXYZ(scale),
  }
}

export function copyChannel(channel: ActionEditorChannel): ActionEditorChannel {
  function copyKeys<Value>(
    keys: readonly ActionEditorKey<Value>[],
    copy: (value: Value) => Value,
  ) {
    return keys
      .map(
        ({
          id,
          timeMs,
          value,
          interpolation,
          handles,
        }): ActionEditorKey<Value> => ({
          id,
          timeMs,
          value: copy(value),
          ...(interpolation && {interpolation}),
          ...(handles && {handles: [...handles] as const}),
        }),
      )
      .sort((left, right) => left.timeMs - right.timeMs)
  }

  switch (channel.kind) {
    case 'bone':
      return {...channel, keys: copyKeys(channel.keys, copyBone)}
    case 'quaternion':
      return {...channel, keys: copyKeys(channel.keys, copyQuaternion)}
    default:
      return {...channel, keys: copyKeys(channel.keys, copyXYZ)}
  }
}

function lerpXYZ(
  left: ActionEditorXYZ,
  right: ActionEditorXYZ,
  weight: number,
): ActionEditorXYZ {
  const previous = 1 - weight
  return {
    x: left.x * previous + right.x * weight,
    y: left.y * previous + right.y * weight,
    z: left.z * previous + right.z * weight,
  }
}

const startRotation = new Quaternion()
const endRotation = new Quaternion()

function slerpQuaternion(
  left: ActionEditorQuaternion,
  right: ActionEditorQuaternion,
  weight: number,
): ActionEditorQuaternion {
  const from = copyQuaternion(left)
  const to = copyQuaternion(right)
  startRotation.set(from.x, from.y, from.z, from.w)
  endRotation.set(to.x, to.y, to.z, to.w)
  return copyQuaternion(startRotation.slerp(endRotation, weight))
}

function interpolateBone(
  left: ActionEditorBoneTransform,
  right: ActionEditorBoneTransform,
  weight: number,
): ActionEditorBoneTransform {
  return {
    position: lerpXYZ(left.position, right.position, weight),
    quaternion: slerpQuaternion(left.quaternion, right.quaternion, weight),
    scale: lerpXYZ(left.scale, right.scale, weight),
  }
}

type KeyIndex<Value> = {
  keys: readonly ActionEditorKey<Value>[]
  rightIndex: number
}

const keyIndexes = new WeakMap<
  readonly ActionEditorKey<unknown>[],
  KeyIndex<unknown>
>()

function getKeyIndex<Value>(
  keys: readonly ActionEditorKey<Value>[],
): KeyIndex<Value> {
  const cached = keyIndexes.get(keys) as KeyIndex<Value> | undefined
  if (cached) return cached

  let orderedKeys = keys
  if (
    keys.some(
      ({timeMs}, index) =>
        Number.isNaN(timeMs) ||
        (index > 0 && timeMs <= keys[index - 1]!.timeMs),
    )
  ) {
    const sorted = keys
      .filter(({timeMs}) => !Number.isNaN(timeMs))
      .sort((left, right) => left.timeMs - right.timeMs)
    let count = 0
    for (const key of sorted) {
      if (count === 0 || key.timeMs !== sorted[count - 1]!.timeMs) {
        sorted[count] = key
        count++
      }
    }
    sorted.length = count
    orderedKeys = sorted
  }

  const index = {keys: orderedKeys, rightIndex: 1}
  keyIndexes.set(keys, index)
  return index
}

function findRightKeyIndex(
  keys: readonly ActionEditorKey<unknown>[],
  timeMs: number,
  previous: number,
): number {
  const before = timeMs < keys[previous - 1]!.timeMs
  if (!before && timeMs <= keys[previous]!.timeMs) return previous

  const adjacent = before ? previous - 1 : previous + 1
  if (
    adjacent > 0 &&
    adjacent < keys.length &&
    timeMs >= keys[adjacent - 1]!.timeMs &&
    timeMs <= keys[adjacent]!.timeMs
  )
    return adjacent

  let low = 1
  let high = keys.length - 1
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2)
    if (keys[middle]!.timeMs < timeMs) low = middle + 1
    else high = middle
  }
  return low
}

const solvers = new WeakMap<ActionEditorHandles, UnitBezier>()

function sampleKeys<Value>(
  keys: readonly ActionEditorKey<Value>[],
  timeMs: number,
  copy: (value: Value) => Value,
  interpolate: (left: Value, right: Value, weight: number) => Value,
): Value | undefined {
  if (!keys.length || Number.isNaN(timeMs)) return undefined
  if (keys.length === 1) {
    const key = keys[0]!
    return Number.isNaN(key.timeMs) ? undefined : copy(key.value)
  }

  const index = getKeyIndex(keys)
  const ordered = index.keys
  const first = ordered[0]
  if (!first) return undefined
  if (timeMs <= first.timeMs) return copy(first.value)
  const last = ordered[ordered.length - 1]!
  if (timeMs >= last.timeMs) return copy(last.value)

  const rightIndex = findRightKeyIndex(ordered, timeMs, index.rightIndex)
  index.rightIndex = rightIndex
  const left = ordered[rightIndex - 1]!
  const right = ordered[rightIndex]!
  if (timeMs === left.timeMs) return copy(left.value)
  if (timeMs === right.timeMs) return copy(right.value)
  if (left.interpolation === 'hold') return copy(left.value)
  let weight = (timeMs - left.timeMs) / (right.timeMs - left.timeMs)
  if (left.interpolation === 'bezier') {
    const handles = left.handles ?? defaultActionHandles
    let solver = solvers.get(handles)
    if (!solver) {
      solver = new UnitBezier(...handles)
      solvers.set(handles, solver)
    }
    weight = solver.solveSimple(weight)
  }
  return interpolate(left.value, right.value, weight)
}

export function sampleActionEditorChannels(
  channels: readonly ActionEditorChannel[],
  timeMs: number,
): ActionEditorValues {
  const object: {
    position?: ActionEditorXYZ
    quaternion?: ActionEditorQuaternion
    scale?: ActionEditorXYZ
  } = {}
  const bones = new Map<string, ActionEditorBoneTransform>()
  for (const channel of channels) {
    if (channel.kind === 'bone') {
      const value = sampleKeys(channel.keys, timeMs, copyBone, interpolateBone)
      if (value) bones.set(channel.boneName, value)
    } else if (channel.kind === 'quaternion') {
      const value = sampleKeys(
        channel.keys,
        timeMs,
        copyQuaternion,
        slerpQuaternion,
      )
      if (value) object.quaternion = value
    } else {
      const value = sampleKeys(channel.keys, timeMs, copyXYZ, lerpXYZ)
      if (value) object[channel.kind] = value
    }
  }
  return {object, bones: Object.fromEntries(bones)}
}
