import {getWorkbenchSync, types as t, val} from '@dreamerbird/core'
import type {IScrub, ISheetObject} from '@dreamerbird/core'
import {isRootMotionSettings} from '../rootMotion/types'
import type {RootMotionSettings} from '../rootMotion/types'
import {isActionEditorChannels} from '../actionEditor/keys'
import type {ActionEditorCommit} from '../actionEditor/session'
import {
  addStrip,
  availableTrack,
  editStrip,
  editableActionFor,
  findAnimationStrip,
  inlineObjectActionId,
  isAnimationStripBlend,
  isAnimationTrackBlend,
  objectChannelsFor,
  parseAnimationTracks,
  updateStripTiming,
  validateAnimationStripUpdate,
} from './model'
import type {
  AnimationStrip,
  AnimationStripBlend,
  AnimationTrack,
  AnimationTrackBlend,
  AnimationStripEdit,
  AnimationStripTiming,
  AnimationTrackKind,
  AnimationTracks,
  ObjectAnimationChannel,
} from './model'

export const animationTracksProp = t.string('', {hidden: true})
export type AnimationTracksObject = ISheetObject<{animationTracks: string}>

let nextId = 0
export function createId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${++nextId}`
}

function save(
  object: AnimationTracksObject,
  document: AnimationTracks | null,
  preview?: IScrub,
) {
  const value = document ? JSON.stringify({...document, version: 2}) : ''
  const pointer = object.props.animationTracks
  if (preview) return preview.capture(({set}) => set(pointer, value))
  const studio = getWorkbenchSync()
  if (!studio) throw new Error('Workbench is unavailable')
  studio.transaction(({set}) => set(pointer, value))
}

function readDocument(object: AnimationTracksObject): AnimationTracks {
  const state = parseAnimationTracks(val(object.props.animationTracks))
  if (state.kind !== 'tracks') throw new Error('Animation track is unavailable')
  return state.document
}

export function appendAnimationStrip(
  object: AnimationTracksObject,
  assetId: string,
  durationMs: number,
  startMs: number,
): string {
  return insertAnimationStrip(object, undefined, assetId, durationMs, {
    startMs,
    sourceInMs: 0,
    sourceOutMs: durationMs,
  })
}

function withTrack(
  document: AnimationTracks,
  id: string,
  kind: AnimationTrackKind,
  trackBlend?: AnimationTrackBlend,
): AnimationTracks {
  return {
    ...document,
    version: 2,
    tracks: [...document.tracks, {id, kind, strips: [], ...trackBlend}],
  }
}

export function addAnimationTrack(
  object: AnimationTracksObject,
  kind?: AnimationTrackKind,
): string | undefined {
  const state = parseAnimationTracks(val(object.props.animationTracks))
  if (state.kind === 'invalid') throw new Error('Unreadable animation tracks')
  if (state.kind === 'tracks' && kind === undefined) return
  const id = createId()
  save(
    object,
    withTrack(
      state.kind === 'tracks' ? state.document : {version: 2, tracks: []},
      id,
      kind ?? 'bone',
    ),
  )
  return id
}

export function insertAnimationStrip(
  object: AnimationTracksObject,
  trackId: string | undefined,
  assetId: string,
  durationMs: number,
  timing: AnimationStripTiming,
  rootMotion?: RootMotionSettings,
  trackBlend?: AnimationTrackBlend,
): string {
  if (
    trackBlend !== undefined &&
    (trackId !== undefined || !isAnimationTrackBlend(trackBlend))
  )
    throw new Error('Invalid new animation layer settings')
  return saveStrip(
    object,
    trackId,
    assetId,
    durationMs,
    timing,
    {rootMotion},
    trackBlend,
  )
}

export function insertObjectAnimationStrip(
  object: AnimationTracksObject,
  trackId: string | undefined,
  timing: AnimationStripTiming,
  objectChannels: ObjectAnimationChannel[],
): string {
  const durationMs = timing.sourceOutMs
  return saveStrip(object, trackId, inlineObjectActionId, durationMs, timing, {
    objectChannels,
    sourceDurationMs: durationMs,
  })
}

function saveStrip(
  object: AnimationTracksObject,
  trackId: string | undefined,
  assetId: string,
  durationMs: number,
  timing: AnimationStripTiming,
  extra?: Pick<
    AnimationStrip,
    'objectChannels' | 'sourceDurationMs' | 'rootMotion'
  >,
  trackBlend?: AnimationTrackBlend,
): string {
  const strip = {
    id: createId(),
    assetId,
    ...timing,
    ...extra,
  }
  const state = parseAnimationTracks(val(object.props.animationTracks))
  if (state.kind === 'invalid') throw new Error('Unreadable animation tracks')
  let document: AnimationTracks =
    state.kind === 'tracks' ? state.document : {version: 2, tracks: []}
  const kind = extra?.objectChannels ? 'object' : 'bone'
  const target = trackBlend
    ? undefined
    : trackId === undefined
      ? availableTrack(document.tracks, kind, strip)
      : document.tracks.find(
          (track) => track.id === trackId && (track.kind ?? 'bone') === kind,
        )
  if (!target && trackId !== undefined)
    throw new Error('Animation track is unavailable')
  const id = target?.id ?? createId()
  if (!target) document = withTrack(document, id, kind, trackBlend)
  save(
    object,
    addStrip(
      {kind: 'tracks', document},
      strip,
      id,
      durationMs,
      val(object.sheet.sequence.pointer.length) * 1000,
    ),
  )
  return strip.id
}

export function previewAnimationStripEdit(
  object: AnimationTracksObject,
  original: AnimationStrip,
  edit: AnimationStripEdit,
  positionMs: number,
  durationMs: number,
): AnimationStrip {
  const document = readDocument(object)
  return editStrip(
    document,
    original,
    edit,
    positionMs,
    durationMs,
    val(object.sheet.sequence.pointer.length) * 1000,
  )
}

export function commitAnimationStripEdit(
  object: AnimationTracksObject,
  original: AnimationStrip,
  edit: AnimationStripEdit,
  positionMs: number,
  durationMs: number,
): void {
  commitStripUpdate(object, original, (document, current, sequenceLengthMs) =>
    editStrip(
      document,
      current,
      edit,
      positionMs,
      durationMs,
      sequenceLengthMs,
    ),
  )
}

export function commitAnimationStripTiming(
  object: AnimationTracksObject,
  original: AnimationStrip,
  timing: AnimationStripTiming,
  durationMs: number,
  preview?: IScrub,
): void {
  commitStripUpdate(
    object,
    original,
    (document, current, sequenceLengthMs) =>
      updateStripTiming(
        document,
        current,
        timing,
        durationMs,
        sequenceLengthMs,
      ),
    preview,
  )
}

export function commitAnimationTrackBlend(
  object: AnimationTracksObject,
  trackId: string,
  patch: AnimationTrackBlend,
  preview?: IScrub,
): void {
  const document = readDocument(object)
  const track = document.tracks.find((entry) => entry.id === trackId)
  if (!track || track.kind === 'object' || !isAnimationTrackBlend(patch))
    throw new Error('Invalid skeletal track blend settings')
  const updated = {...track, ...patch}
  if (JSON.stringify(updated) === JSON.stringify(track)) return
  save(
    object,
    {
      ...document,
      tracks: document.tracks.map((entry) =>
        entry === track ? updated : entry,
      ),
    },
    preview,
  )
}

export function commitAnimationStripBlend(
  object: AnimationTracksObject,
  original: AnimationStrip,
  patch: AnimationStripBlend,
  preview?: IScrub,
): void {
  commitStripUpdate(
    object,
    original,
    (document, current) => {
      if (
        findAnimationStrip(document, current.id)?.track.kind === 'object' ||
        !isAnimationStripBlend(patch)
      )
        throw new Error('Invalid skeletal strip blend settings')
      return {...current, ...patch}
    },
    preview,
  )
}

export function commitAnimationStripRootMotion(
  object: AnimationTracksObject,
  original: AnimationStrip,
  rootMotion: RootMotionSettings,
  preview?: IScrub,
): void {
  commitStripUpdate(
    object,
    original,
    (document, current) => {
      if (
        findAnimationStrip(document, current.id)?.track.kind === 'object' ||
        !isRootMotionSettings(rootMotion)
      ) {
        throw new Error('Invalid skeletal root motion settings')
      }
      return {...current, rootMotion}
    },
    preview,
  )
}

function commitStripUpdate(
  object: AnimationTracksObject,
  original: AnimationStrip,
  update: (
    document: AnimationTracks,
    current: AnimationStrip,
    sequenceLengthMs: number,
  ) => AnimationStrip,
  preview?: IScrub,
): void {
  const document = readDocument(object)
  const found = findAnimationStrip(document, original.id)
  if (!found || JSON.stringify(found.strip) !== JSON.stringify(original)) {
    throw new Error('Animation strip changed during the edit')
  }
  const {track, strip: current} = found
  const updated = update(
    document,
    current,
    val(object.sheet.sequence.pointer.length) * 1000,
  )
  if (JSON.stringify(updated) === JSON.stringify(current)) return
  const strips = track.strips
    .map((strip) => (strip.id === current.id ? updated : strip))
    .sort((left, right) => left.startMs - right.startMs)
  save(
    object,
    {
      ...document,
      tracks: document.tracks.map((entry) =>
        entry === track ? {...track, strips} : entry,
      ),
    },
    preview,
  )
}

export function moveAnimationStripToTrack(
  object: AnimationTracksObject,
  original: AnimationStrip,
  trackId: string,
  durationMs: number,
  startMs = original.startMs,
): void {
  const document = readDocument(object)
  const found = findAnimationStrip(document, original.id)
  const target = document.tracks.find((track) => track.id === trackId)
  if (!found || JSON.stringify(found.strip) !== JSON.stringify(original)) {
    throw new Error('Animation strip changed during the edit')
  }
  if (!target || (target.kind ?? 'bone') !== (found.track.kind ?? 'bone')) {
    throw new Error('Animation track is unavailable')
  }
  if (target === found.track && startMs === original.startMs) return
  const moved = validateAnimationStripUpdate(
    document,
    {...found.strip, startMs},
    durationMs,
    val(object.sheet.sequence.pointer.length) * 1000,
    trackId,
  )
  save(object, {
    ...document,
    tracks: document.tracks.map((track) => {
      if (track !== found.track && track !== target) return track
      const strips = track.strips.filter((strip) => strip.id !== original.id)
      if (track === target) {
        strips.push(moved)
        strips.sort((left, right) => left.startMs - right.startMs)
      }
      return {...track, strips}
    }),
  })
}

export function commitAnimationAction(
  object: AnimationTracksObject,
  original: AnimationStrip,
  commit: ActionEditorCommit,
  durationMs: number,
): void {
  const document = readDocument(object)
  const found = findAnimationStrip(document, commit.stripId)
  if (!found || JSON.stringify(found.strip) !== JSON.stringify(original)) {
    throw new Error('Animation strip changed during the edit')
  }
  if (
    !isActionEditorChannels(commit.channels, durationMs) ||
    commit.channels.some((channel) =>
      found.track.kind === 'object'
        ? channel.kind === 'bone' ||
          !objectChannelsFor(found.strip).includes(channel.kind)
        : channel.kind !== 'bone',
    )
  )
    throw new Error('Invalid action channels')
  const currentAction = editableActionFor(document, found.strip)
  const references = document.tracks.reduce(
    (count, track) =>
      count +
      track.strips.filter(
        (strip) => currentAction && strip.actionId === currentAction.id,
      ).length,
    0,
  )
  if (currentAction && (commit.scope === 'all' || references <= 1)) {
    save(object, {
      ...document,
      actions: document.actions?.map((action) =>
        action === currentAction
          ? {...action, channels: commit.channels}
          : action,
      ),
    })
    return
  }
  const actionId = createId()
  save(object, {
    ...document,
    actions: [
      ...(document.actions ?? []),
      {id: actionId, channels: commit.channels},
    ],
    tracks: document.tracks.map((track) =>
      track === found.track
        ? {
            ...track,
            strips: track.strips.map((strip) =>
              strip === found.strip ? {...strip, actionId} : strip,
            ),
          }
        : track,
    ),
  })
}

// Dense bake keys can be large. Drop only the removed strips' own actions,
// retaining shared actions and all unrelated source material.
function saveRemoval(
  object: AnimationTracksObject,
  document: AnimationTracks,
  tracks: AnimationTrack[],
  removed: AnimationStrip[],
) {
  const ids = new Set(
    removed.filter((strip) => strip.baked).map((strip) => strip.actionId),
  )
  for (const track of tracks)
    for (const strip of track.strips) ids.delete(strip.actionId)
  const actions = document.actions?.filter((action) => !ids.has(action.id))
  save(object, tracks.length ? {...document, tracks, actions} : null)
}

export function removeAnimationStrip(
  object: AnimationTracksObject,
  stripId: string,
): void {
  const document = readDocument(object)
  const found = findAnimationStrip(document, stripId)
  if (!found) return
  if (
    (found.strip.transformKeys || found.strip.baked) &&
    found.track.strips.length === 1
  )
    return removeAnimationTrack(object, found.track.id)
  const tracks = document.tracks.map((track) =>
    track === found.track
      ? {...track, strips: track.strips.filter((strip) => strip.id !== stripId)}
      : track,
  )
  saveRemoval(object, document, tracks, [found.strip])
}

export function removeAnimationTrack(
  object: AnimationTracksObject,
  trackId: string,
): void {
  const document = readDocument(object)
  const tracks = document.tracks.filter((track) => track.id !== trackId)
  const removed = document.tracks.find((track) => track.id === trackId)
  if (removed) saveRemoval(object, document, tracks, removed.strips)
}
