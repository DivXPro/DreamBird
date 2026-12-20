import {isRootMotionSettings} from '../rootMotion/types'
import {isPlaybackCurve} from '../animationStrips/playbackCurve'
import {
  channelId,
  isActionEditorChannels,
  sameKeyTime,
  type ActionEditorChannel,
  type ActionEditorKey,
} from '../actionEditor/keys'
import {
  bakedPosePrefix,
  editableActionFor,
  inlineObjectActionId,
  parseAnimationTracks,
  findAnimationStrip,
  validateAnimationStripUpdate,
  type AnimationTracks,
} from '../animationStrips/model'
import type {Call} from '../agent/pipe/parser'
import {stripBlend, trackBlend} from '../agent/pipe/animationBlend'
import {parsePoseValue, serializeCustomPose} from '../poseMode/poseValue'
import type {Item, SceneIndex} from './domainScene'
import {ensure, identifier, tuple} from './domainPipe'
import type {SharedEdit} from './shared'

function milliseconds(seconds: number) {
  const value = seconds * 1000
  const whole = Math.round(value)
  return whole / 1000 === seconds ? whole : value
}

export function animation(raw: unknown) {
  if (typeof raw !== 'string') return
  const result = parseAnimationTracks(raw)
  return result.kind === 'tracks' ? result.document : undefined
}

export function pose(raw: unknown) {
  if (typeof raw !== 'string') return
  const result = parsePoseValue(raw)
  return result?.kind === 'custom' ? result.bones : undefined
}

function quaternion(value: unknown): [number, number, number, number] {
  const [x, y, z, w] = tuple(value, 4)
  const len = Math.hypot(x, y, z, w)
  ensure(Number.isFinite(len) && len > 1e-10, '无效旋转')
  return [x / len, y / len, z / len, w / len]
}

export function editPose(raw: unknown, op: Call) {
  const bones = pose(raw)
  const [id, rotation] = op.args
  ensure(
    bones && identifier(id) && Object.hasOwn(bones, id) && bones[id],
    '需要已有自定义姿势和骨骼',
  )
  return serializeCustomPose({
    ...bones,
    [id]: {...bones[id], rotation: quaternion(rotation)},
  })
}

function vector(value: unknown) {
  const [x, y, z] = tuple(value, 3)
  return {x, y, z}
}
function rotation(value: unknown) {
  const [x, y, z, w] = quaternion(value)
  return {x, y, z, w}
}

function actionValues(value: ActionEditorKey['value']) {
  const xyz = (vector: {x: number; y: number; z: number}) => [
    vector.x,
    vector.y,
    vector.z,
  ]
  const quat = (q: {x: number; y: number; z: number; w: number}) => [
    q.x,
    q.y,
    q.z,
    q.w,
  ]
  if ('position' in value)
    return [xyz(value.position), quat(value.quaternion), xyz(value.scale)]
  return 'w' in value ? [quat(value)] : [xyz(value)]
}

function editLiteral(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(editLiteral).join(', ') + ']'
  if (
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  )
    return JSON.stringify(value)
  throw new Error('无效动作编辑参数')
}

function actionSource(
  uid: string,
  operation: string,
  args: readonly unknown[],
  options: Record<string, unknown>,
): SharedEdit {
  const values = args.map(editLiteral)
  for (const [key, value] of Object.entries(options)) {
    if (value === undefined) continue
    values.push(key + '=' + editLiteral(value))
  }
  return {
    uid,
    source: 'target | ' + operation + '(' + values.join(', ') + ')',
  }
}

function actionCurveOptions(prior: ActionEditorKey, after?: ActionEditorKey) {
  const options: Record<string, unknown> = {}
  if (prior.interpolation !== undefined)
    options.interpolation = prior.interpolation
  else if (after?.interpolation !== undefined) options.interpolation = 'default'
  if (prior.handles) options.handles = [...prior.handles]
  if (prior.componentCurves)
    options.componentCurves = JSON.stringify(prior.componentCurves)
  else if (after?.componentCurves !== undefined) options.componentCurves = '{}'
  return options
}

