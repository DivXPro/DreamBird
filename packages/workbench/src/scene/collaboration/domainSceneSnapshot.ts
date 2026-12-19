import {interpolateRgba} from './snapshotColor'
import type {Rgba} from '@dreamerbird/core/types/public'
import {
  sampleNumericKeys,
  isTransformKeys,
} from '../animationStrips/transformKeys'
import {editCamera} from './domainCamera'
import {driverResources} from './domainDrivers'
import {pathPoints, pathSample} from './domainPath'
import {
  ensure,
  identifier,
  validateEdit,
  validSequenceValue,
} from './domainPipe'
import {editProperty, codecFor, kindOf} from './domainProperty'
import {fields, readScene, update, type SceneIndex} from './domainScene'
import {editSequence} from './domainSequence'
import {readKeys} from './domainTransformConversion'
import type {SharedDomainContext} from './domainTexture'
import type {SharedChange} from './shared'

type Target = {key: string; uid: string; operations: string[]}
const kind = (t: Target) => t.uid.split(':')[0]
export function withSnapshotTargets<T extends Target>(targets: T[]) {
  const counts = new Map<string, number>()
  for (const t of targets)
    if (t.operations.includes(kind(t)))
      counts.set(kind(t), (counts.get(kind(t)) ?? 0) + 1)
  for (const t of targets)
    if (t.operations.includes(kind(t)) && (counts.get(kind(t)) ?? 0) > 1)
      t.operations.push('paste_snapshot')
  return targets
}

function leafValues(props: Record<string, unknown>) {
  const leaves = new Map<string, unknown>()
  function visit(group: Record<string, unknown>, prefix: string) {
    for (const [key, value] of Object.entries(group)) {
      ensure(identifier(key) && !key.includes('.'), '无效属性名')
      const path = prefix + key
      ensure(path.length <= 240 && path.split('.').length <= 16, '无效属性路径')
      if (
        fields(value) &&
        !('type' in value) &&
        !['r', 'g', 'b', 'a'].every((c) => c in value)
      )
        visit(value, path + '.')
      else leaves.set(path, value)
    }
  }
  visit(props, '')
  return leaves
}

function sample(keys: ReturnType<typeof readKeys>, seconds: number) {
  if (typeof keys[0].value === 'number') return sampleNumericKeys(keys, seconds)
  const next = keys.findIndex((k) => k.position > seconds)
  const left = keys[next === -1 ? keys.length - 1 : Math.max(next - 1, 0)]
  // Core strings, booleans and file references hold their left value.
  if (
    next <= 0 ||
    seconds === left.position ||
    !left.connectedRight ||
    left.type === 'hold' ||
    kindOf(left.value) !== 'rgba'
  )
    return left.value
  const right = keys[next]
  const weight = sampleNumericKeys(
    [
      {...left, value: 0},
      {...right, value: 1},
    ],
    seconds,
  )
  return interpolateRgba(left.value as Rgba, right.value as Rgba, weight)
}

function command(t: Target, ...args: unknown[]) {
  return validateEdit({
    uid: t.uid,
    source:
      'target | ' +
      kind(t) +
      '(' +
      args.map((v) => JSON.stringify(v)).join(',') +
      ')',
  })
}

function curves(
  index: SceneIndex,
  t: Target,
  reads: string[],
  context?: SharedDomainContext,
) {
  const data = index.tracks[t.key]
  if (data === undefined) return new Map<string, ReturnType<typeof readKeys>>()
  ensure(
    fields(data) && fields(data.trackIdByPropPath) && fields(data.trackData),
    '无效轨道',
  )
  const paths = Object.entries(data.trackIdByPropPath)
  const tracks = data.trackData
  ensure(
    new Set(paths.map(([, id]) => id)).size === paths.length &&
      Object.keys(tracks).length === paths.length,
    '重复或孤立轨道',
  )
  const result = new Map<string, ReturnType<typeof readKeys>>()
  for (const [path, id] of paths) {
    const parts = JSON.parse(path)
    ensure(
      identifier(id) &&
        Array.isArray(parts) &&
        parts.every((v) => identifier(v) && !v.includes('.')) &&
        JSON.stringify(parts) === path,
      '无效轨道路径',
    )
    const prop = parts.join('.')
    const keys = readKeys(tracks[id])
    ensure(
      isTransformKeys([
        {
          property: 'position',
          axis: 'x',
          keys: keys.map((k) => ({...k, value: 0})),
        },
      ]),
      '无效关键帧',
    )
    // Run the ordinary channel and key validators without applying a change.
    const first = keys[0]
    const literal =
      kind(t) === 'property'
        ? codecFor(t.key, prop, first.value, context, reads).encode(first.value)
        : first.value
    const op = command(t, 'key', prop, first.id, literal)
    if (kind(t) === 'property')
      editProperty(index, t.key, t.uid, op, reads, context)
    else editSequence(index, t.key, op, t.uid, false)
    result.set(prop, keys)
  }
  return result
}

