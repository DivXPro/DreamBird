import {
  __private,
  encodePathToProp,
  privateAPI,
  val,
  type HistoricPositionalSequence,
  type ISheetObject,
} from '@dreamerbird/core'
import {getProjectUserEditing, getWorkbench} from '../../runtime'
import type {SharedUiEditing} from '../collaboration/sharedUiEditing'
import {
  needsBake,
  packedTransform,
  restoreCurves,
  withoutTransform,
} from './transformStructure'
export {needsBake} from './transformStructure'
import {
  findAnimationStrip,
  ownsTransformAxis,
  parseAnimationTracks,
  type AnimationStrip,
} from './model'
import {
  axes,
  properties,
  isTransformKeys,
  type TransformCurve,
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
  const state = parseAnimationTracks(val(object.props.animationTracks))
  const id = createId()
  const {next} = packedTransform(
    curves,
    state.kind === 'tracks' ? state.document : {version: 2, tracks: []},
    val(sequence.pointer.length) * 1000,
    privateAPI(sequence).subUnitsPerUnit,
    id,
    createId,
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
  return id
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
    createId,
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
    set(object.props.animationTracks, withoutTransform(document, strip, track))
  })
  return true
}

export async function submitUnpackTransform(
  shared: SharedUiEditing,
  base: number,
  object: AnimationTracksObject,
  strip: AnimationStrip,
) {
  if (
    !shared.ready() ||
    shared.revision() !== base ||
    !shared.accepts('unpack_transform')
  )
    return false
  const state = parseAnimationTracks(val(object.props.animationTracks))
  if (
    state.kind !== 'tracks' ||
    JSON.stringify(findAnimationStrip(state.document, strip.id)?.strip) !==
      JSON.stringify(strip)
  )
    return false
  return shared.submit(
    [
      {
        object,
        operation: 'unpack_transform',
        args: [strip.id, needsBake(strip)],
      },
    ],
    base,
  )
}
