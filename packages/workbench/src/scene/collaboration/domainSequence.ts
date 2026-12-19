import {hasBakedPoseAt} from '../animationStrips/model'
import type {Call} from '../agent/pipe/parser'
import {
  validateEdit,
  validSequenceValue,
  ensure,
  identifier,
  tuple,
} from './domainPipe'
import {fields, type SceneIndex} from './domainScene'

export function editSequence(
  index: SceneIndex,
  key: string,
  op: Call,
  uid: string,
  canRestore = true,
  codec?: {
    decode(value: unknown): unknown
    encode(value: unknown): unknown
  },
) {
  const [operation, prop, id, value] = op.args as [
    string,
    string,
    string,
    number,
  ]
  const {project, scene, tracks} = index
  const length = scene.sequence?.length
  ensure(
    typeof length === 'number' && Number.isFinite(length) && length > 0,
    '无效动画时间轴',
  )
  const pasting = operation === 'paste_key'
  const addTrack = operation === 'add_track'
  const dropping = operation === 'reset' || operation === 'make_static'
  const adding = operation === 'add_key' || pasting || addTrack
  const data =
    tracks[key] ?? (adding ? {trackIdByPropPath: {}, trackData: {}} : undefined)
  ensure(
    fields(data) && fields(data.trackIdByPropPath) && fields(data.trackData),
    '需要已有原生轨道',
  )
  const path = JSON.stringify(prop.split('.'))
  const creating =
    !pasting && adding && !Object.hasOwn(data.trackIdByPropPath, path)
  ensure(!addTrack || creating, '属性已有轨道')
  const trackId = creating ? 'curve-' + prop : data.trackIdByPropPath[path]
  ensure(
    identifier(trackId) &&
      (!creating || !Object.hasOwn(data.trackData, trackId)) &&
      Object.values(data.trackIdByPropPath).filter((value) => value === trackId)
        .length === (creating ? 0 : 1),
    '原生轨道引用无效',
  )
  const hadEmptyOwner =
    Object.hasOwn(tracks, key) &&
    Object.keys(data.trackData).length === 0 &&
    Object.keys(data).length === 2 &&
    Object.keys(data.trackIdByPropPath).length === 0
  const track = creating
    ? {type: 'BasicKeyframedTrack', keyframes: {byId: {}, allIds: {}}}
    : data.trackData[trackId]
  ensure(
    fields(track) &&
      track.type === 'BasicKeyframedTrack' &&
      fields(track.keyframes) &&
      fields(track.keyframes.byId) &&
      fields(track.keyframes.allIds),
    '不支持该原生轨道',
  )
  const keyframeFields = Object.keys(track.keyframes).length
  const {byId, allIds} = track.keyframes
  const previous = dropping || addTrack ? undefined : byId[id]
  const validValue = (value: unknown) =>
    codec
      ? codec.encode(value) !== undefined
      : validSequenceValue(op.text, prop, value)
  ensure(
    (dropping || addTrack || (adding ? !Object.hasOwn(byId, id) : previous)) &&
      Object.keys(byId).length === Object.keys(allIds).length,
    '关键帧标识失效',
  )
  const positions = new Set<number>()
  for (const [key, frame] of Object.entries(byId)) {
    ensure(
      identifier(key) &&
        allIds[key] === true &&
        fields(frame) &&
        frame.id === key &&
        typeof frame.position === 'number' &&
        frame.position >= 0 &&
        frame.position <= length &&
        !positions.has(frame.position) &&
        validValue(frame.value) &&
        typeof frame.connectedRight === 'boolean' &&
        ['bezier', 'hold', undefined].includes(
          frame.type as string | undefined,
        ),
      '原生关键帧无效',
    )
    tuple(frame.handles, 4)
    positions.add(frame.position)
  }
  if (op.text === 'pose_key') {
    const locations: number[] = []
    if (fields(previous) && typeof previous.position === 'number')
      locations.push(previous.position)
    if ((adding && !addTrack) || operation === 'move_key') locations.push(value)
    ensure(
      !hasBakedPoseAt(index.objects[key]?.animationTracks, ...locations),
      '当前帧由骨骼烘焙片段控制，请先移除该片段',
    )
  }
  const updated = {...byId}
  const ids = {...allIds}
  if (adding && !addTrack) {
    ensure(
      value >= 0 && value <= length && !positions.has(value),
      '关键帧时间超出范围或重叠',
    )
    const decoded = codec ? codec.decode(op.args[4]) : op.args[4]
    ensure(validValue(decoded), '关键帧属性值超出范围')
    updated[id] = {
      id,
      position: value,
      value: decoded,
      connectedRight: pasting ? op.args[7] : true,
      type: pasting ? op.args[5] : 'bezier',
      handles: pasting ? op.args[6] : [0.5, 0.5, 0.5, 0.5],
    }
    ids[id] = true
  } else if (!addTrack && !dropping) {
    ensure(fields(previous), '关键帧不存在')
    if (operation === 'delete_key') {
      delete updated[id]
      delete ids[id]
    } else if (operation === 'curve') {
      updated[id] = {...previous, type: op.args[3], handles: op.args[4]}
    } else {
      const field = operation === 'key' ? 'value' : 'position'
      const decoded = codec && operation === 'key' ? codec.decode(value) : value
      if (operation === 'key')
        ensure(validValue(decoded), '关键帧属性值超出范围')
      else
        ensure(
          value >= 0 &&
            value <= length &&
            (!positions.has(value) || previous.position === value),
          '关键帧时间超出范围或重叠',
        )
      updated[id] = {...previous, [field]: decoded}
    }
  }
  const paths = {...data.trackIdByPropPath, [path]: trackId}
  const trackData: Record<string, unknown> = {
    ...data.trackData,
    [trackId]: {
      ...track,
      keyframes: {...track.keyframes, byId: updated, allIds: ids},
    },
  }
  if (dropping || (!addTrack && !Object.keys(updated).length)) {
    delete paths[path]
    delete trackData[trackId]
  }
  const tracksByObject = {
    ...tracks,
    [key]: {...data, trackIdByPropPath: paths, trackData},
  }
  if (
    !Object.keys(trackData).length &&
    Object.keys(data).length === 2 &&
    !Object.keys(paths).length
  )
    delete tracksByObject[key]
  // Use the same target and Pipe operation in both directions. In particular
  // paste_key requires a surviving track. Only add_key can recreate a
  // removed track, and only with its canonical id and default metadata.
  const inverse = () => {
    if (!canRestore || dropping || addTrack) return
    let args: unknown[]
    if (adding) {
      // Removing the last key also drops the track, and possibly its owner.
      // Keep authored empty tracks and empty owners at a history boundary.
      if (!Object.keys(byId).length && (!creating || hadEmptyOwner)) return
      args = ['delete_key', prop, id]
    } else {
      if (!fields(previous)) return
      const oldValue = codec ? codec.encode(previous.value) : previous.value
      if (operation === 'delete_key') {
        if (
          Object.keys(previous).some(
            (key) =>
              ![
                'id',
                'position',
                'value',
                'type',
                'handles',
                'connectedRight',
              ].includes(key),
          )
        )
          return
        if (!Object.keys(updated).length) {
          if (
            trackId !== 'curve-' + prop ||
            Object.keys(track).length !== 2 ||
            keyframeFields !== 2 ||
            previous.type !== 'bezier' ||
            previous.connectedRight !== true ||
            !tuple(previous.handles, 4).every((value) => value === 0.5)
          )
            return
          args = ['add_key', prop, id, previous.position, oldValue]
        } else
          args = [
            'paste_key',
            prop,
            id,
            previous.position,
            oldValue,
            previous.type,
            previous.handles,
            previous.connectedRight,
          ]
      } else if (operation === 'curve') {
        args = ['curve', prop, id, previous.type, previous.handles]
      } else {
        args = [
          operation,
          prop,
          id,
          operation === 'key' ? oldValue : previous.position,
        ]
      }
    }
    const edit = {
      uid,
      source:
        'target | ' +
        op.text +
        '(' +
        args.map((value) => JSON.stringify(value)).join(',') +
        ')',
    }
    try {
      // Old projects can omit interpolation type or use handles outside
      // the range accepted for authoring. Preserve the forward edit only.
      validateEdit(edit)
      return [edit]
    } catch {
      return
    }
  }
  const state = {
    ...project,
    sheetsById: {
      ...project.sheetsById,
      Scene: {
        ...scene,
        sequence: {
          ...scene.sequence,
          tracksByObject,
        },
      },
    },
  }
  return {state, inverse: inverse()}
}
