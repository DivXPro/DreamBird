import {
  addCharacterPathClip,
  removeCharacterPathClip,
  parseCharacterPathTimeline,
  type CharacterPathClip,
  serializeCharacterPathTimeline,
  updateCharacterPathClip,
} from '../characterPaths/timeline'
import {validCurve} from '../characterPaths/progress'
import {
  objectChannelsFor,
  playableTracks,
  stripEndMs,
} from '../animationStrips/model'
import {animation} from './domainAnimation'
import type {Call} from '../agent/pipe/parser'
import {driverResources} from './domainDrivers'
import {pathSample} from './domainPath'
import {ensure, validateEdit} from './domainPipe'
import {fields, update, type Item, type SceneIndex} from './domainScene'
import type {SharedEdit} from './shared'

function replayable(edit: SharedEdit) {
  try {
    validateEdit(edit)
    return true
  } catch {
    return false
  }
}

function pathClipEdit(
  uid: string,
  id: string,
  patch: Record<string, unknown>,
): SharedEdit {
  return {
    uid,
    source:
      'target | path_clip(' +
      JSON.stringify(id) +
      ',' +
      JSON.stringify(JSON.stringify(patch)) +
      ')',
  }
}

function pathOrientationEdit(
  uid: string,
  follow: boolean | 'default' | undefined,
  options: Record<string, boolean | number | 'default'>,
): SharedEdit {
  const values: string[] = []
  if (follow !== undefined) values.push(JSON.stringify(follow))
  for (const [key, value] of Object.entries(options))
    values.push(key + '=' + JSON.stringify(value))
  return {uid, source: 'target | path_orientation(' + values.join(',') + ')'}
}

function uniqueBinding(index: SceneIndex, pathKey: unknown, pathId: string) {
  if (typeof pathKey !== 'string') return false
  let match: string | undefined
  for (const [id, key] of index.drivers.byId) {
    if (key !== pathKey) continue
    if (match !== undefined) return false
    match = id
  }
  return match === pathId
}

function unwrappedCurve(curve: CharacterPathClip['progressCurve']) {
  return curve.some((key) => key.value < 0 || key.value > 100)
}

export function allowsStaticPathClips(tracks: unknown) {
  if (tracks === undefined) return true
  if (!fields(tracks) || !fields(tracks.trackIdByPropPath)) return false
  return Object.keys(tracks.trackIdByPropPath).every((encoded) => {
    try {
      const [field] = JSON.parse(encoded)
      return (
        typeof field === 'string' &&
        !field.startsWith('characterPath') &&
        !['animationTracks', 'animation', 'animationRootMotion'].includes(field)
      )
    } catch {
      return false
    }
  })
}

