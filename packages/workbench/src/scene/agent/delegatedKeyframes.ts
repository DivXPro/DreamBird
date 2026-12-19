import {
  identifier,
  sequenceProperties,
  validSequenceValue,
} from '../collaboration/domainPipe'
import {kindOf, propertyTargets} from '../collaboration/domainProperty'
import {fields, readScene} from '../collaboration/domainScene'
import {AgentApiError} from './errors'
import {parseSceneObjectId} from './objectIds'
import {requireFiniteNumber, requireString} from './validation'

type Frame = {
  id: string
  position: number
  value: unknown
  handles: number[]
  type: 'hold' | 'bezier'
  connectedRight: boolean
}

function validTrack(ok: unknown): asserts ok {
  if (!ok) throw new AgentApiError('INVALID_STATE', '原生动画轨道无效')
}

export function delegatedTrack(
  state: unknown,
  input: {objectId: string; propPath: string[]},
  propertyKeys?: readonly string[],
) {
  const objectId = requireString(input, 'objectId')
  const {kind: type, key} = objectId.startsWith('property:')
    ? {kind: 'property' as const, key: objectId.slice('property:'.length)}
    : parseSceneObjectId(objectId)
  if (type === 'anchor')
    throw new AgentApiError('CAPABILITY_UNAVAILABLE', '不支持锚点关键帧')
  const path = input.propPath
  if (
    !Array.isArray(path) ||
    path.length < 1 ||
    path.length > (type === 'property' ? 16 : 2) ||
    !Array.from(path).every((part) => identifier(part) && !part.includes('.'))
  )
    throw new AgentApiError('INVALID_ARGUMENT', '需要分段属性路径')
  const prop = path.join('.')
  const kind =
    type === 'model' && sequenceProperties.modeling_key.includes(prop)
      ? 'modeling_key'
      : type === 'model'
        ? prop === 'pose'
          ? 'pose_key'
          : sequenceProperties.gesture.includes(prop)
            ? 'gesture'
            : 'transform_key'
        : type
  if (kind !== 'property' && !sequenceProperties[kind].includes(prop))
    throw new AgentApiError('CAPABILITY_UNAVAILABLE', '不支持该动画属性')
  const index = readScene(state)
  const {cameras, paths, tracks, scene, items} = index
  const uid =
    type === 'model'
      ? [...items.values()].find((entry) => entry.key === key)?.uid
      : objectId
  if (
    !uid ||
    (type === 'property' &&
      !propertyTargets(index, undefined, propertyKeys).some(
        (target) => target.uid === uid,
      )) ||
    (type !== 'property' &&
      type !== 'model' &&
      (!(kind === 'camera' ? cameras : paths).has(key) || items.has(uid)))
  )
    throw new AgentApiError('OBJECT_NOT_FOUND', '场景资源不存在或标识冲突')
  const sequence = scene.sequence
  validTrack(
    sequence &&
      typeof sequence.length === 'number' &&
      Number.isFinite(sequence.length) &&
      sequence.length > 0,
  )
  const length = sequence.length
  const rate = (sequence as {subUnitsPerUnit?: number}).subUnitsPerUnit
  // Same grid and millisecond rounding as Sheet and Sequence.closestGridPosition.
  const grid =
    1 /
    (typeof rate === 'number' &&
    Number.isInteger(rate) &&
    rate >= 1 &&
    rate <= 1000
      ? rate
      : 30)
  function time(value: number, snap = false) {
    requireFiniteNumber(value, 'position')
    if (typeof snap !== 'boolean' || value < 0 || value > length)
      throw new AgentApiError('INVALID_ARGUMENT', '无效的时间或吸附选项')
    return snap ? Number((Math.round(value / grid) * grid).toFixed(3)) : value
  }
  const frames: Frame[] = []
  const data = tracks[key]
  let sequenced = false
  if (data !== undefined) {
    validTrack(
      fields(data) && fields(data.trackIdByPropPath) && fields(data.trackData),
    )
    const id = data.trackIdByPropPath[JSON.stringify(path)]
    if (id !== undefined) {
      sequenced = true
      validTrack(
        identifier(id) &&
          Object.values(data.trackIdByPropPath).filter((value) => value === id)
            .length === 1,
      )
      const track = data.trackData[id]
      validTrack(
        fields(track) &&
          track.type === 'BasicKeyframedTrack' &&
          fields(track.keyframes),
      )
      const {byId, allIds} = track.keyframes
      validTrack(
        fields(byId) &&
          fields(allIds) &&
          Object.keys(byId).length === Object.keys(allIds).length,
      )
      const times = new Set<number>()
      for (const [id, frame] of Object.entries(byId)) {
        validTrack(
          identifier(id) &&
            allIds[id] === true &&
            fields(frame) &&
            frame.id === id,
        )
        const {
          position,
          value,
          handles,
          connectedRight,
          type = 'bezier',
        } = frame
        validTrack(
          typeof position === 'number' &&
            position >= 0 &&
            position <= length &&
            !times.has(position) &&
            (kind === 'property'
              ? !!kindOf(value)
              : validSequenceValue(kind, prop, value)) &&
            Array.isArray(handles) &&
            handles.length === 4 &&
            handles.every(Number.isFinite) &&
            typeof connectedRight === 'boolean' &&
            (type === 'bezier' || type === 'hold'),
        )
        times.add(position)
        frames.push({id, position, value, handles, connectedRight, type})
      }
      frames.sort((a, b) => a.position - b.position)
    }
  }
  function find(position: number) {
    const frame = frames.find((f) => f.position === position)
    if (!frame)
      throw new AgentApiError('KEYFRAME_NOT_FOUND', '指定位置没有关键帧')
    return frame
  }
  return {uid, kind, key, prop, frames, sequenced, time, find} as const
}
