import {validTrackName} from './trackName'
import {isBoneMask, type BoneMask} from './boneMask'
import {
  isTransformKeys,
  transformChannel,
  type TransformCurve,
} from './transformKeys'
import {isPlaybackCurve, remapCycle, type PlaybackCurve} from './playbackCurve'
import {defaultRootMotion, isRootMotionSettings} from '../rootMotion/types'
import type {RootMotionSettings} from '../rootMotion/types'

export type AnimationTrackKind = 'bone' | 'object'
export type ObjectAnimationChannel = 'position' | 'quaternion' | 'scale'

export type AnimationTrackBlend = {
  influence?: number
  mute?: boolean
  solo?: boolean
  blend?: 'replace' | 'additive'
}

export type AnimationStripBlend = {
  mask?: BoneMask
  autoCrossfade?: boolean
  influence?: number
  blendInMs?: number
  blendOutMs?: number
}

export type AnimationStrip = AnimationStripBlend & {
  id: string
  assetId: string
  startMs: number
  sourceInMs: number
  sourceOutMs: number
  repeat?: number
  playbackCurve?: PlaybackCurve
  transformKeys?: TransformCurve[]
  /** Distance to a single key when its one-frame strip must start before it. */
  transformOffsetMs?: number
  objectChannels?: ObjectAnimationChannel[]
  sourceDurationMs?: number
  actionId?: string
  baked?: true
  /** Absent on saved strips predating root motion. Keep their original pose. */
  rootMotion?: RootMotionSettings
  /** Rigid correction in model space, applied after extracting travel. */
  rootAlignment?: {x: number; y: number; z: number; yaw: number}
}

export type AnimationTrack = AnimationTrackBlend & {
  id: string
  kind?: AnimationTrackKind
  name?: string
  strips: AnimationStrip[]
}

export function canRemoveEmptyBoneTrack(track: AnimationTrack) {
  return (
    track.kind !== 'object' &&
    track.strips.length === 0 &&
    !('locked' in track && track.locked)
  )
}

export type EditableAction = {
  id: string
  channels: readonly ActionEditorChannel[]
}
export type AnimationTracks = {
  version: 1 | 2
  tracks: AnimationTrack[]
  actions?: EditableAction[]
}

export type AnimationTrackState =
  | {kind: 'legacy'}
  | {kind: 'tracks'; document: AnimationTracks}
  | {kind: 'invalid'}

export type AnimationStripEdit = 'move' | 'start' | 'end'
export type AnimationStripTiming = AnimationStripBlend &
  Pick<
    AnimationStrip,
    'startMs' | 'sourceInMs' | 'sourceOutMs' | 'repeat' | 'playbackCurve'
  >

type AnimationContribution = {
  trackId: string
  stripId: string
  assetId: string
  sourceTimeMs: number
  weight: number
}

// 编辑器替换整个文档，按文档复用索引可让导出快照独立于后续编辑。
const trackIndexes = new WeakMap<
  AnimationTracks,
  {
    hasBake: boolean
    playable: AnimationTrack[]
    bone: AnimationTrack[]
    object: AnimationTrack[]
    ordered: Set<AnimationTrack>
    actions: Map<string, EditableAction>
  }
>()

const timeToleranceMs = 0.000001

function before(left: number, right: number): boolean {
  return left < right - timeToleranceMs
}

export function stripEndMs(strip: AnimationStrip): number {
  return (
    strip.startMs + (strip.sourceOutMs - strip.sourceInMs) * (strip.repeat ?? 1)
  )
}

export function sourceTimeAt(strip: AnimationStrip, sceneMs: number): number {
  if (before(sceneMs, strip.startMs)) return strip.sourceInMs
  if (!before(sceneMs, stripEndMs(strip))) return strip.sourceOutMs
  const cycleMs = strip.sourceOutMs - strip.sourceInMs
  const elapsed = Math.max(0, sceneMs - strip.startMs)
  const boundary = Math.round(elapsed / cycleMs) * cycleMs
  if (Math.abs(elapsed - boundary) <= timeToleranceMs) return strip.sourceInMs
  const offset = elapsed % cycleMs
  return (
    strip.sourceInMs +
    (strip.playbackCurve
      ? cycleMs * remapCycle(strip.playbackCurve, offset / cycleMs)
      : offset)
  )
}