export function pasteSceneSnapshot(
  index: SceneIndex,
  uid: string,
  args: readonly unknown[],
  targets: Target[],
  context?: SharedDomainContext,
): SharedChange {
  const [sourceUid, from, to] = args
  const a = targets.find((t) => t.uid === sourceUid),
    b = targets.find((t) => t.uid === uid)
  ensure(
    a &&
      b &&
      a !== b &&
      kind(a) === kind(b) &&
      [a, b].every((t) => t.operations.includes('paste_snapshot')),
    '快照来源和目标不兼容',
  )
  const length = index.scene.sequence?.length ?? 0
  ensure(
    typeof from === 'number' &&
      typeof to === 'number' &&
      from <= length &&
      to <= length,
    '无效时间',
  )
  const type = kind(a)
  const reads = [a.uid, 'object:' + a.uid, 'object:' + uid, 'sequence:' + a.key]
  const writes = [uid, 'sequence:' + b.key]
  const source = structuredClone(index.objects[a.key] ?? {})
  const target = index.objects[b.key] ?? {}
  const values = leafValues(source)
  const dest = leafValues(target)
  const sampled = curves(index, a, reads, context)
  const animated = curves(index, b, reads, context)
  for (const [name, keys] of sampled) values.set(name, sample(keys, from))

  let state: unknown = index.project
  if (type === 'property') {
    // Without declared defaults only identical stored property sets are safe.
    const left = context?.properties?.get(a.key),
      right = context?.properties?.get(b.key)
    if (left || right)
      ensure(
        left &&
          right &&
          left.size === right.size &&
          [...left].every(([p, k]) => right.get(p) === k),
        '属性模板不兼容',
      )
    else
      ensure(
        [...dest.keys(), ...animated.keys()].every((p) => values.has(p)) &&
          [...values.keys()].every((p) => dest.has(p) || animated.has(p)),
        '属性模板不兼容',
      )
    for (const name of new Set([
      ...values.keys(),
      ...dest.keys(),
      ...animated.keys(),
    ])) {
      const raw = values.get(name)
      const original = dest.get(name) ?? animated.get(name)?.[0]?.value
      if (raw !== undefined && original !== undefined)
        ensure(kindOf(raw) === kindOf(original), '属性类型不兼容')
      const value = values.has(name)
        ? codecFor(a.key, name, raw, context, reads).encode(raw)
        : undefined
      if (values.has(name) && !sampled.has(name))
        editProperty(
          index,
          a.key,
          a.uid,
          command(a, 'set', name, value),
          reads,
          context,
        )
      if (animated.has(name)) continue
      const op = values.has(name)
        ? command(b, 'set', name, value)
        : command(b, 'reset', name)
      state = editProperty(
        readScene(state),
        b.key,
        uid,
        op,
        reads,
        context,
      ).state
    }
  } else {
    driverResources(index, [a.key], reads, [])
    driverResources(index, [b.key], reads, writes)
    const props: Record<string, unknown> = {}
    function assign(name: string, value: unknown) {
      const [group, axis] = name.split('.')
      if (!axis) props[group] = value
      else {
        const prior = props[group]
        props[group] = {...(fields(prior) ? prior : {}), [axis]: value}
      }
    }
    for (const name of [...dest.keys(), ...values.keys()])
      ensure(
        !['reset', 'add_track', 'make_static', 'set'].includes(name),
        '无效属性',
      )
    for (const [name, value] of dest) command(b, name, value)
    for (const [name, value] of values) {
      const op = command(a, name, value)
      if (
        type === 'camera' &&
        (name === 'pathKey' || name === 'aimTarget') &&
        value
      )
        editCamera(index, a.key, op, context)
      if (!animated.has(name)) assign(name, value)
    }
    for (const name of animated.keys())
      if (dest.has(name)) assign(name, dest.get(name))
    if (
      type === 'path' &&
      (pathPoints(props.points).length > 1 ||
        index.drivers.consumers.has(b.key))
    )
      pathSample(props)
    if (type === 'camera') {
      for (const name of animated.keys()) {
        if (name.startsWith('position.'))
          ensure(!props.pathKey, '摄像机位置受路径驱动')
        if (name.startsWith('rotation.'))
          ensure(
            !props.aimTarget && !(props.pathKey && props.pathOrient),
            '摄像机旋转受目标驱动',
          )
      }
      writes.push('binding:' + uid)
    }
    state = update(index, {...index.objects, [b.key]: props})
  }
  for (const [name, keys] of animated) {
    const raw = values.get(name)
    ensure(
      raw !== undefined &&
        (type === 'property' || validSequenceValue(type, name, raw)),
      '复制源缺少对应数值',
    )
    const value =
      type === 'property'
        ? codecFor(a.key, name, raw, context, reads).encode(raw)
        : raw
    const current = readScene(state)
    const old = keys.find((k) => k.position === to)
    let id = 'paste-' + to
    while (keys.some((k) => k.id === id)) id += '-'
    const op = old
      ? command(b, 'key', name, old.id, value)
      : command(b, 'add_key', name, id, to, value)
    state = (
      type === 'property'
        ? editProperty(current, b.key, uid, op, reads, context)
        : editSequence(current, b.key, op, uid, false)
    ).state
  }
  if (type !== 'property')
    driverResources(readScene(state), [b.key], reads, writes)
  return {state, reads, writes, exclusive: true}
}
