import type {Call} from '../agent/pipe/parser'
import {cameraValue, ensure, identifier, tuple} from './domainPipe'
import {fields, type SceneIndex} from './domainScene'

export function editSequence(index: SceneIndex, key: string, op: Call) {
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
  const adding = operation === 'add_key'
  const data =
    tracks[key] ?? (adding ? {trackIdByPropPath: {}, trackData: {}} : undefined)
  ensure(
    fields(data) && fields(data.trackIdByPropPath) && fields(data.trackData),
    '需要已有原生轨道',
  )
  const path = JSON.stringify([prop])
  const creating = adding && !Object.hasOwn(data.trackIdByPropPath, path)
  const trackId = creating ? 'curve-' + prop : data.trackIdByPropPath[path]
  ensure(
    identifier(trackId) &&
      (!creating || !Object.hasOwn(data.trackData, trackId)) &&
      Object.values(data.trackIdByPropPath).filter((value) => value === trackId)
        .length === (creating ? 0 : 1),
    '原生轨道引用无效',
  )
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
  const {byId, allIds} = track.keyframes
  const previous = byId[id]
  const validValue = (value: unknown) =>
    typeof value === 'number' &&
    (op.text === 'path' ? value >= 0 && value <= 1 : cameraValue(prop, value))
  ensure(
    (adding ? !Object.hasOwn(byId, id) : previous) &&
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
  const updated = {...byId}
  const ids = {...allIds}
  if (adding) {
    ensure(
      value >= 0 && value <= length && !positions.has(value),
      '关键帧时间超出范围或重叠',
    )
    ensure(validValue(op.args[4]), '关键帧属性值超出范围')
    updated[id] = {
      id,
      position: value,
      value: op.args[4],
      connectedRight: true,
      type: 'bezier',
      handles: [0.5, 0.5, 0.5, 0.5],
    }
    ids[id] = true
  } else {
    ensure(fields(previous), '关键帧不存在')
    if (operation === 'delete_key') {
      delete updated[id]
      delete ids[id]
    } else if (operation === 'curve') {
      updated[id] = {...previous, type: op.args[3], handles: op.args[4]}
    } else {
      const field = operation === 'key' ? 'value' : 'position'
      if (operation === 'key') ensure(validValue(value), '关键帧属性值超出范围')
      else
        ensure(
          value >= 0 &&
            value <= length &&
            (!positions.has(value) || previous.position === value),
          '关键帧时间超出范围或重叠',
        )
      updated[id] = {...previous, [field]: value}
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
  if (!Object.keys(updated).length) {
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
  return {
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
}