export function editPathClip(index: SceneIndex, item: Item, op: Call) {
  const [id, payload] = op.args.map(String)
  const parsed = parseCharacterPathTimeline(
    item.props.characterPathClips as string | undefined,
  )
  ensure(parsed.kind !== 'invalid' && !parsed.legacy, '需要第 2 版路径片段')
  if (op.text === 'path_orientation') {
    const {uid, key, props} = item
    const requested = op.args[0]
    const model = props.characterPathModelOrient !== undefined
    const fallback = model ? false : true
    const follow =
      requested === 'default'
        ? fallback
        : typeof requested === 'boolean'
          ? requested
          : undefined
    // Changes to tilt and weight affect the entire track. Validate from the
    // earliest affected clip, including explicit heading overrides.
    const affected = parsed.document.clips.find(
      (clip) => op.options.size || model || clip.orient == null,
    )
    if (affected) {
      const orient =
        follow !== undefined && (model || affected.orient == null)
          ? follow
          : affected.orient
      editPathClip(index, item, {
        ...op,
        text: 'path_clip',
        args: [affected.id, JSON.stringify({orient})],
      })
    }
    const reads = ['object:' + uid]
    const writes = ['transform:' + uid, 'binding:' + uid]
    driverResources(index, [key], reads, writes)
    const next = {...props}
    const orientation = model
      ? 'characterPathModelOrient'
      : 'characterPathOrient'
    if (requested !== undefined) {
      if (requested === 'default') delete next[orientation]
      else next[orientation] = requested
    }
    if (op.options.has('influence')) {
      const value = op.options.get('influence')
      if (value === 'default') delete next.characterPathInfluence
      else next.characterPathInfluence = value
    }
    if (op.options.has('tilt')) {
      const value = op.options.get('tilt')
      if (value === 'default') delete next.characterPathTilt
      else next.characterPathTilt = value
    }
    let inverse: SharedEdit[] | undefined
    let restoreFollow: boolean | 'default' | undefined
    const restoreOptions: Record<string, boolean | number | 'default'> = {}
    let possible = true
    if (requested !== undefined) {
      const old = props[orientation]
      if (old === undefined) restoreFollow = 'default'
      else if (typeof old === 'boolean') restoreFollow = old
      else possible = false
    }
    if (op.options.has('influence')) {
      const old = props.characterPathInfluence
      if (old === undefined) restoreOptions.influence = 'default'
      else if (typeof old === 'number' && Number.isFinite(old))
        restoreOptions.influence = old
      else possible = false
    }
    if (op.options.has('tilt')) {
      const old = props.characterPathTilt
      if (old === undefined) restoreOptions.tilt = 'default'
      else if (typeof old === 'boolean') restoreOptions.tilt = old
      else possible = false
    }
    if (possible) {
      const candidate = pathOrientationEdit(uid, restoreFollow, restoreOptions)
      if (replayable(candidate)) inverse = [candidate]
    }
    return {
      state: update(index, {...index.objects, [key]: next}),
      reads,
      writes,
      exclusive: false,
      ...(inverse ? {inverse} : {}),
    }
  }
  const patch: unknown = JSON.parse(payload)
  ensure(fields(patch), '无效路径片段属性')
  const {action, ...values} = patch
  const adding = action === 'add'
  const removing = action === 'remove'
  ensure(
    adding || removing || !Object.hasOwn(patch, 'action'),
    '无效路径片段操作',
  )
  const current = parsed.document.clips.find((clip) => clip.id === id)
  ensure(adding ? !current : current, '路径片段标识失效')
  const keys = Object.keys(values)
  ensure(
    (removing ? !keys.length : keys.length) &&
      keys.every((key) =>
        ['startMs', 'endMs', 'progressCurve', 'orient', 'pathKey'].includes(
          key,
        ),
      ),
    '无效路径片段属性',
  )
  const next = {...current, ...values, id} as CharacterPathClip
  if (adding || Object.hasOwn(values, 'pathKey')) {
    const binding = [...index.drivers.byId].find(
      ([, key]) => key === values.pathKey,
    )
    ensure(binding, '路径缺少稳定标识')
    next.pathId = binding[0]
    pathSample(index.objects[binding[1]] ?? {})
  }
  ensure(
    validCurve(next.progressCurve, current?.unwrapped === true),
    '路径进度曲线超出范围或格式无效',
  )
  ensure(
    allowsStaticPathClips(index.tracks[item.key]),
    '路径片段已由原生轨道驱动',
  )
  const length = index.scene.sequence?.length
  ensure(
    typeof length === 'number' &&
      Number.isFinite(length) &&
      Number.isFinite(next.startMs) &&
      Number.isFinite(next.endMs) &&
      next.startMs >= 0 &&
      next.endMs > next.startMs &&
      next.endMs <= length * 1000,
    '路径片段超过时间轴范围',
  )
  for (const clip of parsed.document.clips) {
    const key = index.drivers.byId.get(clip.pathId)
    ensure(key, '路径片段引用失效')
    pathSample(index.objects[key] ?? {})
  }
  const timeline = adding
    ? addCharacterPathClip(parsed.document, next)
    : removing
      ? removeCharacterPathClip(parsed.document, id)
      : updateCharacterPathClip(parsed.document, id, next)
  const tracks = animation(item.props.animationTracks)
  // Changing orientation also releases the old rotation channel.
  const inherited =
    item.props.characterPathModelOrient ?? item.props.characterPathOrient
  const ignoresRotation =
    (next.orient ?? inherited) === false &&
    (adding || (current?.orient ?? inherited) === false)
  ensure(!item.props.animation || tracks, '无法验证原动画的根运动')
  const firstAffectedTime = Math.min(
    current?.startMs ?? next.startMs,
    next.startMs,
  )
  const track = index.tracks[item.key]
  if (fields(track) && fields(track.trackIdByPropPath))
    for (const encoded of Object.keys(track.trackIdByPropPath)) {
      const [field] = JSON.parse(encoded)
      ensure(
        field !== 'position' && (field !== 'rotation' || ignoresRotation),
        '原生变换轨道接管了路径通道',
      )
    }
  for (const layer of tracks ? playableTracks(tracks) : [])
    for (const strip of layer.strips) {
      if (strip.influence === 0 || stripEndMs(strip) < firstAffectedTime)
        continue
      if (layer.kind !== 'object')
        throw new Error('无法验证重叠骨骼动画的根运动')
      const channels = objectChannelsFor(strip)
      ensure(
        !strip.baked &&
          !channels.includes('position') &&
          (ignoresRotation || !channels.includes('quaternion')),
        '对象动画或烘焙与路径通道重叠',
      )
    }
  const value = serializeCharacterPathTimeline(timeline)
  ensure(
    parseCharacterPathTimeline(value).kind !== 'invalid',
    '无效路径片段时间或曲线',
  )
  const {uid, key} = item
  let inverse: SharedEdit[] | undefined
  if (adding) {
    inverse = [pathClipEdit(uid, id, {action: 'remove'})]
  } else if (removing) {
    if (
      current &&
      validCurve(current.progressCurve, false) &&
      uniqueBinding(index, current.pathKey, current.pathId)
    ) {
      const candidate = pathClipEdit(uid, id, {
        action: 'add',
        pathKey: current.pathKey,
        startMs: current.startMs,
        endMs: current.endMs,
        progressCurve: current.progressCurve,
        orient: current.orient,
      })
      if (replayable(candidate)) inverse = [candidate]
    }
  } else if (current) {
    const patch: Record<string, unknown> = {}
    let possible = true
    for (const field of keys) {
      if (field === 'pathKey') {
        if (uniqueBinding(index, current.pathKey, current.pathId))
          patch.pathKey = current.pathKey
        else possible = false
      } else if (field === 'progressCurve') {
        if (
          unwrappedCurve(current.progressCurve) &&
          !unwrappedCurve(next.progressCurve)
        )
          possible = false
        else patch.progressCurve = current.progressCurve
      } else patch[field] = current[field as keyof CharacterPathClip]
    }
    if (possible) {
      const candidate = pathClipEdit(uid, id, patch)
      if (replayable(candidate)) inverse = [candidate]
    }
  }
  const reads = ['binding:' + uid]
  const writes = ['transform:' + uid, 'pathClip:' + JSON.stringify([uid, id])]
  if (adding || removing || next.pathId !== current?.pathId)
    writes.push('binding:' + uid)
  driverResources(index, [key], reads, writes)
  if (!removing && next.pathId !== current?.pathId)
    driverResources(index, [next.pathKey], reads, [])
  return {
    state: update(index, {
      ...index.objects,
      [key]: {...item.props, characterPathClips: value},
    }),
    reads,
    writes,
    exclusive: false,
    ...(inverse ? {inverse} : {}),
  }
}
