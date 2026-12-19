import type {BasicKeyframe} from '@dreamerbird/core'
import type {Call} from '../agent/pipe/parser'
import {
  findAnimationStrip,
  inlineObjectActionId,
  ownsTransformAxis,
  type AnimationTracks,
} from '../animationStrips/model'
import {
  isTransformKeys,
  type TransformCurve,
} from '../animationStrips/transformKeys'
import {
  needsBake,
  packedTransform,
  restoreCurves,
} from '../animationStrips/transformStructure'
import {animation, removeStrip} from './domainAnimation'
import {driverResources} from './domainDrivers'
import {
  ensure,
  identifier,
  transformProperties,
  validSequenceValue,
} from './domainPipe'
import {fields, update, type Item, type SceneIndex} from './domainScene'
import type {SharedChange} from './shared'

export function readKeys(raw: unknown): BasicKeyframe[] {
  ensure(
    fields(raw) &&
      raw.type === 'BasicKeyframedTrack' &&
      Object.keys(raw).every((k) =>
        ['type', 'keyframes', '__debugName'].includes(k),
      ) &&
      fields(raw.keyframes) &&
      Object.keys(raw.keyframes).length === 2,
    '无效原生轨道',
  )
  const {byId, allIds} = raw.keyframes
  ensure(
    fields(byId) &&
      fields(allIds) &&
      Object.keys(byId).length === Object.keys(allIds).length,
    '无效关键帧集合',
  )
  return Object.entries(byId)
    .map(([id, key]) => {
      ensure(
        identifier(id) &&
          allIds[id] === true &&
          fields(key) &&
          key.id === id &&
          typeof key.position === 'number',
        '无效关键帧标识',
      )
      return key as BasicKeyframe
    })
    .sort((a, b) => a.position - b.position)
}

export function convertTransform(
  index: SceneIndex,
  item: Item,
  op: Call,
): SharedChange {
  const {key, uid} = item
  const sequence = index.scene.sequence
  const length = sequence?.length
  const fps = sequence?.subUnitsPerUnit ?? 30
  ensure(
    sequence &&
      typeof length === 'number' &&
      Number.isFinite(length) &&
      length > 0 &&
      Number.isInteger(fps) &&
      fps > 0 &&
      fps <= 1000,
    '无效时间轴',
  )
  ensure(
    !index.drivers.sources.has(key) && !index.drivers.invalid.has(key),
    '存在其他驱动',
  )
  const data = index.tracks[key] ?? {trackIdByPropPath: {}, trackData: {}}
  ensure(
    fields(data) && fields(data.trackIdByPropPath) && fields(data.trackData),
    '无效原生轨道',
  )
  const paths = {...data.trackIdByPropPath}
  const tracks = {...data.trackData}
  ensure(
    Object.keys(paths).length === Object.keys(tracks).length &&
      new Set(Object.values(paths)).size === Object.keys(paths).length &&
      Object.values(paths).every(
        (tid) => identifier(tid) && Object.hasOwn(tracks, tid),
      ),
    '重复或孤立轨道',
  )
  const props = {...item.props}
  const doc: AnimationTracks = animation(props.animationTracks) ?? {
    version: 2,
    tracks: [],
  }
  const [id, scope] = op.args as [string, string | boolean]
  const reads = ['object:' + uid, 'binding:' + uid]
  const writes = ['sequence:' + key, 'transform:' + uid]
  driverResources(index, [key], reads, writes)
  const created: string[] = []
  const removed: string[] = []
  const clipKey = 'clip:' + JSON.stringify([uid, id])
  const trackKey = (track: string) => 'track:' + JSON.stringify([uid, track])
  const objectStrips = doc.tracks
    .filter((t) => t.kind === 'object')
    .flatMap((t) => t.strips)
  function validate(curves: TransformCurve[], except?: string) {
    ensure(
      isTransformKeys(curves) &&
        curves.every(
          (c) =>
            !objectStrips.some(
              (s) => s.id !== except && ownsTransformAxis(s, c),
            ) &&
            c.keys.every(
              (k) =>
                identifier(k.id) &&
                k.position <= length! &&
                validSequenceValue(
                  'transform_key',
                  c.property + '.' + c.axis,
                  k.value,
                ),
            ),
        ),
      '无效关键帧或已有动画驱动',
    )
  }
  if (op.text === 'pack_transform') {
    const curves: TransformCurve[] = []
    for (const axisPath of transformProperties) {
      const [property, axis] = axisPath.split('.') as [
        TransformCurve['property'],
        TransformCurve['axis'],
      ]
      const path = JSON.stringify([property, axis])
      if (
        !Object.hasOwn(paths, path) ||
        (scope !== '*' && scope !== axisPath && scope !== property)
      )
        continue
      const tid = paths[path]
      ensure(identifier(tid), '无效轨道标识')
      curves.push({property, axis, keys: readKeys(tracks[tid])})
      delete paths[path]
      delete tracks[tid]
    }
    validate(curves)
    for (const {property, axis, keys} of curves) {
      const vector = props[property]
      props[property] = {
        ...(fields(vector) ? vector : {}),
        [axis]: keys[0]!.value,
      }
    }
    const {next, trackId, createdTrack} = packedTransform(
      curves,
      doc,
      length * 1000,
      fps,
      id,
      () => id,
    )
    if (createdTrack)
      ensure(!doc.tracks.some((t) => t.id === trackId), '轨道已存在')
    props.animationTracks = JSON.stringify(next)
    created.push(clipKey)
    writes.push(trackKey(trackId))
    if (createdTrack) created.push(trackKey(trackId))
  } else {
    const found = findAnimationStrip(doc, id)
    ensure(
      found &&
        found.track.kind === 'object' &&
        found.strip.assetId === inlineObjectActionId,
      '找不到变换动画块',
    )
    const {strip, track} = found
    ensure(!needsBake(strip) || scope === true, '需要明确允许烘焙')
    // Stable IDs keep preflight, commit and replay identical.
    let ordinal = 0
    const curves = restoreCurves(
      doc,
      strip,
      fps,
      () => 'baked-' + ++ordinal,
      50000,
    )
    validate(curves, id)
    for (const {property, axis, keys} of curves) {
      const path = JSON.stringify([property, axis])
      const tid = 'curve-' + property + '.' + axis
      ensure(
        !Object.hasOwn(paths, path) && !Object.hasOwn(tracks, tid),
        '原生轨道已存在',
      )
      paths[path] = tid
      tracks[tid] = {
        type: 'BasicKeyframedTrack',
        keyframes: {
          byId: Object.fromEntries(keys.map((k) => [k.id, k])),
          allIds: Object.fromEntries(keys.map((k) => [k.id, true])),
        },
      }
    }
    const change = removeStrip(index, item, id)
    if (change.props.animationTracks)
      props.animationTracks = change.props.animationTracks
    else delete props.animationTracks
    writes.push(trackKey(track.id), ...change.removed)
    removed.push(...change.removed)
    if (strip.actionId) writes.push('action:' + strip.actionId)
  }
  ensure(
    !props.animationTracks || animation(props.animationTracks),
    '无效动画轨道',
  )
  const tracksByObject = {...index.tracks}
  if (Object.keys(paths).length || Object.keys(data).length > 2)
    tracksByObject[key] = {...data, trackIdByPropPath: paths, trackData: tracks}
  else delete tracksByObject[key]
  const state = update(index, {...index.objects, [key]: props})
  state.sheetsById.Scene.sequence = {...sequence, tracksByObject}
  return {state, reads, writes, created, removed, exclusive: true}
}
