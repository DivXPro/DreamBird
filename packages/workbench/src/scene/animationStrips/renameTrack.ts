import {
  parseCharacterPathTimeline,
  serializeCharacterPathTimeline,
} from '../characterPaths/timeline'
import {parseAnimationTracks} from './model'
import {validTrackName} from './trackName'

export function renameTrack(raw: string, id: string, name: string) {
  if (!validTrackName(name)) throw new Error('无效轨道名称')
  if (!id) {
    const state = parseCharacterPathTimeline(raw)
    if (state.kind !== 'clips' || state.legacy)
      throw new Error('路径轨道不可编辑')
    return {
      previous: state.document.name ?? '',
      value: serializeCharacterPathTimeline({
        ...state.document,
        name: name || undefined,
      }),
    }
  }
  const state = parseAnimationTracks(raw)
  if (state.kind !== 'tracks') throw new Error('动画轨道不可编辑')
  const track = state.document.tracks.find((t) => t.id === id)
  if (!track) throw new Error('未找到动画轨道')
  return {
    previous: track.name ?? '',
    value: JSON.stringify({
      ...state.document,
      tracks: state.document.tracks.map((t) =>
        t === track ? {...t, name: name || undefined} : t,
      ),
    }),
  }
}
