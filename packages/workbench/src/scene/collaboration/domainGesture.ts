import type {Call} from '../agent/pipe/parser'
import {
  gestureEntryNameSide,
  isHandPoseEntry,
  filterGestureBonesBySide,
} from '../gestureValidation'
import {ensure, validSequenceValue} from './domainPipe'
import type {Item, SceneIndex} from './domainScene'
import type {SharedDomainContext} from './domainTexture'
import {editProperty} from './domainProperty'

export function checkGesture(
  item: Item,
  prop: string,
  value: unknown,
  context: SharedDomainContext | undefined,
  reads: string[],
) {
  const model = item.entry.libraryEntryId
  const catalog = context?.animationCatalog
  const rig = model && catalog?.modelRigs.get(model)
  ensure(
    model &&
      context?.models?.has(model) &&
      rig &&
      (!item.entry.skeletonId || item.entry.skeletonId === rig) &&
      (!item.entry.poseRigId || item.entry.poseRigId === rig),
    '模型骨架未登记',
  )
  ensure(validSequenceValue('gesture', prop, value), '无效手势引用')
  if (value === '') return value
  const {id} = JSON.parse(String(value))
  const gesture = catalog?.gestures?.get(id)
  ensure(
    gesture?.bones && gesture.rig === rig && isHandPoseEntry(gesture),
    '手势缺失或骨架不匹配',
  )
  const side = prop === 'gestureL' ? 'left' : 'right'
  const named = gestureEntryNameSide(gesture.name)
  const bones = Object.keys(filterGestureBonesBySide(gesture.bones, side))
  const names = catalog?.rigBones?.get(rig)
  ensure(
    (!named || named === side) &&
      bones.length &&
      bones.every((name) => !names || names.has(name)),
    '手势侧别或骨骼不匹配',
  )
  reads.push('asset:' + id)
  return value
}

export function editGesture(
  index: SceneIndex,
  item: Item,
  op: Call,
  context?: SharedDomainContext,
) {
  const {uid, key} = item
  const reads = ['object:' + uid, 'asset:' + item.entry.libraryEntryId]
  const writes = ['pose:' + uid, 'sequence:' + key, 'skeleton:' + item.skeleton]
  const check = (value: unknown) =>
    checkGesture(item, String(op.args[1]), value, context, reads)
  check('')
  return {
    ...editProperty(index, key, uid, op, reads, context, check),
    reads,
    writes,
    exclusive: false,
  }
}
