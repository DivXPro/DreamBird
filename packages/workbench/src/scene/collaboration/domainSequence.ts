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
  const data = tracks[key]
  ensure(
    fields(data) && fields(data.trackIdByPropPath) && fields(data.trackData),
    '需要已有原生轨道',
  )
  const path = JSON.stringify([prop])
  const trackId = data.trackIdByPropPath[path]
  ensure(
    identifier(trackId) &&
      Object.values(data.trackIdByPropPath).filter((value) => value === trackId)
        .length === 1,
    '原生轨道引用无效',
  )
  const track = data.trackData[trackId]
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
    previous && Object.keys(byId).length === Object.keys(allIds).length,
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
  ensure(fields(previous), '关键帧不存在')
  const changed = {...previous}
  const field = operation === 'key' ? 'value' : 'position'
  if (operation === 'key') ensure(validValue(value), '关键帧属性值超出范围')
  else
    ensure(
      value >= 0 &&
        value <= length &&
        (!positions.has(value) || previous.position === value),
      '关键帧时间超出范围或重叠',
    )
  changed[field] = value
  return {
    ...project,
    sheetsById: {
      ...project.sheetsById,
      Scene: {
        ...scene,
        sequence: {
          ...scene.sequence,
          tracksByObject: {
            ...tracks,
            [key]: {
              ...data,
              trackData: {
                ...data.trackData,
                [trackId]: {
                  ...track,
                  keyframes: {
                    ...track.keyframes,
                    byId: {...byId, [id]: changed},
                  },
                },
              },
            },
          },
        },
      },
    },
  }
}
