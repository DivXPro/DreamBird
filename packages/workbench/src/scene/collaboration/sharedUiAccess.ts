import {sharedCapabilities, sharedModelingOperations} from './domainPipe'
import {
  allowsEdit,
  editCapability,
  type EditOperation,
} from './editCapabilities'
import type {SharedStatus} from './shared'
import {readScene, type SceneIndex} from './domainScene'
import {materialTextureReads} from './domainTexture'
const indices = new WeakMap<object, SceneIndex>()
function accessIndex(state: unknown) {
  if (!state || typeof state !== 'object') return
  let index = indices.get(state)
  if (!index) {
    index = readScene(state)
    indices.set(state, index)
  }
  return index
}

export function acceptsSharedOperation(
  status: SharedStatus | undefined,
  uid: string,
  operation: string,
  state: unknown,
) {
  if (!status?.canEdit || !Object.hasOwn(sharedCapabilities, operation))
    return false
  const {grant} = status.access
  const capability = editCapability(operation as EditOperation)
  if (!allowsEdit(capability, status)) return false
  if (!grant || grant.resources.includes('*')) return true
  const mode = capability.concurrency
  const allows = (key: string) => grant.resources.includes(key)
  if (operation === 'path' || operation === 'camera') return allows(uid)
  if (operation === 'collection' || operation === 'tree_layout')
    return allows(uid)
  if (mode === 'scene' || !allows('object:' + uid)) return false
  if (operation === 'display_name') return allows('outline:' + uid)
  if (operation === 'anchor') return allows(uid) && allows('binding:' + uid)
  if (mode === 'parallel') return allows('transform:' + uid)
  const index = accessIndex(state)
  const item = index?.items.get(uid)
  if (!index || !item) return false
  if (operation === 'transform_key')
    return (
      allows('sequence:' + item.key) &&
      allows('binding:' + uid) &&
      allows('transform:' + uid)
    )
  if (operation === 'paste_object')
    return [
      'transform:' + uid,
      'binding:' + uid,
      'mesh:' + item.mesh,
      'modifiers:' + item.mesh,
      'material:' + item.material,
      'textureBinding:' + item.material,
      ...materialTextureReads(item),
    ].every(allows)
  const owners = Array.from(index.items.values())
  if (operation === 'fk' || operation === 'ik' || operation === 'pose_preset') {
    return (
      allows('skeleton:' + item.skeleton) &&
      owners
        .filter((owner) => owner.skeleton === item.skeleton)
        .every((owner) => {
          const asset = owner.entry.assetId ?? owner.entry.libraryEntryId
          return (
            (!asset || allows('asset:' + asset)) &&
            ['object', 'transform', 'binding', 'pose'].every((field) =>
              allows(field + ':' + owner.uid),
            )
          )
        })
    )
  }
  if (operation === 'texture' || operation === 'material')
    return (
      allows('material:' + item.material) &&
      (operation !== 'texture' || allows('textureBinding:' + item.material)) &&
      owners
        .filter((owner) => owner.material === item.material)
        .every(
          (owner) =>
            allows('object:' + owner.uid) &&
            materialTextureReads(owner).every(allows),
        )
    )
  if (sharedModelingOperations.has(operation))
    return (
      allows('mesh:' + item.mesh) &&
      allows('modifiers:' + item.mesh) &&
      owners
        .filter((owner) => owner.mesh === item.mesh)
        .every(
          (owner) =>
            allows('object:' + owner.uid) && allows('transform:' + owner.uid),
        )
    )
  return allows('binding:' + uid) && allows('transform:' + uid)
}