export function actionInverseEdit(
  uid: string,
  beforeRaw: unknown,
  afterRaw: unknown,
  op: Call,
) {
  const before = animation(beforeRaw)
  const after = animation(afterRaw)
  const stripId = String(op.options.get('strip'))
  const beforeStrip = before && findAnimationStrip(before, stripId)
  const afterStrip = after && findAnimationStrip(after, stripId)
  if (!before || !after || !beforeStrip || !afterStrip) return
  if (op.text === 'action_fork') {
    const previous = beforeStrip.strip.actionId
    const current = afterStrip.strip.actionId
    if (!previous || !current || previous === current) return
    return actionSource(uid, 'action_fork', [previous], {
      strip: stripId,
      revert: true,
    })
  }
  if (
    op.text !== 'action_key' &&
    op.text !== 'action_move' &&
    op.text !== 'action_delete'
  )
    return
  const beforeAction = editableActionFor(before, beforeStrip.strip)
  const afterAction = editableActionFor(after, afterStrip.strip)
  if (!beforeAction || !afterAction) return
  const name = String(op.args[0])
  const options: Record<string, unknown> = {strip: stripId}
  if (op.options.has('scope')) options.scope = op.options.get('scope')
  const beforeChannel = beforeAction.channels.find(
    (channel) => channelId(channel) === name,
  )
  const afterChannel = afterAction.channels.find(
    (channel) => channelId(channel) === name,
  )
  if (op.text === 'action_move') {
    const from = Number(op.args[1])
    const to = Number(op.args[2])
    return actionSource(uid, 'action_move', [name, to, from], options)
  }
  if (op.text === 'action_delete') {
    const time = Number(op.args[1])
    const timeMs = milliseconds(time)
    const prior = beforeChannel?.keys.find((key) =>
      sameKeyTime(key.timeMs, timeMs),
    )
    if (!prior) return
    return actionSource(
      uid,
      'action_key',
      [name, time, ...actionValues(prior.value)],
      {
        ...options,
        keyId: prior.id,
        ...(prior.interpolation !== undefined && {
          interpolation: prior.interpolation,
        }),
        ...(prior.handles && {handles: [...prior.handles]}),
        ...(prior.componentCurves && {
          componentCurves: JSON.stringify(prior.componentCurves),
        }),
      },
    )
  }
  const time = Number(op.args[1])
  const timeMs = milliseconds(time)
  const afterKey = afterChannel?.keys.find((key) =>
    sameKeyTime(key.timeMs, timeMs),
  )
  if (!afterKey) return
  const replaces = op.options.get('replaces')
  if (typeof replaces === 'string') {
    const prior = beforeChannel?.keys.find((key) => key.id === replaces)
    if (!prior) return
    return actionSource(
      uid,
      'action_key',
      [name, time, ...actionValues(prior.value)],
      {
        ...options,
        keyId: prior.id,
        replaces: afterKey.id,
        ...actionCurveOptions(prior, afterKey),
      },
    )
  }
  const prior = beforeChannel?.keys.find((key) =>
    sameKeyTime(key.timeMs, timeMs),
  )
  if (prior)
    return actionSource(
      uid,
      'action_key',
      [name, time, ...actionValues(prior.value)],
      {
        ...options,
        ...actionCurveOptions(prior, afterKey),
      },
    )
  const insertId = op.options.get('keyId')
  if (typeof insertId === 'string' && afterKey.id !== insertId) return
  return actionSource(uid, 'action_delete', [name, time], options)
}

function compatibleChannels(
  channels: readonly ActionEditorChannel[],
  found: NonNullable<ReturnType<typeof findAnimationStrip>>,
  durationMs: number,
) {
  if (!isActionEditorChannels(channels, durationMs)) return false
  if (found.track.kind === 'object') {
    const supported = found.strip.objectChannels ?? [
      'position',
      'quaternion',
      'scale',
    ]
    return channels.every(
      (channel) => channel.kind !== 'bone' && supported.includes(channel.kind),
    )
  }
  return channels.every((channel) => channel.kind === 'bone')
}