export class AnimationStripOverlapError extends Error {}
export class AnimationStripRangeError extends Error {}
export const objectAnimationChannels = [
  'position',
  'quaternion',
  'scale',
] as const
export const inlineObjectActionId = 'local:object-transform'

export const bakedPosePrefix = 'local:baked-pose:'

export function bakedAt(state: AnimationTrackState, ms: number) {
  let pose = false
  let object = false
  if (
    state.kind === 'tracks' &&
    trackIndexes.get(state.document)?.hasBake !== false
  ) {
    forEachStripContribution(state.document, ms, (track, strip) => {
      if (!strip.baked) return
      if (track.kind === 'object') object = true
      else pose = true
    })
  }
  return {pose, object}
}

export function hasBakedPoseAt(raw: unknown, ...seconds: number[]) {
  if (typeof raw !== 'string' || !raw) return false
  const state = parseAnimationTracks(raw)
  return seconds.some((time) => bakedAt(state, time * 1000).pose)
}

export function hasSkeletalStripLayer(state: AnimationTrackState): boolean {
  if (state.kind !== 'tracks') return state.kind === 'invalid'
  const {document} = state
  // A muted stack still owns playback. Do not fall back to the legacy action.
  return document.tracks.some(
    (track) => track.kind !== 'object' && track.strips.length > 0,
  )
}

/**
 * 把拖动位置限制在素材和序列的可行范围内。端点拖出素材边界时不再
 * 静默失败，而是停在边界上，用户能明确看到"到头了"。
 */
