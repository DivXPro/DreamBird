import {
  channelId,
  isActionEditorChannels,
  sameKeyTime,
} from '../actionEditor/keys'
import {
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
  const current = action.channels.find((channel) => channelId(channel) === name)
  ensure(current, '未找到动作通道')
  const timeMs = Number(time) * 1000
  const key = current.keys.find((item) => sameKeyTime(item.timeMs, timeMs))
  ensure(key, '未找到关键帧')
  const keys = current.keys.filter((item) => item !== key)
  const value = () => {
    if (current.kind === 'bone')
      return {
        position: vector(to),
        quaternion: rotation(op.args[3]),
        scale: vector(op.args[4]),
      }
    return current.kind === 'quaternion' ? rotation(to) : vector(to)
  }
  const updated =
    op.text === 'action_move'
      ? [...keys, {...key, timeMs: Number(to) * 1000}]
      : op.text === 'action_key'
        ? [...keys, {...key, value: value()}]
        : keys
  updated.sort((a, b) => a.timeMs - b.timeMs)
  const channels = action.channels.map((channel) =>
    channel === current ? {...channel, keys: updated} : channel,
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
      next.startMs = Number(options.get('start')) * 1000
    if (text === 'root_motion')
      Object.assign(next, {rootMotion: {...strip.rootMotion, mode: a}})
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