export function forkAction(raw: unknown, op: Call) {
  const doc = animation(raw)
  ensure(doc, '无法读取动画轨道')
  const stripId = op.options.get('strip')
  ensure(identifier(stripId), '需要动画片段')
  const target = op.args[0]
  ensure(identifier(target), '无效动作标识')
  const found = findAnimationStrip(doc, stripId)
  ensure(found?.strip.actionId, '需要可编辑动作')
  const current = doc.actions?.find(
    (action) => action.id === found.strip.actionId,
  )
  ensure(current, '需要可编辑动作')
  ensure(target !== current.id, '动作标识未变化')
  const existing = doc.actions?.find((action) => action.id === target)
  const durationMs = found.strip.sourceDurationMs ?? found.strip.sourceOutMs
  const revert = op.options.get('revert') === true
  if (revert) {
    ensure(existing, '目标动作不存在')
    ensure(
      compatibleChannels(existing.channels, found, durationMs),
      '动作通道与轨道不匹配',
    )
    found.strip.actionId = existing.id
    const referenced = doc.tracks.some((track) =>
      track.strips.some((strip) => strip.actionId === current.id),
    )
    if (!referenced)
      doc.actions = doc.actions?.filter((action) => action !== current)
  } else {
    ensure(!existing, '目标动作标识已存在')
    ensure(
      compatibleChannels(current.channels, found, durationMs),
      '动作通道与轨道不匹配',
    )
    doc.actions = [
      ...(doc.actions ?? []),
      {
        id: target,
        channels: JSON.parse(JSON.stringify(current.channels)),
      },
    ]
    found.strip.actionId = target
  }
  const next = JSON.stringify(doc)
  ensure(animation(next), '无效的动画配置')
  return next
}

function actionEdit(doc: AnimationTracks, id: string, op: Call) {
  const found = findAnimationStrip(doc, id)
  const action = doc.actions?.find((item) => item.id === found?.strip.actionId)
  ensure(found && action, '需要已有可编辑动作')
  const refs = doc.tracks.flatMap((track) =>
    track.strips.filter((strip) => strip.actionId === action.id),
  )
  ensure(
    refs.length === 1 || op.options.get('scope') === 'all',
    '共享动作需要明确 scope="all"',
  )
  const [name, time, to] = op.args
  ensure(identifier(name), '无效动作通道')
  const existing = action.channels.find(
    (channel) => channelId(channel) === name,
  )
  const keyId = op.options.get('keyId')
  const insert = identifier(keyId)
  const bone = name.startsWith('bone:')
  ensure(bone === (found.track.kind !== 'object'), '动作通道与轨道类型不匹配')
  const kind = bone ? 'bone' : name
  ensure(
    kind === 'bone' ||
      kind === 'position' ||
      kind === 'scale' ||
      kind === 'quaternion',
    '无效动作通道',
  )
  const timeMs = milliseconds(Number(time))
  const key = existing?.keys.find((item) => sameKeyTime(item.timeMs, timeMs))
  const replaces = op.options.get('replaces')
  if (insert)
    ensure(!existing?.keys.some((item) => item.id === keyId), '重复关键帧标识')
  if (replaces !== undefined)
    ensure(key && key.id === replaces, '替换关键帧不存在或时间已变化')
  else if (insert) ensure(!key, '关键帧时间重叠')
  else ensure(key, '未找到关键帧')
  const keys = existing?.keys.filter((item) => item !== key) ?? []
  const value = () => {
    if (bone)
      return {
        position: vector(to),
        quaternion: rotation(op.args[3]),
        scale: vector(op.args[4]),
      }
    return kind === 'quaternion' ? rotation(to) : vector(to)
  }
  const interpolationOption = op.options.get('interpolation')
  const interpolation =
    interpolationOption === 'default' ? undefined : interpolationOption
  const curve =
    interpolationOption === 'default'
      ? {interpolation: undefined, handles: undefined}
      : interpolation
        ? {interpolation, handles: op.options.get('handles')}
        : {}
  // Omission preserves existing per-axis overrides. An explicit empty map
  // restores whole-key interpolation, including quaternion slerp.
  const raw = op.options.get('componentCurves')
  const components = typeof raw === 'string' ? JSON.parse(raw) : undefined
  const updated =
    op.text === 'action_move'
      ? [...keys, {...key, timeMs: milliseconds(Number(to))}]
      : op.text === 'action_key'
        ? [
            ...keys,
            {
              ...(insert ? {id: keyId, timeMs} : key!),
              ...curve,
              ...(components && {
                componentCurves: Object.keys(components).length
                  ? components
                  : undefined,
              }),
              value: value(),
            },
          ]
        : keys
  updated.sort((a, b) => a.timeMs - b.timeMs)
  const channels: unknown[] = action.channels.flatMap<unknown>((channel) =>
    channel !== existing
      ? [channel]
      : updated.length
        ? [{...channel, keys: updated}]
        : [],
  )
  if (!existing) {
    channels.push(
      bone
        ? {kind, boneName: name.slice(5), keys: updated}
        : {kind, keys: updated},
    )
    if (!bone && kind !== 'bone')
      for (const ref of refs)
        if (ref.objectChannels && !ref.objectChannels.includes(kind))
          ref.objectChannels.push(kind)
  }
  ensure(channels.length, '无法移除动作的最后一个通道')
  if (!updated.length && !bone)
    for (const ref of refs)
      if (ref.objectChannels)
        ref.objectChannels = ref.objectChannels.filter(
          (value) => value !== kind,
        )
  const duration = Math.min(
    ...refs.map((strip) => strip.sourceDurationMs ?? strip.sourceOutMs),
  )
  ensure(isActionEditorChannels(channels, duration), '动作超出范围或关键帧重叠')
  action.channels = channels
}

