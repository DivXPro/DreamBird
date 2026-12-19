import type {Call} from '../agent/pipe/parser'
import {pose} from './domainAnimation'
import {ensure, identifier} from './domainPipe'
import {registeredPreset} from './domainPosePreset'
import {fields, update, type SceneIndex, type Item} from './domainScene'
import {editSequence} from './domainSequence'
import type {SharedDomainContext} from './domainTexture'
import type {SharedChange} from './shared'

const path = JSON.stringify(['pose'])

function clearTrack(tracks: SceneIndex['tracks'], key: string) {
  const data = tracks[key]
  if (data === undefined) return false
  ensure(
    fields(data) && fields(data.trackIdByPropPath) && fields(data.trackData),
    '原生动画轨道无效',
  )
  const paths = {...data.trackIdByPropPath}
  const id = paths[path]
  if (id === undefined) return false
  const trackData = {...data.trackData}
  ensure(
    identifier(id) &&
      Object.hasOwn(trackData, id) &&
      Object.values(paths).filter((value) => value === id).length === 1,
    '姿势轨道引用无效',
  )
  delete paths[path]
  delete trackData[id]
  if (
    !Object.keys(paths).length &&
    !Object.keys(trackData).length &&
    Object.keys(data).length === 2
  )
    delete tracks[key]
  else tracks[key] = {...data, trackIdByPropPath: paths, trackData}
  return true
}

function validateBones(
  owner: Item,
  value: unknown,
  context?: SharedDomainContext,
) {
  const bones = pose(value)
  ensure(bones, '需要自定义姿势')
  if (owner.entry.poseRigId) {
    registeredPreset(owner, bones, true, context)
    return
  }
  const names =
    owner.entry.rig?.parents ??
    pose(owner.props.pose) ??
    pose(owner.props.defaultPose)
  ensure(
    names && Object.keys(bones).every((name) => Object.hasOwn(names, name)),
    '骨骼未登记',
  )
}

// Share the native track validator and update all owners under the same
// skeleton lease. Preserve unrelated curves, static channels and defaults.
export function editPoseTimeline(
  index: SceneIndex,
  item: Item,
  op: Call,
  context?: SharedDomainContext,
): SharedChange {
  const objects = {...index.objects}
  let tracks = {...index.tracks}
  const writes = ['skeleton:' + item.skeleton]
  const reads: string[] = []
  const owners = [...index.items.values()].filter(
    (owner) => owner.skeleton === item.skeleton,
  )
  let inverse: SharedChange['inverse']
  for (const owner of owners) {
    const {uid, key, entry} = owner
    ensure(owner.operations.includes(op.text), '共享骨架不可编辑')
    reads.push(
      'object:' + uid,
      'transform:' + uid,
      'binding:' + uid,
      'asset:' + (entry.assetId ?? entry.libraryEntryId),
    )
    writes.push('pose:' + uid, 'sequence:' + key)
    const props = {...owner.props}
    if (op.text === 'pose_clear') {
      const removed = clearTrack(tracks, key)
      ensure(removed || props.pose || props.poseAdjustments, '没有可清除的姿势')
      delete props.pose
      delete props.poseAdjustments
    } else if (op.text === 'pose_discard') {
      delete props.poseAdjustments
    } else if (op.text === 'pose_default') {
      const data = tracks[key]
      ensure(
        data === undefined ||
          (fields(data) &&
            fields(data.trackIdByPropPath) &&
            !Object.hasOwn(data.trackIdByPropPath, '["defaultPose"]')),
        '默认姿势受动画驱动',
      )
      if (op.args[0] !== '') validateBones(owner, op.args[0], context)
      props.defaultPose = op.args[0]
    } else {
      const [action, , id, at, value] = op.args
      const adding = action === 'add_key' || action === 'paste_key'
      if (adding || action === 'key')
        validateBones(owner, adding ? value : at, context)
      const result = editSequence(
        {...index, tracks},
        key,
        op,
        uid,
        owners.length === 1,
      )
      const next = result.state.sheetsById.Scene.sequence.tracksByObject
      inverse = result.inverse
      if (op.options.has('inheritDefault')) {
        const data = next[key]
        ensure(
          props.pose &&
            props.defaultPose === props.pose &&
            (data === undefined ||
              (fields(data) &&
                fields(data.trackIdByPropPath) &&
                !Object.hasOwn(data.trackIdByPropPath, path))),
          '仅可在删除最后一帧时恢复相同的静态姿势',
        )
        delete props.defaultPose
      }
      if (adding || action === 'key') {
        const old = tracks[key]
        if (
          props.defaultPose === undefined &&
          props.pose &&
          (!fields(old) ||
            (fields(old.trackIdByPropPath) &&
              !Object.hasOwn(old.trackIdByPropPath, path)))
        ) {
          props.defaultPose = props.pose
          // The inverse must remove the default copied from a legacy pose.
          if (inverse)
            inverse = [
              {
                uid,
                source:
                  'target | pose_key("delete_key","pose",' +
                  JSON.stringify(id) +
                  ',inheritDefault=true)',
              },
            ]
        }
        if (props.poseAdjustments) {
          const edits: unknown = JSON.parse(String(props.poseAdjustments))
          ensure(fields(edits), '未插帧姿势无效')
          const data = next[key]
          ensure(
            fields(data) &&
              fields(data.trackIdByPropPath) &&
              fields(data.trackData),
            '姿势轨道无效',
          )
          const track = data.trackData[String(data.trackIdByPropPath[path])]
          ensure(
            fields(track) &&
              fields(track.keyframes) &&
              fields(track.keyframes.byId),
            '姿势轨道无效',
          )
          const frame = track.keyframes.byId[String(id)]
          ensure(fields(frame), '姿势关键帧无效')
          const position = String(frame.position)
          if (Object.hasOwn(edits, position)) {
            delete edits[position]
            props.poseAdjustments = Object.keys(edits).length
              ? JSON.stringify(edits)
              : ''
            inverse = undefined
          }
        }
      }
      tracks = next
    }
    if (Object.hasOwn(objects, key) || Object.keys(props).length)
      objects[key] = props
  }
  const state = update(index, objects)
  const scene = state.sheetsById.Scene
  if (scene.sequence)
    scene.sequence = {...scene.sequence, tracksByObject: tracks}
  return {state, reads, writes, exclusive: false, inverse}
}
