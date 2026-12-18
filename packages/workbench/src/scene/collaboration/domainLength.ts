import type {Call} from '../agent/pipe/parser'
import {parseAnimationTracks, stripEndMs} from '../animationStrips/model'
import {parseCharacterPathTimeline} from '../characterPaths/timeline'
import {ensure} from './domainPipe'
import {fields, type SceneIndex} from './domainScene'

// Length belongs to the entire Scene, including hidden and locked objects.
// Never clamp or remove an authored key or clip to make a resize fit.
export function editLength(index: SceneIndex, uid: string, op: Call) {
  const {project, scene, tracks, objects} = index
  const sequence = scene.sequence
  const seconds = op.args[0]
  ensure(
    uid === 'scene:sequence' &&
      sequence &&
      typeof sequence.length === 'number' &&
      Number.isFinite(sequence.length) &&
      sequence.length > 0 &&
      typeof seconds === 'number' &&
      Number.isFinite(seconds * 1000) &&
      seconds > 0,
    '无效动画时间轴',
  )
  // Match sequence.setLength in sync-server/state/schema before checking bounds.
  const length = Math.max(0.01, Number(seconds.toFixed(2)))
  for (const data of Object.values(tracks)) {
    ensure(fields(data) && fields(data.trackData), '无效动画轨道')
    for (const track of Object.values(data.trackData)) {
      ensure(
        fields(track) &&
          fields(track.keyframes) &&
          fields(track.keyframes.byId) &&
          fields(track.keyframes.allIds),
        '无效动画轨道',
      )
      const {byId, allIds} = track.keyframes
      ensure(
        Object.keys(byId).length === Object.keys(allIds).length,
        '无效关键帧标识',
      )
      for (const [id, key] of Object.entries(byId)) {
        ensure(
          fields(key) &&
            key.id === id &&
            allIds[id] === true &&
            typeof key.position === 'number' &&
            key.position >= 0 &&
            key.position <= length,
          '关键帧超出时间轴',
        )
      }
    }
  }
  for (const props of Object.values(objects)) {
    if (props.animationTracks !== undefined) {
      ensure(typeof props.animationTracks === 'string', '无效动画配置')
      const parsed = parseAnimationTracks(props.animationTracks)
      ensure(parsed.kind !== 'invalid', '无效动画配置')
      if (parsed.kind === 'tracks')
        for (const track of parsed.document.tracks)
          for (const strip of track.strips)
            ensure(stripEndMs(strip) <= length * 1000, '动画块超出时间轴')
    }
    if (props.characterPathClips !== undefined) {
      ensure(typeof props.characterPathClips === 'string', '无效路径片段')
      const parsed = parseCharacterPathTimeline(props.characterPathClips)
      ensure(parsed.kind !== 'invalid', '无效路径片段')
      for (const clip of parsed.document.clips)
        ensure(clip.endMs <= length * 1000, '路径片段超出时间轴')
    }
  }
  return {
    state: {
      ...project,
      sheetsById: {
        ...project.sheetsById,
        Scene: {...scene, sequence: {...sequence, length}},
      },
    },
    reads: [],
    writes: ['scene:sequence'],
    exclusive: true,
  }
}
