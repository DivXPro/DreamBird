import type {BasicKeyframe} from '@dreamerbird/core'
import {Euler, Quaternion} from 'three'
import {sampleActionEditorChannels} from '../actionEditor/keys'
import {
  addStrip,
  availableTrack,
  editableActionFor,
  inlineObjectActionId,
  sourceTimeAt,
  stripEndMs,
  type AnimationStrip,
  type AnimationTracks,
} from './model'
import {
  axes,
  originOf,
  sampleNumericKeys,
  transformChannel,
  type TransformCurve,
  type TransformProperty,
} from './transformKeys'

export function packedTransform(
  curves: TransformCurve[],
  document: AnimationTracks,
  length: number,
  fps: number,
  id: string,
  newTrackId: () => string,
) {
  const startMs = originOf(curves) * 1000
  const end =
    Math.max(...curves.map((c) => c.keys[c.keys.length - 1]!.position)) * 1000
  const duration = end > startMs ? end - startMs : Math.min(length, 1000 / fps)
  const start = Math.min(startMs, length - duration)
  const strip: AnimationStrip = {
    id,
    assetId: inlineObjectActionId,
    startMs: start,
    ...(startMs > start ? {transformOffsetMs: startMs - start} : {}),
    sourceInMs: 0,
    sourceOutMs: duration,
    sourceDurationMs: duration,
    objectChannels: Array.from(
      new Set(curves.map((c) => transformChannel(c.property))),
    ),
    transformKeys: curves,
  }
  const existing = availableTrack(document.tracks, 'object', strip)
  const trackId = existing?.id ?? newTrackId()
  if (!existing)
    document = {
      ...document,
      tracks: [...document.tracks, {kind: 'object', id: trackId, strips: []}],
    }
  const next = addStrip(
    {kind: 'tracks', document},
    strip,
    trackId,
    duration,
    length,
  )
  return {next, trackId, createdTrack: !existing}
}

export function needsBake(strip: AnimationStrip) {
  return (
    !strip.transformKeys ||
    (strip.repeat ?? 1) !== 1 ||
    !!strip.playbackCurve ||
    strip.sourceInMs !== 0 ||
    strip.sourceOutMs !== strip.sourceDurationMs
  )
}

// Only retimed or legacy action data needs baking. Always include off-grid ends.
export function restoreCurves(
  document: AnimationTracks,
  strip: AnimationStrip,
  fps: number,
  makeId: () => string,
  budget = 500000,
) {
  const native = strip.transformKeys
  const origin = native ? originOf(native) : 0
  if (native && !needsBake(strip)) {
    const delta =
      (strip.startMs + (strip.transformOffsetMs ?? 0) - origin * 1000) / 1000
    return native.map((c) => ({
      ...c,
      keys: c.keys.map((key) => ({...key, position: key.position + delta})),
    }))
  }
  const end = stripEndMs(strip)
  const action = editableActionFor(document, strip)
  const curves: TransformCurve[] =
    native?.map(({property, axis}) => ({property, axis, keys: []})) ??
    (action?.channels ?? []).flatMap(({kind}) => {
      if (kind === 'bone') return []
      const property: TransformProperty =
        kind === 'quaternion' ? 'rotation' : kind
      return axes.map((axis) => ({property, axis, keys: []}))
    })
  if (
    !curves.length ||
    !Number.isFinite(fps) ||
    fps <= 0 ||
    !Number.isSafeInteger(Math.ceil((end * fps) / 1000)) ||
    (((end - strip.startMs) * fps) / 1000) * curves.length > budget
  )
    return []
  const times = [strip.startMs]
  for (
    let frame = Math.floor((strip.startMs * fps) / 1000) + 1;
    (frame * 1000) / fps < end - 1e-6;
    frame++
  ) {
    const ms = (frame * 1000) / fps
    if (ms > strip.startMs + 1e-6) times.push(ms)
  }
  times.push(end)
  for (const ms of times) {
    const source = sourceTimeAt(strip, ms)
    const pose =
      action && sampleActionEditorChannels(action.channels, source).object
    const rotation =
      pose?.quaternion &&
      new Euler().setFromQuaternion(new Quaternion().copy(pose.quaternion))
    for (const [index, curve] of curves.entries()) {
      const {property, axis, keys} = curve
      let value = native
        ? sampleNumericKeys(native[index]!.keys, origin + source / 1000)
        : (property === 'rotation' ? rotation : pose?.[property])![axis]
      if (!native && property === 'rotation' && keys.length) {
        const tau = 2 * Math.PI
        value +=
          Math.round((Number(keys[keys.length - 1]!.value) - value) / tau) * tau
      }
      keys.push({
        id: makeId() as BasicKeyframe['id'],
        position: ms / 1000,
        value,
        connectedRight: true,
        handles: [0.75, 0.75, 0.25, 0.25],
        type: 'bezier',
      })
    }
  }
  return curves
}

export function withoutTransform(
  document: AnimationTracks,
  strip: AnimationStrip,
  track: AnimationTracks['tracks'][number],
) {
  const tracks = document.tracks
    .map((t) =>
      t === track ? {...t, strips: t.strips.filter((s) => s !== strip)} : t,
    )
    .filter((t) => t.id !== track.id || t.strips.length > 0)
  const actions = document.actions?.filter(
    (action) =>
      action.id !== strip.actionId ||
      tracks.some((t) => t.strips.some((s) => s.actionId === action.id)),
  )
  return tracks.length ? JSON.stringify({...document, tracks, actions}) : ''
}