export function editAnimation(
  doc: AnimationTracks,
  op: Call,
  lengthMs: number,
) {
  const {text, args, options} = op
  const [a, b] = args
  if (text === 'blend_track') {
    const track = doc.tracks.find((item) => item.id === a)
    ensure(track && track.kind !== 'object', '无法混合此轨道')
    Object.assign(track, trackBlend(op, 'mode'))
  } else if (text === 'action_fork') {
    const parsed = animation(forkAction(JSON.stringify(doc), op))
    ensure(parsed, '无效动画轨道')
    doc.tracks = parsed.tracks
    doc.actions = parsed.actions
  } else if (text.startsWith('action_')) {
    actionEdit(doc, String(options.get('strip')), op)
  } else {
    const id = String(text === 'root_motion' ? options.get('strip') : a)
    const found = findAnimationStrip(doc, id)
    ensure(found, '未找到动画块')
    const {strip, track} = found
    if (text === 'root_motion' || text === 'blend_strip')
      ensure(track.kind !== 'object', '对象轨道不使用骨骼动画参数')
    const target =
      text === 'move_strip' ? doc.tracks.find((item) => item.id === b) : track
    ensure(
      target && (target.kind ?? 'bone') === (track.kind ?? 'bone'),
      '轨道类型不匹配',
    )
    const next = {...strip}
    if (text === 'move_strip' && options.has('start'))
      next.startMs = milliseconds(Number(options.get('start')))
    if (text === 'move_strip') {
      if (options.has('source_in'))
        next.sourceInMs = milliseconds(Number(options.get('source_in')))
      if (options.has('source_out'))
        next.sourceOutMs = milliseconds(Number(options.get('source_out')))
      if (options.has('repeat')) {
        const count = Number(options.get('repeat'))
        ensure(Number.isSafeInteger(count) && count >= 1, '无效循环次数')
        if (count === 1) delete next.repeat
        else next.repeat = count
      }
      if (options.has('curve')) {
        const curve = options.get('curve')
        if (curve === 'linear') delete next.playbackCurve
        else {
          ensure(isPlaybackCurve(curve), '无效播放曲线')
          next.playbackCurve = curve
        }
      }
    }
    if (text === 'root_motion') {
      const raw = options.get('settings')
      ensure(raw === undefined || typeof raw === 'string', '根运动配置无效')
      const settings: unknown =
        raw === undefined ? {...strip.rootMotion, mode: a} : JSON.parse(raw)
      ensure(
        isRootMotionSettings(settings) && settings.mode === a,
        '根运动配置无效',
      )
      next.rootMotion = settings
    }
    if (text === 'blend_strip') Object.assign(next, stripBlend(op))
    validateAnimationStripUpdate(
      doc,
      next,
      strip.sourceDurationMs ?? strip.sourceOutMs,
      lengthMs,
      target.id,
    )
    track.strips = track.strips.filter((item) => item !== strip)
    target.strips.push(next)
    target.strips.sort((l, r) => l.startMs - r.startMs)
  }
  const raw = JSON.stringify(doc)
  ensure(animation(raw), '无效的动画配置')
  return raw
}

