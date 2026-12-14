import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
} from 'three'
import {faceRoles, type Packet} from './kernel'

// Each placement owns its geometry and material. Never replace the mounted
// mesh or its slot when updating the same topology.
export function createSolidGroup() {
  const group = new Group()
  const mesh = new Mesh(
    new BufferGeometry(),
    new MeshStandardMaterial({color: '#b8b8b8'}),
  )
  mesh.visible = false
  mesh.name = 'body'
  mesh.castShadow = mesh.receiveShadow = true
  group.add(mesh)
  return group
}

export function bindMesh(mesh: Mesh, packet: Packet) {
  const geometry = mesh.geometry
  const {positions, normals, uv, indices, triangleToFace, edgeEndpoints} =
    packet
  const position = geometry.getAttribute('position')
  if (position) {
    // For solid-v1 boxes only positions vary. Winding, UVs and sharp normals are invariant.
    position.array.set(positions)
    position.needsUpdate = true
  } else {
    // Preview writes must never mutate the committed packet used for rollback.
    geometry.setAttribute('position', new BufferAttribute(positions.slice(), 3))
    geometry.setAttribute('normal', new BufferAttribute(normals, 3))
    geometry.setAttribute('uv', new BufferAttribute(uv, 2))
    geometry.setIndex(new BufferAttribute(indices, 1))
  }
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  topology.set(geometry, {
    triangleToFace,
    edgeEndpoints,
    epoch: (topology.get(geometry)?.epoch ?? 0) + 1,
  })
}
const topology = new WeakMap<
  BufferGeometry,
  Pick<Packet, 'triangleToFace' | 'edgeEndpoints'> & {epoch: number}
>()
export function topologyOf(geometry: BufferGeometry) {
  return topology.get(geometry)
}
export function faceAt(
  geometry: BufferGeometry,
  epoch: number,
  triangle: number,
) {
  const current = topologyOf(geometry)
  if (current?.epoch !== epoch) return undefined
  return faceRoles[current.triangleToFace[triangle]]
}
