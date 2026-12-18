import {Matrix4, Vector3} from 'three'
import {
  buildPathSampler,
  buildWorldPathCurve,
  composePathMatrix,
  IDENTITY_PATH_TRANSFORM,
  parsePathPoints,
  serializePathPoints,
  withClosed,
  withMovedPoint,
  withMovedU,
} from '../pathModel'
import type {Call} from '../agent/pipe/parser'
import {ensure, identifier, tuple} from './domainPipe'
import {fields, update, readScene, type SceneIndex} from './domainScene'

export function pathPoints(raw: unknown) {
  const json = raw ?? '[]'
  ensure(typeof json === 'string', '无效路径控制点')
  const entries: unknown = JSON.parse(json)
  const points = parsePathPoints(json)
  const closed = points[0]?.closed === true
  ensure(!closed || points.length >= 3, '闭合路径至少需要三个控制点')
  ensure(
    Array.isArray(entries) &&
      entries.length <= 256 &&
      points.length === entries.length &&
      points.every((point, i) => {
        const raw = entries[i]
        return (
          identifier(point.key) &&
          fields(raw) &&
          (raw.u === undefined || raw.u === point.u) &&
          (raw.handles === undefined || !!point.handles) &&
          raw.tilt === point.tilt &&
          raw.closed === point.closed &&
          raw.handleType === point.handleType &&
          Object.keys(raw).every((key) =>
            [
              'key',
              'position',
              'handles',
              'u',
              'tilt',
              'closed',
              'handleType',
            ].includes(key),
          )
        )
      }) &&
      new Set(points.map(({key}) => key)).size === points.length,
    '无效或重复的路径控制点',
  )
  let previous = 0
  for (const [index, point] of points.entries()) {
    if (point.u === undefined) continue
    const end = !closed && index === points.length - 1
    const valid =
      index === 0
        ? point.u === 0
        : end
          ? point.u === 1
          : point.u > previous && point.u < 1
    ensure(valid, '控制点进度锚点须与路径顺序一致')
    previous = point.u
  }
  return points
}

export function pathTransform(props: Record<string, unknown>) {
  const result = {...IDENTITY_PATH_TRANSFORM}
  for (const axis of ['position', 'rotation', 'scale'] as const) {
    const value = props[axis]
    if (value === undefined) continue
    ensure(
      fields(value) &&
        Object.entries(value).every(
          ([key, number]) =>
            ['x', 'y', 'z'].includes(key) && Number.isFinite(number),
        ),
      '无效路径变换',
    )
    result[axis] = {...result[axis], ...value}
  }
  return result
}

export function pathSample(props: Record<string, unknown>) {
  const points = pathPoints(props.points)
  const transform = pathTransform(props)
  const sampler = buildPathSampler(points, transform)
  ensure(
    points.length > 0 && (points.length === 1 || sampler),
    '路径缺少有效几何',
  )
  const first = points[0]!
  const firstPosition = new Vector3()
    .copy(first.position)
    .applyMatrix4(composePathMatrix(transform, new Matrix4()))
  ensure(firstPosition.toArray().every(Number.isFinite), '路径变换超出数值范围')
  return (progress: number) =>
    sampler?.sample(progress) ?? {
      position: firstPosition,
      tangent: new Vector3(),
      tilt: first.tilt ?? 0,
    }
}

export function editPath(props: Record<string, unknown>, op: Call) {
  const [field, value, param] = op.args
  if (field === 'progress') return {...props, progress: value}
  if (field === 'points') {
    pathPoints(value)
    return {...props, points: value}
  }
  const points = pathPoints(props.points)
  if (field === 'closed') {
    ensure(points.length >= (value ? 3 : 2), '控制点数量不足')
    const json = serializePathPoints(withClosed(points, value === true))
    pathPoints(json)
    return {...props, points: json}
  }
  ensure(
    points.some((point) => point.key === value),
    '控制点不存在',
  )
  if (field === 'point') {
    const [x, y, z] = tuple(param, 3)
    return {
      ...props,
      points: serializePathPoints(
        withMovedPoint(points, String(value), {x, y, z}),
      ),
    }
  }
  if (field === 'u') {
    const transform = pathTransform(props)
    const curve = buildWorldPathCurve(points, transform)
    ensure(curve, '路径缺少有效几何')
    const next = withMovedU(points, String(value), Number(param), curve)
    ensure(
      next.some((point) => point.key === value && point.u === param),
      '控制点时间超出可编辑范围',
    )
    return {...props, points: serializePathPoints(next)}
  }
  return {
    ...props,
    points: serializePathPoints(
      points.map((point) =>
        point.key === value ? {...point, tilt: Number(param)} : point,
      ),
    ),
  }
}

export function createPathResource(index: SceneIndex, uid: string, op: Call) {
  const key = uid.slice(5)
  const [characterPathId, points] = op.args
  ensure(
    key.length <= 64 &&
      !key.includes('/') &&
      !['Placements', 'Paths', 'Anchors', 'Cameras'].includes(key) &&
      !index.items.has(uid) &&
      !index.keys.has(key) &&
      !index.paths.has(key) &&
      !index.anchors.has(key) &&
      !index.cameras.has(key) &&
      !Object.hasOwn(index.objects, key) &&
      !Object.hasOwn(index.tracks, key),
    '路径名称冲突',
  )
  const registry = index.objects.Paths ?? {}
  ensure(
    !registry.locked &&
      !index.tracks.Paths &&
      !index.drivers.unknownPathBindings,
    '路径注册表不可编辑',
  )
  const entries = JSON.parse(String(registry.list ?? '[]'))
  ensure(
    !entries.some(
      (entry: Record<string, unknown>) =>
        entry.characterPathId === characterPathId,
    ),
    '路径标识重复',
  )
  pathSample({points})
  const state = update(index, {
    ...index.objects,
    Paths: {
      ...registry,
      list: JSON.stringify([...entries, {pathKey: key, characterPathId}]),
    },
    [key]: {points},
  })
  const next = readScene(state)
  ensure(
    !next.drivers.consumers.has(key) && !next.drivers.invalid.has(key),
    '不能重新绑定已有的悬空引用',
  )
  return {
    state,
    reads: [],
    writes: ['scene:registry', uid],
    created: [uid],
    exclusive: true,
  }
}