export function clampStripEditPosition(
  strip: AnimationStrip,
  edit: AnimationStripEdit,
  positionMs: number,
  assetDurationMs: number,
  sequenceLengthMs: number,
): number {
  const minDurationMs = 1
  const repeat = strip.repeat ?? 1
  const durationMs = stripEndMs(strip) - strip.startMs
  switch (edit) {
    case 'move': {
      const maxStartMs = Math.max(0, sequenceLengthMs - durationMs)
      return Math.min(Math.max(0, positionMs), maxStartMs)
    }
    case 'start': {
      const minStartMs = Math.max(0, strip.startMs - strip.sourceInMs * repeat)
      const maxStartMs = Math.max(minStartMs, stripEndMs(strip) - minDurationMs)
      return Math.min(Math.max(minStartMs, positionMs), maxStartMs)
    }
    case 'end': {
      const minEndMs = strip.startMs + minDurationMs
      const maxEndMs = Math.max(
        minEndMs,
        Math.min(
          sequenceLengthMs,
          strip.startMs + (assetDurationMs - strip.sourceInMs) * repeat,
        ),
      )
      return Math.min(Math.max(minEndMs, positionMs), maxEndMs)
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object')
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function isTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function validInfluence(value: unknown) {
  return value === undefined || (isTime(value) && value <= 1)
}

function validStripBlend({
  mask,
  autoCrossfade,
  influence,
  blendInMs,
  blendOutMs,
}: Record<string, unknown>) {
  return (
    validInfluence(influence) &&
    (mask === undefined || isBoneMask(mask)) &&
    (autoCrossfade === undefined || typeof autoCrossfade === 'boolean') &&
    (blendInMs === undefined || isTime(blendInMs)) &&
    (blendOutMs === undefined || isTime(blendOutMs))
  )
}

function validTrackBlend({
  influence,
  mute,
  solo,
  blend,
}: Record<string, unknown>) {
  return (
    validInfluence(influence) &&
    (mute === undefined || typeof mute === 'boolean') &&
    (solo === undefined || typeof solo === 'boolean') &&
    (blend === undefined || blend === 'replace' || blend === 'additive')
  )
}

export function isAnimationTrackBlend(
  value: unknown,
): value is AnimationTrackBlend {
  return (
    isRecord(value) &&
    !Array.isArray(value) &&
    Object.keys(value).every((key) =>
      ['influence', 'mute', 'solo', 'blend'].includes(key),
    ) &&
    validTrackBlend(value)
  )
}

export function isAnimationStripBlend(
  value: unknown,
): value is AnimationStripBlend {
  return (
    isRecord(value) &&
    !Array.isArray(value) &&
    Object.keys(value).every((key) =>
      [
        'influence',
        'blendInMs',
        'blendOutMs',
        'mask',
        'autoCrossfade',
      ].includes(key),
    ) &&
    validStripBlend(value)
  )
}

function hasSkeletalSettings(strip: AnimationStrip) {
  return (
    strip.rootMotion !== undefined ||
    strip.rootAlignment !== undefined ||
    strip.mask !== undefined ||
    strip.autoCrossfade !== undefined ||
    strip.influence !== undefined ||
    strip.blendInMs !== undefined ||
    strip.blendOutMs !== undefined
  )
}

function isStrip(value: unknown): value is AnimationStrip {
  return (
    isRecord(value) &&
    isId(value.id) &&
    isId(value.assetId) &&
    (value.baked === undefined ||
      (value.baked === true && isId(value.actionId) && !value.transformKeys)) &&
    validStripBlend(value) &&
    isTime(value.startMs) &&
    isTime(value.sourceInMs) &&
    isTime(value.sourceOutMs) &&
    before(value.sourceInMs, value.sourceOutMs) &&
    (value.repeat === undefined ||
      (typeof value.repeat === 'number' &&
        Number.isSafeInteger(value.repeat) &&
        value.repeat >= 1)) &&
    (value.playbackCurve === undefined ||
      isPlaybackCurve(value.playbackCurve)) &&
    (value.transformOffsetMs === undefined ||
      (value.transformKeys !== undefined &&
        isTime(value.transformOffsetMs) &&
        isTime(value.sourceDurationMs) &&
        !before(value.sourceDurationMs, value.transformOffsetMs))) &&
    (value.transformKeys === undefined ||
      (isTransformKeys(value.transformKeys) &&
        !value.actionId &&
        isTime(value.sourceDurationMs) &&
        value.assetId === inlineObjectActionId &&
        Array.isArray(value.objectChannels) &&
        value.transformKeys.every((curve) =>
          (value.objectChannels as unknown[]).includes(
            transformChannel(curve.property),
          ),
        ))) &&
    (value.objectChannels === undefined ||
      (Array.isArray(value.objectChannels) &&
        value.objectChannels.length > 0 &&
        value.objectChannels.every((channel) =>
          objectAnimationChannels.includes(channel),
        ))) &&
    (value.sourceDurationMs === undefined ||
      (isTime(value.sourceDurationMs) &&
        !before(value.sourceDurationMs, value.sourceOutMs))) &&
    (value.rootAlignment === undefined ||
      (isRecord(value.rootAlignment) &&
        Number.isFinite(value.rootAlignment.x) &&
        Number.isFinite(value.rootAlignment.y) &&
        Number.isFinite(value.rootAlignment.z) &&
        Number.isFinite(value.rootAlignment.yaw))) &&
    (value.rootMotion === undefined ||
      isRootMotionSettings(value.rootMotion)) &&
    (value.actionId === undefined || isId(value.actionId)) &&
    Number.isFinite(stripEndMs(value as AnimationStrip))
  )
}

function isTrack(value: unknown): value is AnimationTrack {
  if (
    !isRecord(value) ||
    !isId(value.id) ||
    !Array.isArray(value.strips) ||
    !validTrackBlend(value) ||
    (value.name !== undefined && !validTrackName(value.name)) ||
    (value.kind === 'object' &&
      (value.influence !== undefined ||
        value.mute !== undefined ||
        value.solo !== undefined ||
        value.blend !== undefined)) ||
    (value.kind !== undefined &&
      value.kind !== 'bone' &&
      value.kind !== 'object')
  ) {
    return false
  }
  const strips: unknown[] = value.strips
  if (!strips.every(isStrip)) return false
  return (
    new Set(strips.map((strip) => strip.id)).size === strips.length &&
    strips.every((strip, index) => {
      if (
        strip.baked &&
        (value.kind === 'object'
          ? strip.assetId !== inlineObjectActionId
          : !strip.assetId.startsWith(bakedPosePrefix))
      )
        return false
      if (value.kind !== 'object' && strip.transformKeys) return false
      if (value.kind === 'object' && hasSkeletalSettings(strip)) return false
      const previous = strips[index - 1]
      return !previous || !before(strip.startMs, stripEndMs(previous))
    })
  )
}

export function findAnimationStrip(document: AnimationTracks, stripId: string) {
  for (const track of document.tracks) {
    const strip = track.strips.find((candidate) => candidate.id === stripId)
    if (strip) return {track, strip}
  }
}

export function editableActionFor(
  document: AnimationTracks,
  strip: AnimationStrip,
) {
  if (!strip.actionId) return
  const index = trackIndexes.get(document)
  if (index) return index.actions.get(strip.actionId)
  return document.actions?.find((action) => action.id === strip.actionId)
}

function isEditableAction(value: unknown): value is EditableAction {
  return (
    isRecord(value) && isId(value.id) && isActionEditorChannels(value.channels)
  )
}

function stripGroups(
  track: AnimationTrack,
  strip: AnimationStrip,
): readonly string[] {
  return track.kind === 'object'
    ? strip.objectChannels ?? objectAnimationChannels
    : ['bone']
}

export function objectChannelsFor(
  strip: AnimationStrip,
): readonly ObjectAnimationChannel[] {
  return strip.objectChannels ?? objectAnimationChannels
}

export function ownsTransformAxis(
  strip: AnimationStrip,
  {property, axis}: Pick<TransformCurve, 'property' | 'axis'>,
) {
  if (strip.transformKeys)
    return strip.transformKeys.some(
      (c) => c.property === property && c.axis === axis,
    )
  return objectChannelsFor(strip).includes(transformChannel(property))
}

export function availableTrack(
  tracks: readonly AnimationTrack[],
  kind: AnimationTrackKind,
  strip: AnimationStrip,
) {
  return tracks.find(
    (track) =>
      (track.kind ?? 'bone') === kind &&
      !track.strips.some(
        (other) =>
          before(other.startMs, stripEndMs(strip)) &&
          before(strip.startMs, stripEndMs(other)),
      ),
  )
}

function findConflict(
  version: AnimationTracks['version'],
  tracks: readonly AnimationTrack[],
  target: AnimationTrack,
  strip: AnimationStrip,
) {
  const groups = stripGroups(target, strip)
  for (const track of tracks) {
    // v1 documents had one exclusive bone channel. In v2 separate bone
    // tracks stack in document order, with one active strip per track.
    if (version === 2 && target.kind !== 'object' && track.id !== target.id)
      continue
    for (const other of track.strips) {
      if (other.id === strip.id) continue
      // Final object samples override authored curves only inside their strip.
      if (track.id !== target.id && !!strip.baked !== !!other.baked) continue
      const startMs = Math.max(other.startMs, strip.startMs)
      const endMs = Math.min(stripEndMs(other), stripEndMs(strip))
      // A packed curve holds its endpoints outside the strip. Only another
      // writer of the same axis conflicts, even when their time spans differ.
      if (
        target.kind === 'object' &&
        track.kind === 'object' &&
        (strip.transformKeys || other.transformKeys)
      ) {
        if (
          strip.transformKeys
            ? strip.transformKeys.some((c) => ownsTransformAxis(other, c))
            : other.transformKeys!.some((c) => ownsTransformAxis(strip, c))
        )
          return {group: 'transform', startMs, endMs}
        if (track.id !== target.id) continue
      }
      if (!before(startMs, endMs)) continue
      const group =
        track.id === target.id
          ? 'track'
          : stripGroups(track, other).find((channel) =>
              groups.includes(channel),
            )
      if (group) return {group, startMs, endMs}
    }
  }
}

export function parseAnimationTracks(raw: string): AnimationTrackState {
  if (raw === '') return {kind: 'legacy'}
  try {
    const value: unknown = JSON.parse(raw)
    if (
      !isRecord(value) ||
      (value.version !== 1 && value.version !== 2) ||
      !Array.isArray(value.tracks)
    ) {
      return {kind: 'invalid'}
    }
    const version = value.version
    const tracks: unknown[] = value.tracks
    if (!tracks.length) return {kind: 'legacy'}
    const actions = value.actions
    if (
      actions !== undefined &&
      (!Array.isArray(actions) ||
        !actions.every(isEditableAction) ||
        new Set(actions.map((action) => action.id)).size !== actions.length)
    ) {
      return {kind: 'invalid'}
    }
    if (tracks.every(isTrack)) {
      const strips = tracks.flatMap((track) => track.strips)
      if (
        new Set(tracks.map((track) => track.id)).size === tracks.length &&
        new Set(strips.map((strip) => strip.id)).size === strips.length &&
        !tracks.some((track) =>
          track.strips.some(
            (strip) =>
              (strip.actionId &&
                !actions?.some((action) => action.id === strip.actionId)) ||
              findConflict(version, tracks, track, strip),
          ),
        )
      ) {
        const document: AnimationTracks = {
          version: value.version,
          tracks,
          ...(actions ? {actions} : {}),
        }
        indexTracks(document)
        return {kind: 'tracks', document}
      }
    }
  } catch {
    return {kind: 'invalid'}
  }
  return {kind: 'invalid'}
}

// Solo applies only to skeletal tracks. Muting a soloed track releases its solo.
export function playableTracks(document: AnimationTracks): AnimationTrack[] {
  const cached = trackIndexes.get(document)
  if (cached) return cached.playable
  const solo = document.tracks.some(
    (track) => track.kind !== 'object' && track.solo && !track.mute,
  )
  return document.tracks.filter(
    (track) =>
      track.kind === 'object' ||
      (!track.mute && track.influence !== 0 && (!solo || track.solo)),
  )
}

type Fades = Pick<AnimationStrip, 'blendInMs' | 'blendOutMs'>
const fadeCache = new WeakMap<AnimationTracks, Map<AnimationStrip, Fades>>()

// Only the higher layer ramps. Replace already leaves (1 - weight) of the
// lower pose, so fading both strips would introduce the bind pose mid-blend.
export function stripFades(
  document: AnimationTracks,
  track: AnimationTrack,
  strip: AnimationStrip,
): Fades {
  if (!strip.autoCrossfade) return strip
  let cache = fadeCache.get(document)
  if (!cache) fadeCache.set(document, (cache = new Map()))
  const cached = cache.get(strip)
  if (cached) return cached
  let {blendInMs = 0, blendOutMs = 0} = strip
  const end = stripEndMs(strip)
  for (const lower of playableTracks(document)) {
    if (lower === track) break
    if (lower.kind === 'object') continue
    for (const other of lower.strips) {
      if (other.influence === 0) continue
      const otherEnd = stripEndMs(other)
      // Only staggered spans define a direction. Coincident or nested strips
      // remain ordinary overlays with their authored fade lengths.
      if (before(other.startMs, strip.startMs) && before(otherEnd, end))
        blendInMs = Math.max(blendInMs, otherEnd - strip.startMs)
      if (before(strip.startMs, other.startMs) && before(end, otherEnd))
        blendOutMs = Math.max(blendOutMs, end - other.startMs)
    }
  }
  const fades = {blendInMs, blendOutMs}
  cache.set(strip, fades)
  return fades
}

// Fades span the whole repeated strip in scene time, without restarting at
// loop boundaries. If ramps overlap the smaller envelope wins.
export function stripWeight(
  track: AnimationTrack,
  strip: AnimationStrip,
  timeMs: number,
  {blendInMs, blendOutMs}: Fades = strip,
) {
  const fadeIn = blendInMs ? Math.max(0, timeMs - strip.startMs) / blendInMs : 1
  const fadeOut = blendOutMs
    ? Math.max(0, stripEndMs(strip) - timeMs) / blendOutMs
    : 1
  return (
    (track.influence ?? 1) *
    (strip.influence ?? 1) *
    Math.min(1, fadeIn, fadeOut)
  )
}

function indexTracks(document: AnimationTracks): void {
  const bone: AnimationTrack[] = []
  const object: AnimationTrack[] = []
  const ordered = new Set<AnimationTrack>()
  const actions = new Map<string, EditableAction>()
  const playable = playableTracks(document)
  for (const track of playable) {
    if (!track.strips.length) continue
    const tracks = track.kind === 'object' ? object : bone
    tracks.push(track)
    if (
      track.strips.every((strip, index, strips) => {
        const previous = strips[index - 1]
        return (
          !previous ||
          (previous.startMs <= strip.startMs &&
            stripEndMs(previous) <= stripEndMs(strip))
        )
      })
    ) {
      ordered.add(track)
    }
  }
  for (const action of document.actions ?? []) actions.set(action.id, action)
  const hasBake = playable.some((track) =>
    track.strips.some((strip) => strip.baked),
  )
  trackIndexes.set(document, {
    playable,
    bone,
    object,
    ordered,
    actions,
    hasBake,
  })
}

function byStart(left: AnimationStrip, right: AnimationStrip): number {
  return left.startMs - right.startMs
}

function validateStrip(
  strip: AnimationStrip,
  track: AnimationTrack,
  tracks: AnimationTrack[],
  version: AnimationTracks['version'],
  assetDurationMs: number,
  sequenceLengthMs: number,
): void {
  if (
    !isStrip(strip) ||
    (track.kind !== 'object' && strip.transformKeys !== undefined) ||
    (track.kind === 'object' && hasSkeletalSettings(strip)) ||
    !isTime(assetDurationMs) ||
    !isTime(sequenceLengthMs) ||
    before(assetDurationMs, strip.sourceOutMs) ||
    before(sequenceLengthMs, stripEndMs(strip))
  ) {
    throw new AnimationStripRangeError('Invalid animation strip range')
  }
  const conflict = findConflict(version, tracks, track, strip)
  if (conflict) {
    throw new AnimationStripOverlapError(
      `Animation strips overlap on ${conflict.group} (${(
        conflict.startMs / 1000
      ).toFixed(2)}–${(conflict.endMs / 1000).toFixed(2)} s)`,
    )
  }
}

export function addStrip(
  state: AnimationTrackState,
  input: AnimationStrip,
  trackId: string,
  assetDurationMs: number,
  sequenceLengthMs: number,
): AnimationTracks {
  if (state.kind === 'invalid') throw new Error('Unreadable animation tracks')
  const tracks =
    state.kind === 'tracks'
      ? state.document.tracks
      : [{id: trackId, strips: []}]
  const track = tracks.find((candidate) => candidate.id === trackId)
  if (!track) throw new Error('Animation track is unavailable')
  const strip =
    track.kind !== 'object' && input.rootMotion === undefined
      ? {...input, rootMotion: {...defaultRootMotion}}
      : input
  if (
    tracks.some((entry) => entry.strips.some((other) => other.id === strip.id))
  ) {
    throw new Error('Animation strip already exists')
  }
  validateStrip(strip, track, tracks, 2, assetDurationMs, sequenceLengthMs)
  return {
    ...(state.kind === 'tracks' ? state.document : undefined),
    version: 2,
    tracks: tracks.map((entry) =>
      entry === track
        ? {...track, strips: [...track.strips, strip].sort(byStart)}
        : entry,
    ),
  }
}

export function editStrip(
  document: AnimationTracks,
  original: AnimationStrip,
  edit: AnimationStripEdit,
  positionMs: number,
  assetDurationMs: number,
  sequenceLengthMs: number,
): AnimationStrip {
  const next = {...original}
  const repeat = original.repeat ?? 1
  switch (edit) {
    case 'move':
      next.startMs = positionMs
      break
    case 'start':
      next.startMs = positionMs
      next.sourceInMs =
        original.sourceInMs + (positionMs - original.startMs) / repeat
      break
    case 'end':
      next.sourceOutMs =
        original.sourceInMs + (positionMs - original.startMs) / repeat
      break
  }
  return updateStripTiming(
    document,
    original,
    next,
    assetDurationMs,
    sequenceLengthMs,
  )
}

export function updateStripTiming(
  document: AnimationTracks,
  original: AnimationStrip,
  timing: AnimationStripTiming,
  assetDurationMs: number,
  sequenceLengthMs: number,
): AnimationStrip {
  const next = {...original, ...timing}
  if (Math.abs(next.sourceInMs) <= timeToleranceMs) next.sourceInMs = 0
  if (Math.abs(next.sourceOutMs - assetDurationMs) <= timeToleranceMs) {
    next.sourceOutMs = assetDurationMs
  }
  return validateAnimationStripUpdate(
    document,
    next,
    assetDurationMs,
    sequenceLengthMs,
  )
}

export function validateAnimationStripUpdate(
  document: AnimationTracks,
  next: AnimationStrip,
  assetDurationMs: number,
  sequenceLengthMs: number,
  targetTrackId?: string,
): AnimationStrip {
  const track =
    targetTrackId === undefined
      ? findAnimationStrip(document, next.id)?.track
      : document.tracks.find((entry) => entry.id === targetTrackId)
  if (!track) throw new Error('Animation track is unavailable')
  validateStrip(
    next,
    track,
    document.tracks,
    document.version,
    assetDurationMs,
    sequenceLengthMs,
  )
  return next
}

export function evaluateStrips(
  document: AnimationTracks,
  timeMs: number,
): AnimationContribution[] {
  const contributions: AnimationContribution[] = []
  forEachStripContribution(
    document,
    timeMs,
    (track, strip, sourceTimeMs, weight) => {
      contributions.push({
        trackId: track.id,
        stripId: strip.id,
        assetId: strip.assetId,
        sourceTimeMs,
        weight,
      })
    },
  )
  return contributions
}

export function forEachStripContribution(
  document: AnimationTracks,
  timeMs: number,
  visit: (
    track: AnimationTrack,
    strip: AnimationStrip,
    sourceTimeMs: number,
    weight: number,
  ) => void,
  kind?: AnimationTrackKind,
): void {
  const index = trackIndexes.get(document)
  const indexedTracks = kind && index?.[kind]
  for (const track of indexedTracks ?? playableTracks(document)) {
    if (!indexedTracks && kind && (track.kind ?? 'bone') !== kind) continue
    const strip =
      (index?.ordered.has(track)
        ? findOrderedStrip(track.strips, timeMs)
        : findActiveStrip(track.strips, timeMs)) ??
      finalBakeSample(track, timeMs)
    if (!strip) continue
    const weight = stripWeight(
      track,
      strip,
      timeMs,
      stripFades(document, track, strip),
    )
    if (weight > 0) visit(track, strip, sourceTimeAt(strip, timeMs), weight)
  }
}

// A bake records an explicit key at the sequence end. Prefer the ordinary
// half-open lookup at joins, but keep that last key for seeks and stills.
function finalBakeSample(track: AnimationTrack, timeMs: number) {
  const last = track.strips[track.strips.length - 1]
  if (last?.baked && Math.abs(timeMs - stripEndMs(last)) <= timeToleranceMs)
    return last
}

function findActiveStrip(
  strips: readonly AnimationStrip[],
  timeMs: number,
): AnimationStrip | undefined {
  for (const strip of strips) {
    if (!before(timeMs, strip.startMs) && before(timeMs, stripEndMs(strip))) {
      return strip
    }
  }
}

function findOrderedStrip(
  strips: readonly AnimationStrip[],
  timeMs: number,
): AnimationStrip | undefined {
  let low = 0
  let high = strips.length
  // 容差范围内两个片段可能同时生效，按结束时间查找可保留首个命中。
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (before(timeMs, stripEndMs(strips[mid]!))) high = mid
    else low = mid + 1
  }
  const strip = strips[low]
  if (strip && !before(timeMs, strip.startMs)) return strip
}

export function stripsInRange(
  document: AnimationTracks,
  startMs: number,
  endMs: number,
): AnimationStrip[] {
  return playableTracks(document).flatMap((track) =>
    track.strips.filter(
      (strip) =>
        strip.influence !== 0 &&
        !before(endMs, strip.startMs) &&
        (before(startMs, stripEndMs(strip)) ||
          strip === finalBakeSample(track, startMs)),
    ),
  )
}
import {isActionEditorChannels} from '../actionEditor/keys'
import type {ActionEditorChannel} from '../actionEditor/keys'
