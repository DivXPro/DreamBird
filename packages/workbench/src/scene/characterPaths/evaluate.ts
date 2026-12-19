import type {
  CharacterPathEvaluation,
  CharacterPathValues,
  IdentifiedPath,
} from './index'
import type {CharacterPathForward, buildCharacterPathSampler} from './sampler'
import {readFollowPathInfluence} from '../followPath'
import {
  characterPathClipProgress,
  parseCharacterPathTimeline,
  type CharacterPathClip,
} from './timeline'
type PathSource = {
  readSampler(key: string): ReturnType<typeof buildCharacterPathSampler>
  readScenePaths(): IdentifiedPath[]
}
export const defaultForward = {x: 0, z: 1}
export function resolveCharacterPathOrientation(
  values: CharacterPathValues,
  supportsOrientation: boolean,
  clipOrientation: boolean | null | undefined,
): boolean {
  return (
    values.characterPathModelOrient ??
    (supportsOrientation &&
      (clipOrientation ?? values.characterPathOrient ?? true))
  )
}

export function evaluatePathClip(
  source: PathSource,
  clip: CharacterPathClip,
  timeMs: number,
  modelForward: CharacterPathForward,
  holding: boolean,
  orient: boolean,
): CharacterPathEvaluation {
  const path = source
    .readScenePaths()
    .find((entry) => entry.characterPathId === clip.pathId)
  const pathKey = path?.pathKey
  if (!pathKey) {
    return {
      status: 'missing',
      pathId: clip.pathId,
      pathKey: clip.pathKey,
      clipId: clip.id,
    }
  }
  const sampler = source.readSampler(pathKey)
  if (!sampler) {
    return {
      status: 'missing',
      pathId: clip.pathId,
      pathKey,
      clipId: clip.id,
    }
  }
  const progress = characterPathClipProgress(clip, timeMs)
  return {
    status: 'active',
    progress,
    pathId: clip.pathId,
    pathKey,
    orient,
    holding,
    clip,
    ...sampler.sample(progress, orient ? modelForward : undefined),
  }
}

/**
 * 视口、导出和 Agent 共用片段时间及进度曲线。
 * 片段内采样;片段间空档与末段之后保持上一段终点;第一段之前不接管。
 */
export function evaluatePathSource(
  source: PathSource,
  values: CharacterPathValues,
  timeMs: number,
  modelForward: CharacterPathForward = defaultForward,
  supportsOrientation = true,
): CharacterPathEvaluation {
  const timeline = parseCharacterPathTimeline(values.characterPathClips)
  if (timeline.kind !== 'clips') return {status: 'unbound'}
  const clips = timeline.document.clips
  let low = 0
  let high = clips.length
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (timeMs >= clips[middle]!.startMs) low = middle + 1
    else high = middle
  }
  if (low === 0) return {status: 'unbound'}
  const clip = clips[low - 1]!
  const evaluation = evaluatePathClip(
    source,
    clip,
    timeMs,
    modelForward,
    timeMs >= clip.endMs,
    resolveCharacterPathOrientation(values, supportsOrientation, clip.orient),
  )
  if (evaluation.status === 'active') {
    // Resolve earlier path geometry lazily, only for synchronized strips.
    evaluation.motion = {
      firstStartMs: clips[0]!.startMs,
      influence: readFollowPathInfluence(values.characterPathInfluence),
      distanceBetween(startMs, endMs) {
        const paths = source.readScenePaths()
        let distance = 0
        for (let index = low - 1; index >= 0; index--) {
          const segment = clips[index]!
          if (segment.endMs <= startMs) break
          if (segment.startMs >= endMs) continue
          const path = paths.find(
            (entry) => entry.characterPathId === segment.pathId,
          )
          if (!path) continue
          const sampler = source.readSampler(path.pathKey)
          if (!sampler) continue
          const at = (time: number) =>
            sampler.distanceAt(characterPathClipProgress(segment, time))
          distance += at(endMs) - at(startMs)
        }
        return distance
      },
    }
  }
  return evaluation
}
