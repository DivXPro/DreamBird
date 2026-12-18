import {
  parseCharacterPathTimeline,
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
import {ensure} from './domainPipe'
import {fields, update, type Item, type SceneIndex} from './domainScene'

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
    String(item.props.characterPathClips),
  )
  ensure(parsed.kind === 'clips' && !parsed.legacy, '需要已有第 2 版路径片段')
  const current = parsed.document.clips.find((clip) => clip.id === id)
  ensure(current, '路径片段不存在')
  const patch: unknown = JSON.parse(payload)
  ensure(
    fields(patch) &&
      Object.keys(patch).length &&
      Object.keys(patch).every((key) =>
        ['startMs', 'endMs', 'progressCurve', 'orient'].includes(key),
      ),
    '无效路径片段属性',
  )
  const next = {...current, ...patch}
  ensure(
    validCurve(next.progressCurve, current.unwrapped === true),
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
      next.endMs <= length * 1000,
    '路径片段超过时间轴范围',
  )
  for (const clip of parsed.document.clips) {
    const key = index.drivers.byId.get(clip.pathId)
    ensure(key, '路径片段引用失效')
    pathSample(index.objects[key] ?? {})
  }
  const timeline = updateCharacterPathClip(parsed.document, id, next)
  const tracks = animation(item.props.animationTracks)
  ensure(!item.props.animation || tracks, '无法验证原动画的根运动')
  const firstAffectedTime = Math.min(current.startMs, next.startMs)
  const track = index.tracks[item.key]
  if (fields(track) && fields(track.trackIdByPropPath))
    for (const encoded of Object.keys(track.trackIdByPropPath)) {
      const [field] = JSON.parse(encoded)
      ensure(
        field !== 'position' && (field !== 'rotation' || next.orient === false),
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
          ((next.orient === false && current.orient === false) ||
            !channels.includes('quaternion')),
        '对象动画或烘焙与路径通道重叠',
      )
    }
  const value = serializeCharacterPathTimeline(timeline)
  ensure(
    parseCharacterPathTimeline(value).kind === 'clips',
    '无效路径片段时间或曲线',
  )
  const {uid, key} = item
  const reads = ['binding:' + uid]
  const writes = ['transform:' + uid, 'pathClip:' + JSON.stringify([uid, id])]
  driverResources(index, [key], reads, writes)
  return {
    state: update(index, {
      ...index.objects,
      [key]: {...item.props, characterPathClips: value},
    }),
    reads,
    writes,
    exclusive: false,
  }
}
