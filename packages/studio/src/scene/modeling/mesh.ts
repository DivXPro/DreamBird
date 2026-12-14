import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
} from 'three'
import {
  patchStart,
  bevelStart,
  profileSideStart,
  faceRoles,
  type Packet,
} from './kernel'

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
  const {x, y, z} = packet.offset ?? {x: 0, y: 0, z: 0}
  mesh.position.set(x, y, z)
  mesh.updateMatrixWorld(true)
  const geometry = mesh.geometry
  const {positions, normals, uv, indices, triangleToFace, edgeEndpoints} =
    packet
  const position = geometry.getAttribute('position')
  if (
    position &&
    position.array.length === positions.length &&
    geometry.index?.array.length === indices.length
  ) {
    for (const [attribute, data] of [
      [position, positions],
      [geometry.getAttribute('normal'), normals],
      [geometry.getAttribute('uv'), uv],
      [geometry.index, indices],
    ] as const) {
      attribute.array.set(data)
      attribute.needsUpdate = true
    }
  } else {
    if (position) geometry.dispose()
    // Keep render data distinct from the packet used for cancellation.
    geometry.setAttribute('position', new BufferAttribute(positions.slice(), 3))
    geometry.setAttribute('normal', new BufferAttribute(normals.slice(), 3))
    geometry.setAttribute('uv', new BufferAttribute(uv.slice(), 2))
    geometry.setIndex(new BufferAttribute(indices.slice(), 1))
  }
  const color = geometry.getAttribute('color')
  if (packet.colors) {
    if (color && color.array.length === packet.colors.length) {
      color.array.set(packet.colors)
      color.needsUpdate = true
    } else
      geometry.setAttribute(
        'color',
        new BufferAttribute(packet.colors.slice(), 3),
      )
  } else if (color) geometry.deleteAttribute('color')
  for (const mat of Array.isArray(mesh.material)
    ? mesh.material
    : [mesh.material]) {
    if (mat.vertexColors !== !!packet.colors) {
      mat.vertexColors = !!packet.colors
      mat.needsUpdate = true
    }
  }
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  topology.set(geometry, {
    tags: packet.tags,
    origins: packet.origins,
    positions,
    indices,
    triangleToFace,
    edgeEndpoints,
    epoch: (topology.get(geometry)?.epoch ?? 0) + 1,
  })
}
const topology = new WeakMap<
  BufferGeometry,
  Pick<
    Packet,
    | 'triangleToFace'
    | 'edgeEndpoints'
    | 'tags'
    | 'origins'
    | 'positions'
    | 'indices'
  > & {epoch: number}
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
  const role = current.triangleToFace[triangle]
  if (role >= patchStart) return 'patch-' + (role - patchStart)
  if (role >= bevelStart) return 'bevel-' + (role - bevelStart)
  if (role >= profileSideStart) return 'edge-' + (role - profileSideStart)
  if (role >= 10)
    return (
      'opening-' +
      Math.floor((role - 6) / 4) +
      '-' +
      faceRoles[6 + ((role - 6) % 4)]
    )
  return faceRoles[role]
}
