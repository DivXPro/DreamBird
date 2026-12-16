import type {
  AnimationTrackState,
  AnimationStrip,
} from '../animationStrips/model'
import {
  hasSkeletalStripLayer,
  playableTracks,
  stripEndMs,
  stripsInRange,
} from '../animationStrips/model'
import {isRootMotionSettings} from './types'

/** Newly assigned object-level actions opt in explicitly. Older scenes keep
 * their mixer behavior. No synthetic strip is written into the user's tracks. */
export function playbackState(
  state: AnimationTrackState,
  assetId: string,
  raw: string,
  duration: number,
): AnimationTrackState {
  if (
    !assetId ||
    !raw ||
    !Number.isFinite(duration) ||
    duration <= 0 ||
    state.kind === 'invalid'
  )
    return state
  if (hasSkeletalStripLayer(state)) return state
  let settings: unknown
  try {
    settings = JSON.parse(raw)
  } catch {
    return state
  }
  if (!isRootMotionSettings(settings)) return state
  const strip: AnimationStrip = {
    id: 'implicit-action',
    assetId,
    startMs: 0,
    sourceInMs: 0,
    sourceOutMs: duration * 1000,
    repeat: Number.MAX_SAFE_INTEGER,
    rootMotion: settings,
  }
  const base =
    state.kind === 'tracks' ? state.document : {version: 2 as const, tracks: []}
  return {
    kind: 'tracks',
    document: {
      ...base,
      tracks: [
        ...base.tracks,
        {id: 'implicit-bones', kind: 'bone', strips: [strip]},
      ],
    },
  }
}

/** Even a one-frame export may start after a completed stride. Include every
 * earlier root contributor and every layer that can mask it. */
export function exportStrips(
  state: AnimationTrackState,
  startMs: number,
  endMs: number,
) {
  if (state.kind !== 'tracks') return []
  const visible = stripsInRange(state.document, startMs, endMs)
  const prior = playableTracks(state.document).flatMap((track) =>
    track.kind === 'object'
      ? []
      : track.strips.filter(
          (s) =>
            s.influence !== 0 &&
            s.startMs < startMs &&
            stripEndMs(s) <= startMs,
        ),
  )
  const moving = [...prior, ...visible].filter(
    (s) => s.rootMotion?.mode === 'auto' || s.rootMotion?.mode === 'apply',
  )
  return [
    ...new Set([
      ...visible,
      ...prior.filter((s) =>
        moving.some(
          (m) => m.startMs < stripEndMs(s) && s.startMs < stripEndMs(m),
        ),
      ),
    ]),
  ]
}