export function sharedActionDocuments(index: SceneIndex, item: Item, op: Call) {
  const raw = animation(item.props.animationTracks)
  const stripId = String(op.options.get('strip'))
  const selected = raw && findAnimationStrip(raw, stripId)
  const action = raw?.actions?.find(({id}) => id === selected?.strip.actionId)
  ensure(action, '需要已有可编辑动作')
  const references = []
  for (const owner of index.items.values()) {
    const doc = animation(owner.props.animationTracks)
    if (!doc) continue
    const stored = doc.actions?.find(({id}) => id === action.id)
    const tracks = doc.tracks.flatMap((track) =>
      track.strips
        .filter((strip) => strip.actionId === action.id)
        .map((strip) => ({track, strip})),
    )
    if (!tracks.length) continue
    ensure(
      owner.operations.includes(op.text) &&
        stored &&
        JSON.stringify(stored.channels) === JSON.stringify(action.channels),
      '共享动作内容不一致或对象不可编辑',
    )
    const strip = owner === item ? stripId : tracks[0]!.strip.id
    references.push({
      owner,
      doc,
      tracks,
      op: {...op, options: new Map(op.options).set('strip', strip)},
    })
  }
  ensure(
    references.length === 1 || op.options.get('scope') === 'all',
    '跨文档共享动作需要明确 scope="all"',
  )
  const name = String(op.args[0])
  if (
    name.startsWith('bone:') &&
    !action.channels.some((c) => channelId(c) === name)
  ) {
    const bone = name.slice(5)
    ensure(
      identifier(bone) &&
        references.every(({owner}) =>
          Object.hasOwn(
            owner.entry.rig?.parents ?? pose(owner.props.pose) ?? {},
            bone,
          ),
        ),
      '骨骼通道需要已登记的骨骼',
    )
  }
  const boneAction = action.channels.some(({kind}) => kind === 'bone')
  ensure(
    action.channels.every(({kind}) => (kind === 'bone') === boneAction) &&
      references.every(({tracks}) =>
        tracks.every(({track}) => (track.kind !== 'object') === boneAction),
      ),
    '动作通道与轨道类型不匹配',
  )
  if (boneAction) {
    const {assetId, libraryEntryId, skeletonId} = item.entry
    ensure(
      ((identifier(assetId) && libraryEntryId === undefined) ||
        (identifier(libraryEntryId) && assetId === undefined)) &&
        references.every(
          ({owner}) =>
            !owner.entry.procedural &&
            !owner.entry.primitive &&
            owner.entry.assetId === assetId &&
            owner.entry.libraryEntryId === libraryEntryId,
        ),
      '骨骼动作需要相同的模型资产来源',
    )
    if (references.length > 1)
      ensure(
        identifier(skeletonId) &&
          references.every(({owner}) => owner.entry.skeletonId === skeletonId),
        '跨文档骨骼动作需要相同的显式骨架标识',
      )
  }
  return {action, references}
}

