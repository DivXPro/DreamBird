import {sharedCapabilities, sharedModelingOperations} from './domainPipe'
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
  if (!status?.canEdit) return false
  const {grant, ik, modeling} = status.access
  if (
    (operation === 'texture' && !status.access.textures) ||
    (operation === 'ik' && !ik) ||
    (!modeling && sharedModelingOperations.has(operation))
  )
    return false
  if (!grant) return true
  if (
    grant.maxEdits <= 0 ||
    (!grant.operations.includes('*') && !grant.operations.includes(operation))
  )
    return false
  if (grant.resources.includes('*')) return true
  const mode = sharedCapabilities[operation as keyof typeof sharedCapabilities]
  const allows = (key: string) => grant.resources.includes(key)
  if (operation === 'path' || operation === 'camera') return allows(uid)
  if (mode === 'scene' || !allows('object:' + uid)) return false
  if (mode === 'parallel') return allows('transform:' + uid)
  const index = accessIndex(state)
  const item = index?.items.get(uid)
  if (!index || !item) return false
  const owners = Array.from(index.items.values())
  if (operation === 'fk' || operation === 'ik') {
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
