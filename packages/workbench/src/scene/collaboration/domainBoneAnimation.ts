import {isPlaybackCurve} from '../animationStrips/playbackCurve'
import {hasBoneMapping} from './boneMapping'
import {
  addStrip,
  canRemoveEmptyBoneTrack,
  parseAnimationTracks,
  type AnimationTracks,
} from '../animationStrips/model'
import type {Call} from '../agent/pipe/parser'
import {ensure, identifier} from './domainPipe'
import {update, type SceneIndex, type Item} from './domainScene'
import type {SharedDomainContext} from './domainTexture'
import type {SharedChange} from './shared'

export function editBoneAnimation(
  index: SceneIndex,
  item: Item,
  op: Call,
  context?: SharedDomainContext,
): SharedChange {
  const {entry, props, uid, key} = item
  const model = entry.libraryEntryId ?? entry.assetId
  const catalog = context?.animationCatalog
  ensure(
    identifier(model) && catalog && catalog.clips.size > 0,
    '模型或动作目录不可用',
  )
  const rig = catalog.modelRigs.get(model)
  ensure(identifier(rig) && rig !== 'static', '模型骨架未登记')
  const length = index.scene.sequence?.length
  ensure(
    typeof length === 'number' && Number.isFinite(length) && length > 0,
    '无效时间轴',
  )
  const state = parseAnimationTracks(String(props.animationTracks ?? ''))
  ensure(state.kind !== 'invalid', '无法读取现有轨道')
  let doc: AnimationTracks =
    state.kind === 'tracks' ? state.document : {version: 2, tracks: []}
  const [trackId, id, assetId, startMs, sourceOutMs, repeat] = op.args as [
    string,
    string,
    string,
    number,
    number,
    number,
  ]
  const track = doc.tracks.find((t) => t.id === trackId)
  const trackKey = 'track:' + JSON.stringify([uid, trackId])
  const reads = [
    'object:' + uid,
    'binding:' + uid,
    'transform:' + uid,
    'asset:' + model,
  ]
  const writes = ['skeleton:' + item.skeleton, 'pose:' + uid, trackKey]
  if (op.text === 'remove_bone_track') {
    ensure(
      track && canRemoveEmptyBoneTrack(track),
      '只能移除未锁定的空骨骼轨道',
    )
    const next = {...props}
    doc.tracks = doc.tracks.filter((t) => t !== track)
    if (doc.tracks.length) {
      const encoded = JSON.stringify(doc)
      next.animationTracks = encoded
      ensure(parseAnimationTracks(encoded).kind === 'tracks', '动画轨道无效')
    } else {
      ensure(!doc.actions?.length, '存在未引用的动作，不能移除最后一条轨道')
      delete next.animationTracks
    }
    return {
      state: update(index, {...index.objects, [key]: next}),
      reads,
      writes,
      removed: [trackKey],
      exclusive: true,
    }
  }
  const created: string[] = []
  if (op.text === 'add_bone_track') {
    ensure(!track, '轨道已存在')
    doc = {
      ...doc,
      version: 2,
      tracks: [...doc.tracks, {id: trackId, kind: 'bone', strips: []}],
    }
    created.push(trackKey)
  } else {
    const clip = catalog.clips.get(assetId)
    ensure(
      clip &&
        (clip.rig === rig || hasBoneMapping(index.project, model, assetId)) &&
        Number.isFinite(clip.durationMs) &&
        clip.durationMs > 0,
      '动作未登记或骨架不匹配',
    )
    ensure(track && track.kind !== 'object', '需要已有骨骼轨道')
    const sourceInMs = op.options.has('sourceInMs')
      ? op.options.get('sourceInMs')
      : 0
    const curve = op.options.get('curve')
    ensure(
      typeof sourceInMs === 'number' &&
        Number.isFinite(sourceInMs) &&
        sourceInMs >= 0 &&
        sourceInMs < sourceOutMs,
      '无效片段起点',
    )
    ensure(curve === undefined || isPlaybackCurve(curve), '无效播放曲线')
    doc = addStrip(
      {kind: 'tracks', document: doc},
      {
        id,
        assetId,
        startMs,
        sourceInMs,
        ...(curve && (curve[0] !== curve[1] || curve[2] !== curve[3])
          ? {playbackCurve: curve}
          : {}),
        sourceOutMs,
        sourceDurationMs: clip.durationMs,
        ...(repeat === 1 ? {} : {repeat}),
      },
      trackId,
      clip.durationMs,
      length * 1000,
    )
    reads.push('asset:' + assetId)
    created.push('clip:' + JSON.stringify([uid, id]))
  }
  const animationTracks = JSON.stringify(doc)
  ensure(
    parseAnimationTracks(animationTracks).kind === 'tracks',
    '动画轨道无效',
  )
  return {
    state: update(index, {
      ...index.objects,
      [key]: {...props, animationTracks},
    }),
    reads,
    writes,
    created,
    exclusive: true,
  }
}