// A new action has no external asset payload. Only the first typed key is
// supplied by the caller. The authority constructs the strip and track.
export function createAction(index: SceneIndex, item: Item, op: Call) {
  const [trackId, stripId, actionId, start, duration, name, value, q, scale] =
    op.args
  ensure(
    identifier(trackId) &&
      identifier(stripId) &&
      identifier(actionId) &&
      identifier(name),
    '无效动作标识',
  )
  const startMs = milliseconds(Number(start))
  const durationMs = milliseconds(Number(duration))
  ensure(
    Number.isFinite(startMs + durationMs) &&
      startMs + durationMs <= Number(index.scene.sequence?.length) * 1000,
    '动画块超出时间轴',
  )
  for (const owner of index.items.values())
    ensure(
      !animation(owner.props.animationTracks)?.actions?.some(
        ({id}) => id === actionId,
      ),
      '动作 ID 已存在',
    )
  const doc: AnimationTracks = animation(item.props.animationTracks) ?? {
    version: 2,
    tracks: [],
  }
  ensure(!findAnimationStrip(doc, stripId), '动画块已存在')
  const bone = name.startsWith('bone:')
  const boneName = name.slice(5)
  if (bone) {
    const {assetId, libraryEntryId, primitive, procedural} = item.entry
    ensure(
      !primitive &&
        !procedural &&
        identifier(assetId) !== identifier(libraryEntryId) &&
        identifier(boneName) &&
        Object.hasOwn(
          item.entry.rig?.parents ?? pose(item.props.pose) ?? {},
          boneName,
        ),
      '骨骼动作需要已登记的模型和骨骼',
    )
  } else
    ensure(
      name === 'position' || name === 'scale' || name === 'quaternion',
      '无效物体通道',
    )
  const first = {
    id: 'first',
    timeMs: 0,
    value: bone
      ? {position: vector(value), quaternion: rotation(q), scale: vector(scale)}
      : name === 'quaternion'
        ? rotation(value)
        : vector(value),
  }
  const channels = [
    bone
      ? {kind: 'bone', boneName, keys: [first]}
      : {kind: name, keys: [first]},
  ]
  ensure(isActionEditorChannels(channels, durationMs), '无效动作通道')
  const created = [
    'clip:' + JSON.stringify([item.uid, stripId]),
    'action:' + actionId,
  ]
  let track = doc.tracks.find(({id}) => id === trackId)
  if (!track) {
    track = {id: trackId, kind: bone ? 'bone' : 'object', strips: []}
    doc.tracks.push(track)
    created.push('track:' + JSON.stringify([item.uid, trackId]))
  }
  ensure((track.kind !== 'object') === bone, '轨道类型不匹配')
  track.strips.push({
    id: stripId,
    actionId,
    startMs,
    sourceInMs: 0,
    sourceOutMs: durationMs,
    sourceDurationMs: durationMs,
    baked: true,
    assetId: bone ? bakedPosePrefix + actionId : inlineObjectActionId,
    ...(name === 'position' || name === 'scale' || name === 'quaternion'
      ? {objectChannels: [name]}
      : {}),
  })
  track.strips.sort((a, b) => a.startMs - b.startMs)
  ;(doc.actions ??= []).push({id: actionId, channels})
  const raw = JSON.stringify(doc)
  ensure(animation(raw), '动画块冲突或动作参数无效')
  return {raw, created, bone, trackId}
}

export function removeStrip(index: SceneIndex, item: Item, stripId: string) {
  const doc = animation(item.props.animationTracks)
  const found = doc && findAnimationStrip(doc, stripId)
  ensure(doc && found, '未找到动画块')
  const {track, strip} = found
  const {uid} = item
  const removed = ['clip:' + JSON.stringify([uid, stripId])]
  track.strips = track.strips.filter((s) => s !== strip)
  const trackKey = 'track:' + JSON.stringify([uid, track.id])
  if (!track.strips.length) {
    doc.tracks = doc.tracks.filter((t) => t !== track)
    removed.push(trackKey)
  }
  const actionId = strip.actionId
  if (
    actionId &&
    !doc.tracks.some((t) => t.strips.some((s) => s.actionId === actionId))
  ) {
    doc.actions = doc.actions?.filter((a) => a.id !== actionId)
    if (
      ![...index.items.values()].some(
        (other) =>
          other !== item &&
          animation(other.props.animationTracks)?.actions?.some(
            (a) => a.id === actionId,
          ),
      )
    )
      removed.push('action:' + actionId)
  }
  const props = {...item.props}
  if (doc.tracks.length) {
    props.animationTracks = JSON.stringify(doc)
    ensure(animation(props.animationTracks), '无效的动画配置')
  } else {
    ensure(!doc.actions?.length, '存在未引用的动作，不能移除最后一条轨道')
    delete props.animationTracks
  }
  return {props, removed, trackKey, strip, bone: track.kind !== 'object'}
}
