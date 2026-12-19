import {BufferAttribute, BufferGeometry, Group, Mesh} from 'three'
import {createPrimitive, type PrimitiveKind} from '../primitives'
import {validSize} from '../modeling/document'
import {sampled, type AnchorPivot} from './domainAnchor'
import {evaluateTerrain} from './domainModeling'
import {ensure} from './domainPipe'
import {fields, type Item, type SceneIndex} from './domainScene'

/** Reconstruct only raycast geometry. Transform animation belongs to its
 * placement group and is sampled separately for moving supports. */
export function surfaceFor(
  index: SceneIndex,
  item: Item,
  pivot: AnchorPivot,
  seconds: number,
) {
  if (item.solid) {
    const {modelingParams} = sampled(index, item.key, 'transform_key', seconds)
    const size = {
      ...item.solid.size,
      ...(fields(modelingParams) ? modelingParams : {}),
    }
    ensure(validSize(size), '无效地面尺寸')
    const packet = evaluateTerrain(index, item, {...item.solid, size})
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(packet.positions, 3))
    geometry.setIndex(new BufferAttribute(packet.indices, 1))
    const mesh = new Mesh(geometry)
    if (packet.offset) mesh.position.copy(packet.offset)
    return mesh
  }
  const surface = item.entry.primitive
    ? createPrimitive(item.entry.primitive as PrimitiveKind)
    : pivot.surface?.()
  ensure(surface, '缺少可验证的地面几何')
  const root = new Group()
  root.scale.setScalar(pivot.modelScale ?? 1)
  surface.position.set(0, pivot.lift, 0)
  root.add(surface)
  return root
}
