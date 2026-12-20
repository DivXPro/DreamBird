import {BufferAttribute, BufferGeometry, Mesh} from 'three'
import type {Packet} from '../../modeling/kernel'
import {check} from '../types'
export function modelingMesh(
  packet: Pick<Packet, 'positions' | 'uv' | 'indices' | 'triangleToFace'>,
  objectId: string,
  resourceId: string,
  version: string,
) {
  check(
    objectId &&
      resourceId &&
      version &&
      packet.triangleToFace.length * 3 === packet.indices.length,
    'INVALID_GEOMETRY',
    '建模资源或面映射无效',
  )
  const geometry = new BufferGeometry()
  geometry.setAttribute(
    'position',
    new BufferAttribute(packet.positions.slice(), 3),
  )
  geometry.setAttribute('uv', new BufferAttribute(packet.uv.slice(), 2))
  geometry.setIndex(new BufferAttribute(packet.indices.slice(), 1))
  geometry.userData = {
    resourceId,
    version,
    triangleToFace: packet.triangleToFace.slice(),
  }
  const mesh = new Mesh(geometry)
  mesh.userData.spatialId = objectId
  return mesh
}
