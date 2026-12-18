import {
  BufferAttribute,
  BufferGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  Points,
  PointsMaterial,
  Mesh,
  MeshPhysicalMaterial,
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
    new MeshPhysicalMaterial({color: '#b8b8b8'}),
  )
  mesh.visible = false
  mesh.name = 'body'
  mesh.castShadow = mesh.receiveShadow = true
  group.add(mesh)
  return group
}

// Three clears pending ranges after upload. Coalesce edits made while the
// mesh is offscreen, keeping at most one range per owned attribute.
function updateBuffer(
  attribute: BufferAttribute,
  data: Float32Array | Uint32Array,
) {
  const target = attribute.array
  // Compare storage bits so -0 and NaN payloads round-trip on cancellation.
  const before = new Uint32Array(
    target.buffer,
    target.byteOffset,
    target.length,
  )
  const after = new Uint32Array(data.buffer, data.byteOffset, data.length)
  let start = 0
  let end = after.length
  while (start < end && before[start] === after[start]) start++
  if (start === end) return false
  while (before[end - 1] === after[end - 1]) end--
  before.set(after.subarray(start, end), start)
  for (const range of attribute.updateRanges) {
    start = Math.min(start, range.start)
    end = Math.max(end, range.start + range.count)
  }
  attribute.clearUpdateRanges()
  attribute.addUpdateRange(start, end - start)
  attribute.needsUpdate = true
  return true
}

export function bindMesh(mesh: Mesh, packet: Packet) {
  const {x, y, z} = packet.offset ?? {x: 0, y: 0, z: 0}
  mesh.position.set(x, y, z)
  mesh.updateMatrixWorld(true)
  const geometry = mesh.geometry
  const {positions, normals, uv, indices, triangleToFace, edgeEndpoints} =
    packet
  const position = geometry.getAttribute('position')
  const normal = geometry.getAttribute('normal')
  const texCoords = geometry.getAttribute('uv')
  let moved = true
  if (
    position instanceof BufferAttribute &&
    position.array instanceof Float32Array &&
    normal instanceof BufferAttribute &&
    normal.array instanceof Float32Array &&
    texCoords instanceof BufferAttribute &&
    texCoords.array instanceof Float32Array &&
    geometry.index?.array instanceof Uint32Array &&
    position.array.length === positions.length &&
    normal.array.length === normals.length &&
    texCoords.array.length === uv.length &&
    geometry.index.array.length === indices.length
  ) {
    moved = updateBuffer(position, positions)
    updateBuffer(normal, normals)
    updateBuffer(texCoords, uv)
    updateBuffer(geometry.index, indices)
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
    if (
      color instanceof BufferAttribute &&
      color.array instanceof Float32Array &&
      color.array.length === packet.colors.length
    ) {
      updateBuffer(color, packet.colors)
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
  if (moved || !geometry.boundingBox) geometry.computeBoundingBox()
  if (moved || !geometry.boundingSphere) geometry.computeBoundingSphere()
  bindWires(mesh, packet)
  topology.set(geometry, {
    editable: packet.editable,
    vertexIds: packet.vertexIds,
    edgeIds: packet.edgeIds,
    normals: packet.normals,
    uv: packet.uv,
    colors: packet.colors,
    wires: packet.wires,
    tags: packet.tags,
    origins: packet.origins,
    positions,
    indices,
    triangleToFace,
    edgeEndpoints,
    epoch: (topology.get(geometry)?.epoch ?? 0) + 1,
  })
}
// Object mode draws the loose graph in two batches at most. Edit mode
// replaces these with the selectable cage, respecting hidden elements.
const wireLayers = new WeakMap<Mesh, ReturnType<typeof createLayers>>()
function createLayers(mesh: Mesh) {
  const lines = new LineSegments(
    new BufferGeometry(),
    new LineBasicMaterial({color: 0x446783, toneMapped: false}),
  )
  const points = new Points(
    new BufferGeometry(),
    new PointsMaterial({
      color: 0x446783,
      size: 6,
      sizeAttenuation: false,
      toneMapped: false,
    }),
  )
  // Three's default line and point raycast threshold is a full world unit.
  // The edit picking pass uses screen-space distances instead.
  lines.raycast = points.raycast = () => {}
  const geometry = mesh.geometry
  function dispose() {
    geometry.removeEventListener('dispose', dispose)
    wireLayers.delete(mesh)
    for (const layer of [lines, points]) {
      layer.removeFromParent()
      layer.geometry.dispose()
      layer.material.dispose()
    }
  }
  geometry.addEventListener('dispose', dispose)
  return {lines, points, dispose}
}

export function hideWireLayers(mesh: Mesh) {
  const layers = wireLayers.get(mesh)
  if (!layers) return
  layers.lines.visible = layers.points.visible = false
  return () => {
    layers.lines.visible = layers.points.visible = true
  }
}

function bindWires(mesh: Mesh, {wires, positions, edgeEndpoints}: Packet) {
  const previous = wireLayers.get(mesh)
  if (!wires) return previous?.dispose()
  const layers = previous ?? createLayers(mesh)
  wireLayers.set(mesh, layers)
  const bind = (layer: LineSegments | Points, indices: Uint32Array) => {
    if (!indices.length) {
      layer.removeFromParent()
      return
    }
    if (!layer.parent) mesh.add(layer)
    layer.layers.mask = mesh.layers.mask
    const g = layer.geometry
    let position = g.getAttribute('position')
    if (!position || position.count !== indices.length) {
      if (position) g.dispose()
      position = new BufferAttribute(new Float32Array(3 * indices.length), 3)
      g.setAttribute('position', position)
    }
    indices.forEach((v, i) => {
      position.setXYZ(
        i,
        positions[3 * v],
        positions[3 * v + 1],
        positions[3 * v + 2],
      )
    })
    position.needsUpdate = true
    g.computeBoundingSphere()
  }
  bind(
    layers.lines,
    edgeEndpoints.subarray(edgeEndpoints.length - 2 * wires.edges),
  )
  bind(layers.points, wires.isolated)
}

const topology = new WeakMap<
  BufferGeometry,
  Pick<
    Packet,
    | 'triangleToFace'
    | 'edgeEndpoints'
    | 'editable'
    | 'vertexIds'
    | 'edgeIds'
    | 'normals'
    | 'uv'
    | 'colors'
    | 'wires'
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
  if (current.editable) return 'patch-' + role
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
