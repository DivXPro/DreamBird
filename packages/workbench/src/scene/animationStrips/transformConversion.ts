import {
  __private,
  encodePathToProp,
  privateAPI,
  val,
  type HistoricPositionalSequence,
  type ISheetObject,
} from '@dreamerbird/core'
import {Euler, Quaternion} from 'three'
import {getProjectUserEditing, getWorkbench} from '../../runtime'
import {sampleActionEditorChannels} from '../actionEditor/keys'
import {
  addStrip,
  availableTrack,
  editableActionFor,
  findAnimationStrip,
  inlineObjectActionId,
  ownsTransformAxis,
  parseAnimationTracks,
  sourceTimeAt,
  stripEndMs,
  type AnimationStrip,
  type AnimationTracks,
} from './model'
import {
  axes,
  properties,
  originOf,
  isTransformKeys,
  sampleNumericKeys,
  transformChannel,
  type TransformCurve,
  type TransformProperty,
} from './transformKeys'
import {createId, type AnimationTracksObject} from './storage'

function readCurves(
  object: ISheetObject<any>,
  path: readonly (string | number)[] = [],
) {
  const curves: TransformCurve[] = []
  if (path.length > 2) return curves
  for (const property of properties) {
    if (path.length && path[0] !== property) continue
    for (const axis of axes) {
      if (path.length > 1 && path[1] !== axis) continue
      const keys = object.sheet.sequence.getKeyframes(
        object.props[property][axis],
      )
      if (keys.length) curves.push({property, axis, keys})
    }
  }
  return curves
}

export function canPackTransform(
  object: AnimationTracksObject,
  path?: readonly (string | number)[],
) {
  const curves = readCurves(object, path)
  if (!isTransformKeys(curves)) return false
  const length = val(object.sheet.sequence.pointer.length)
  if (
    !(length > 0) ||
    curves.some((c) => c.keys[c.keys.length - 1]!.position > length)
  )
    return false
  const state = parseAnimationTracks(val(object.props.animationTracks))
  if (state.kind === 'invalid') return false
  return (
    state.kind === 'legacy' ||
    !state.document.tracks.some(
      (track) =>
        track.kind === 'object' &&
        track.strips.some((strip) =>
          curves.some((c) => ownsTransformAxis(strip, c)),
        ),
    )
  )
}

export function packTransform(
  object: AnimationTracksObject,
  path?: readonly (string | number)[],
) {
  if (
    getProjectUserEditing(object.address.projectId).readOnly ||
    !canPackTransform(object, path)
  )
    return
  const curves = readCurves(object, path)
  const sequence = object.sheet.sequence
  const startMs = originOf(curves) * 1000
  const end =
    Math.max(...curves.map((c) => c.keys[c.keys.length - 1]!.position)) * 1000
  const length = val(sequence.pointer.length) * 1000
  const duration =
    end > startMs
      ? end - startMs
      : Math.min(length, 1000 / privateAPI(sequence).subUnitsPerUnit)
  const start = Math.min(startMs, length - duration)
  const strip: AnimationStrip = {
    id: createId(),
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
  const state = parseAnimationTracks(val(object.props.animationTracks))
  let document: AnimationTracks =
    state.kind === 'tracks' ? state.document : {version: 2, tracks: []}
  const existing = availableTrack(document.tracks, 'object', strip)
  const trackId = existing?.id ?? createId()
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
  const studio = getWorkbench()
  if (!studio) return
  studio.transaction(({set, stateEditors}) => {
    for (const {property, axis, keys} of curves) {
      stateEditors.coreByProject.historic.sheetsById.sequence.setPrimitivePropAsStatic(
        {
          ...object.address,
          pathToProp: [property, axis],
          value: Number(keys[0]!.value),
        },
      )
    }
    set(object.props.animationTracks, JSON.stringify(next))
  })
  return strip.id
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
function restoreCurves(
  document: AnimationTracks,
  strip: AnimationStrip,
  fps: number,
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
    (((end - strip.startMs) * fps) / 1000) * curves.length > 500000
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
        id: __private.ids.asKeyframeId(createId()),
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

export function unpackTransform(
  object: AnimationTracksObject,
  original: AnimationStrip,
) {
  if (getProjectUserEditing(object.address.projectId).readOnly) return false
  const state = parseAnimationTracks(val(object.props.animationTracks))
  if (state.kind !== 'tracks') return false
  const {document} = state
  const found = findAnimationStrip(document, original.id)
  if (
    !found ||
    found.track.kind !== 'object' ||
    JSON.stringify(found.strip) !== JSON.stringify(original)
  )
    return false
  const {strip, track} = found
  const existing = readCurves(object)
  const competing = document.tracks
    .filter((t) => t.kind === 'object')
    .flatMap((t) => t.strips)
    .filter((s) => s.id !== strip.id)
  const curves = restoreCurves(
    document,
    strip,
    privateAPI(object.sheet.sequence).subUnitsPerUnit,
  )
  if (
    !isTransformKeys(curves) ||
    curves.some(
      ({property, axis}) =>
        existing.some((c) => c.property === property && c.axis === axis) ||
        competing.some((s) => ownsTransformAxis(s, {property, axis})),
    )
  )
    return false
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
  const studio = getWorkbench()
  if (!studio) return false
  studio.transaction(({stateEditors, set}) => {
    const editor = stateEditors.coreByProject.historic.sheetsById.sequence
    const draft = editor._ensure(
      object.address,
    ) as unknown as HistoricPositionalSequence
    for (const {property, axis, keys} of curves) {
      const pathToProp = [property, axis]
      editor.setPrimitivePropAsSequenced({...object.address, pathToProp})
      const data = draft.tracksByObject[object.address.objectKey]!
      const id = data.trackIdByPropPath[encodePathToProp(pathToProp)]!
      data.trackData[id]!.keyframes = __private.keyframeUtils.fromArray(keys)
    }
    set(
      object.props.animationTracks,
      tracks.length ? JSON.stringify({...document, tracks, actions}) : '',
    )
  })
  return true
}
