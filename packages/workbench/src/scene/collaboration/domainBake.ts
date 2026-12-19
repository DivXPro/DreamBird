import {isActionEditorChannels} from '../actionEditor/keys'
import {
  bakedPosePrefix,
  inlineObjectActionId,
  parseAnimationTracks,
  type AnimationTracks,
} from '../animationStrips/model'
import {ensure, identifier} from './domainPipe'
import {fields, update, type SceneIndex, type Item} from './domainScene'
import type {SharedDomainContext} from './domainTexture'
import type {SharedChange} from './shared'
import {animation, pose} from './domainAnimation'

// Sampling needs the live renderer. Only validated, evenly timed action keys
// enter the authority. Rebuild tracks here so a bake cannot replace originals.
export function bakeAnimation(
  index: SceneIndex,
  item: Item,
  raw: unknown,
  context?: SharedDomainContext,
): SharedChange {
  ensure(typeof raw === 'string', '烘焙数据无效')
  const payload: unknown = JSON.parse(raw)
  ensure(fields(payload) && Array.isArray(payload.layers), '烘焙数据无效')
  const {layers, fps} = payload
  const seconds = index.scene.sequence?.length
  ensure(
    typeof seconds === 'number' &&
      seconds > 0 &&
      typeof fps === 'number' &&
      Number.isInteger(fps) &&
      fps >= 1 &&
      fps <= 240,
    '无效烘焙帧率',
  )
  const duration = seconds * 1000
  const frames = Math.ceil((duration * fps) / 1000 - 1e-9) + 1
  const {props, entry, key, uid} = item
  const prior = parseAnimationTracks(String(props.animationTracks ?? ''))
  ensure(
    prior.kind !== 'invalid' && (layers.length === 1 || layers.length === 2),
    '动画数据无效',
  )
  const doc: AnimationTracks =
    prior.kind === 'tracks' ? prior.document : {version: 2, tracks: []}
  ensure(!doc.tracks.some((t) => t.strips.some((s) => s.baked)), '已有烘焙片段')
  const actions = new Set<string>()
  for (const other of index.items.values()) {
    const prior = animation(other.props.animationTracks)
    for (const action of prior?.actions ?? []) actions.add(action.id)
  }
  const catalog = context?.animationCatalog
  const rig =
    entry.libraryEntryId && catalog?.modelRigs.get(entry.libraryEntryId)
  const registered = rig ? catalog?.rigBones?.get(rig) : undefined
  const bones = entry.rig?.parents ?? pose(props.pose)
  const created: string[] = []
  const reads = ['object:' + uid, 'binding:' + uid, 'scene:sequence']
  const modelId = entry.assetId ?? entry.libraryEntryId
  if (modelId) reads.push('asset:' + modelId)
  const writes = ['sequence:' + key, 'transform:' + uid]
  for (const track of doc.tracks) {
    writes.push('track:' + JSON.stringify([uid, track.id]))
    for (const strip of track.strips) {
      reads.push('asset:' + strip.assetId)
      writes.push('clip:' + JSON.stringify([uid, strip.id]))
      if (strip.actionId) writes.push('action:' + strip.actionId)
    }
  }
  for (const [i, layer] of layers.entries()) {
    ensure(fields(layer), '无效轨道')
    const {id, trackId, actionId, channels} = layer
    ensure(
      identifier(id) &&
        identifier(trackId) &&
        identifier(actionId) &&
        !actions.has(actionId),
      '标识冲突',
    )
    actions.add(actionId)
    ensure(
      Array.isArray(channels) &&
        frames * (channels.length + (i ? 3 : 0)) <= 250000 &&
        isActionEditorChannels(channels, duration),
      '无效采样数据',
    )
    if (i === 0)
      ensure(
        channels.map((c) => c.kind).join(',') === 'position,quaternion,scale',
        '无效变换通道',
      )
    else {
      ensure(
        channels.length > 0 &&
          channels.every(
            (c) =>
              c.kind === 'bone' &&
              (registered?.has(c.boneName) ||
                (!registered && bones && Object.hasOwn(bones, c.boneName))),
          ),
        '骨骼未登记',
      )
      writes.push('skeleton:' + item.skeleton, 'pose:' + uid)
    }
    for (const channel of channels) {
      ensure(
        channel.keys.length === frames &&
          channel.keys.every(
            (k, n) =>
              k.id === String(n) &&
              k.timeMs === (n === frames - 1 ? duration : (n * 1000) / fps) &&
              Object.keys(k).every((field) =>
                ['id', 'timeMs', 'value'].includes(field),
              ),
          ),
        '采样位置无效',
      )
    }
    doc.version = 2
    ;(doc.actions ??= []).push({id: actionId, channels})
    doc.tracks.push({
      id: trackId,
      kind: i ? 'bone' : 'object',
      ...(i && doc.tracks.some((t) => t.solo && !t.mute) ? {solo: true} : {}),
      strips: [
        {
          id,
          actionId,
          assetId: i ? bakedPosePrefix + duration : inlineObjectActionId,
          baked: true,
          startMs: 0,
          sourceInMs: 0,
          sourceOutMs: duration,
          sourceDurationMs: duration,
        },
      ],
    })
    created.push(
      'action:' + actionId,
      'track:' + JSON.stringify([uid, trackId]),
      'clip:' + JSON.stringify([uid, id]),
    )
  }
  const animationTracks = JSON.stringify(doc)
  ensure(animation(animationTracks), '烘焙轨道冲突')
  return {
    state: update(index, {
      ...index.objects,
      [key]: {...props, animationTracks},
    }),
    reads,
    writes: [...writes, ...created],
    created,
    exclusive: true,
  }
}
