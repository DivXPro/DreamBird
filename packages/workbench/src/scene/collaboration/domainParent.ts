import {Euler, Matrix4, Quaternion, Vector3} from 'three'
import type {Item, SceneIndex} from './domainScene'
import {fields, update} from './domainScene'
import {ensure} from './domainPipe'

export function placementWorld(
  index: SceneIndex,
  item: Item,
  constraintTarget = false,
) {
  const chain: Item[] = []
  let owner: Item | undefined = item
  while (owner) {
    chain.unshift(owner)
    owner = index.parents.get(owner)
  }
  const world = new Matrix4()
  for (const node of chain) {
    ensure(
      node.operations.includes('parent') ||
        (constraintTarget &&
          node === item &&
          node.operations.includes('scale')),
      '父级包含无法重建的变换',
    )
    const {rotation, scale} = node.props
    const r = fields(rotation) ? rotation : {}
    const s = fields(scale) ? scale : {}
    world.multiply(
      new Matrix4().compose(
        new Vector3(...node.position),
        new Quaternion().setFromEuler(
          new Euler(Number(r.x ?? 0), Number(r.y ?? 0), Number(r.z ?? 0)),
        ),
        new Vector3(Number(s.x ?? 1), Number(s.y ?? 1), Number(s.z ?? 1)),
      ),
    )
  }
  const determinant = world.determinant()
  ensure(
    world.elements.every(Number.isFinite) &&
      Number.isFinite(determinant) &&
      Math.abs(determinant) > 1e-12,
    '层级变换不可逆',
  )
  return {world, chain}
}

export function editParent(index: SceneIndex, item: Item, parentUid: string) {
  const {world, chain} = placementWorld(index, item)
  const parent = parentUid ? index.items.get(parentUid) : undefined
  ensure(!parentUid || parent, '父级对象不存在')
  const next = parent ? placementWorld(index, parent) : undefined
  ensure(!next?.chain.includes(item), '模型父级存在循环')
  const local = next ? next.world.clone().invert().multiply(world) : world
  const position = new Vector3()
  const quaternion = new Quaternion()
  const scale = new Vector3()
  local.decompose(position, quaternion, scale)
  const rotation = new Euler().setFromQuaternion(quaternion)
  const reconstructed = new Matrix4().compose(
    position,
    new Quaternion().setFromEuler(rotation),
    scale,
  )
  const reconstructedWorld = next
    ? next.world.clone().multiply(reconstructed)
    : reconstructed
  ensure(
    world.elements.every(
      (value, i) =>
        Math.abs(value - reconstructedWorld.elements[i]!) <=
        1e-9 * Math.max(1, Math.abs(value)),
    ) && scale.toArray().every((value) => Number.isFinite(value) && value > 0),
    '保存局部欧拉变换会改变世界矩阵，可能存在剪切、奇异缩放或旋转精度损失',
  )
  const {entry, key, props} = item
  if (parentUid) entry.parentUid = parentUid
  else delete entry.parentUid
  const objects = {
    ...index.objects,
    Placements: {
      ...index.objects.Placements,
      list: JSON.stringify(index.entries),
    },
    [key]: {
      ...props,
      position: {x: position.x, y: position.y, z: position.z},
      rotation: {x: rotation.x, y: rotation.y, z: rotation.z},
      scale: {x: scale.x, y: scale.y, z: scale.z},
    },
  }
  return {
    state: update(index, objects),
    reads: [...chain, ...(next?.chain ?? [])].flatMap(({uid}) => [
      'object:' + uid,
      'binding:' + uid,
      'transform:' + uid,
    ]),
    writes: ['scene:registry', 'binding:' + item.uid, 'transform:' + item.uid],
    exclusive: false,
  }
}
