import {jointBindings} from './boneIdentity'
import {
  Bone,
  DoubleSide,
  Box3,
  BufferAttribute,
  BufferGeometry,
  Group,
  InstancedMesh,
  Quaternion,
  Matrix4,
  Mesh,
  Object3D,
  PropertyBinding,
  Skeleton,
  SkinnedMesh,
  Vector3,
} from 'three'
import {metricScaleFactor} from '../assetLibrary/modelScaleConfig'
import {measureMixamoCalibration} from '../assetLibrary/mixamoScale'
import type {AnchorPivot} from './domainAnchor'
import {decodeAttributes} from './anchorDecoder'
import {ensure, identifier, tuple} from './domainPipe'

type Glb = {
  scene?: number
  scenes: {nodes: number[]; name?: string}[]
  nodes: {
    name?: string
    mesh?: number
    skin?: number
    matrix?: number[]
    translation?: number[]
    rotation?: number[]
    scale?: number[]
    children?: number[]
    weights?: number[]
    extensions?: {
      EXT_mesh_gpu_instancing?: {attributes: Record<string, number>}
    }
  }[]
  materials?: {doubleSided?: boolean}[]
  skins?: {joints: number[]; inverseBindMatrices?: number}[]
  meshes: {
    weights?: number[]
    primitives: {
      mode?: number
      indices?: number
      material?: number
      attributes: Record<string, number>
      targets?: {POSITION?: number}[]
      extensions?: {
        KHR_draco_mesh_compression?: {
          bufferView: number
          attributes: Record<string, number>
        }
      }
    }[]
  }[]
  bufferViews: {
    byteOffset?: number
    byteLength: number
    byteStride?: number
    extensions?: Record<string, unknown>
  }[]
  accessors: {
    bufferView?: number
    byteOffset?: number
    count: number
    type: string
    componentType: number
    normalized?: boolean
    min?: number[]
    max?: number[]
  }[]
}

function dataView(doc: Glb, binary: Uint8Array, index: number) {
  const view = doc.bufferViews[index]
  const start = view.byteOffset ?? 0
  ensure(
    Number.isInteger(index) &&
      start + view.byteLength <= binary.length &&
      !view.extensions?.EXT_meshopt_compression,
    'Invalid model buffer',
  )
  return binary.subarray(start, start + view.byteLength)
}

function attribute(
  doc: Glb,
  binary: Uint8Array,
  index: number,
  count: number,
  size: number,
  decoded?: Float32Array,
) {
  const a = doc.accessors[index]
  ensure(
    Number.isInteger(index) &&
      a.count === count &&
      a.type === (size === 16 ? 'MAT4' : 'VEC' + size) &&
      (a.componentType === 5126 ||
        (size === 4 && [5121, 5123].includes(a.componentType))),
    'Invalid model attribute',
  )
  const unit = a.componentType === 5126 ? 4 : a.componentType === 5123 ? 2 : 1
  const values = decoded ?? new Float32Array(count * size)
  if (!decoded) {
    const index = a.bufferView
    ensure(index !== undefined, 'Missing attribute data')
    const bytes = dataView(doc, binary, index)
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
    const offset = a.byteOffset ?? 0
    const stride = doc.bufferViews[index].byteStride ?? size * unit
    ensure(
      Number.isSafeInteger(offset) &&
        offset >= 0 &&
        Number.isSafeInteger(stride) &&
        stride >= size * unit &&
        offset + (count - 1) * stride + size * unit <= view.byteLength,
      'Invalid attribute range',
    )
    for (let i = 0; i < count; i++)
      for (let j = 0; j < size; j++) {
        const at = offset + i * stride + j * unit
        values[i * size + j] =
          unit === 4
            ? view.getFloat32(at, true)
            : unit === 2
              ? view.getUint16(at, true)
              : view.getUint8(at)
      }
  }
  if (a.normalized) {
    ensure(unit < 4, 'Invalid normalization')
    for (let i = 0; i < values.length; i++)
      values[i] /= unit === 1 ? 255 : 65535
  }
  ensure(values.every(Number.isFinite), 'Invalid attribute values')
  return values
}

// GLTFLoader uses accessor bounds (expanded by each axis's maximum
// displacement) for a rigid mesh, and actual weighted vertices for skinning.
function verifiedBounds(
  data: BufferAttribute,
  accessor: Glb['accessors'][number],
  compressed = false,
) {
  const box = new Box3().setFromBufferAttribute(data)
  if (accessor.min && accessor.max) {
    const tolerance =
      (compressed ? 0.001 : 1e-6) *
      Math.max(1, box.getSize(new Vector3()).length())
    for (const key of ['min', 'max'] as const) {
      const declared = new Vector3().fromArray(tuple(accessor[key], 3))
      ensure(
        declared.distanceTo(box[key]) <= tolerance,
        'Inconsistent mesh bounds',
      )
      box[key].copy(declared)
    }
    ensure(!box.isEmpty(), 'Invalid mesh bounds')
  }
  return box
}

function instances(
  doc: Glb,
  binary: Uint8Array,
  attrs: Record<string, number>,
  geometry: BufferGeometry,
  count: number,
) {
  const read = (key: string, size: number) => {
    const index = attrs[key]
    if (index === undefined) return
    ensure(
      doc.accessors[index].componentType === 5126,
      'Invalid instance attribute',
    )
    return attribute(doc, binary, index, count, size)
  }
  const positions = read('TRANSLATION', 3)
  const rotations = read('ROTATION', 4)
  const scales = read('SCALE', 3)
  ensure(positions || rotations || scales, 'Missing instance transforms')
  const mesh = new InstancedMesh(geometry, undefined, count)
  const position = new Vector3(),
    rotation = new Quaternion(),
    scale = new Vector3(1, 1, 1)
  const matrix = new Matrix4()
  for (let i = 0; i < count; i++) {
    if (positions) position.fromArray(positions, i * 3)
    if (scales) {
      scale.fromArray(scales, i * 3)
      ensure(
        scale.x > 0 && scale.y > 0 && scale.z > 0,
        'Invalid instance scale',
      )
    }
    if (rotations) {
      rotation.fromArray(rotations, i * 4)
      ensure(
        Math.abs(rotation.length() - 1) < 1e-5,
        'Invalid instance rotation',
      )
    }
    mesh.setMatrixAt(i, matrix.compose(position, rotation, scale))
  }
  return mesh
}

function triangleIndices(
  doc: Glb,
  binary: Uint8Array,
  index: number,
  compressed: boolean,
) {
  const a = doc.accessors[index]
  ensure(
    Number.isInteger(index) &&
      a.type === 'SCALAR' &&
      !a.normalized &&
      [5121, 5123, 5125].includes(a.componentType) &&
      a.count % 3 === 0,
    'Invalid triangle indices',
  )
  const values = new Uint32Array(a.count)
  if (compressed) return values
  ensure(
    a.bufferView !== undefined && !doc.bufferViews[a.bufferView].byteStride,
    'Invalid triangle buffer',
  )
  const bytes = dataView(doc, binary, a.bufferView)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const offset = a.byteOffset ?? 0
  const unit = a.componentType === 5121 ? 1 : a.componentType === 5123 ? 2 : 4
  ensure(
    Number.isSafeInteger(offset) &&
      offset >= 0 &&
      offset + a.count * unit <= bytes.length,
    'Invalid triangle range',
  )
  for (let i = 0; i < a.count; i++) {
    const at = offset + i * unit
    values[i] =
      unit === 1
        ? view.getUint8(at)
        : unit === 2
          ? view.getUint16(at, true)
          : view.getUint32(at, true)
  }
  return values
}

// Build only the scene graph and attributes used by Three's bounds sampler.
// Never instantiate lights, materials, images, URLs, or embedded scripts.
function reconstruct(
  doc: Glb,
  binary: Uint8Array,
  raycast: boolean,
  stable = false,
) {
  const bindings = stable ? jointBindings(doc) : undefined
  const scene = new Group()
  const selected = doc.scenes[doc.scene ?? 0]
  const nodes = new Map<number, Object3D>()
  const joints = new Set(doc.skins?.flatMap((s) => s.joints))
  const labels = new Map<string, number>()
  const assigned = new Set<string>()
  if (selected.name)
    labels.set(PropertyBinding.sanitizeNodeName(selected.name), 1)
  const bones: NonNullable<AnchorPivot['bones']> = {}
  function visit(i: number, parent: Object3D) {
    const def = doc.nodes[i]
    const obj = joints.has(i) ? new Bone() : new Object3D()
    nodes.set(i, obj)
    const base =
      bindings?.get(i) ??
      (def.name ? PropertyBinding.sanitizeNodeName(def.name) : '__node_' + i)
    // Duplicate wrappers and mesh labels receive the loader's suffix.
    // A joint must still be addressable unambiguously by its own label.
    const n = labels.get(base) ?? 0
    labels.set(base, n + 1)
    obj.name = n ? base + '_' + n : base
    ensure(
      identifier(base) && (!joints.has(i) || !n) && !assigned.has(obj.name),
      'Ambiguous model node',
    )
    assigned.add(obj.name)
    if (def.matrix) {
      const matrix = new Matrix4().fromArray(tuple(def.matrix, 16))
      ensure(
        !def.rotation &&
          !def.translation &&
          !def.scale &&
          matrix.elements[3] === 0 &&
          matrix.elements[7] === 0 &&
          matrix.elements[11] === 0 &&
          matrix.elements[15] === 1,
        'Invalid model transform',
      )
      obj.applyMatrix4(matrix)
    } else {
      if (def.translation) obj.position.fromArray(tuple(def.translation, 3))
      if (def.rotation) obj.quaternion.fromArray(tuple(def.rotation, 4))
      if (def.scale) obj.scale.fromArray(tuple(def.scale, 3))
    }
    ensure(
      Math.abs(obj.quaternion.length() - 1) < 1e-5 &&
        obj.scale.toArray().every((v) => v !== 0 && Number.isFinite(v)),
      'Invalid rest transform',
    )
    parent.add(obj)
    for (const child of def.children ?? []) visit(child, obj)
  }
  for (const i of selected.nodes) visit(i, scene)
  for (const i of joints) {
    ensure(Number.isInteger(i) && nodes.has(i), 'Unreachable joint')
    for (
      let obj = nodes.get(i);
      obj && obj !== scene && !bones[obj.name];
      obj = obj.parent ?? undefined
    ) {
      bones[obj.name] = {
        parent: obj.parent === scene ? null : obj.parent!.name,
        position: obj.position.toArray(),
        rotation: obj.quaternion.toArray(),
        scale: obj.scale.toArray(),
        ...(obj instanceof Bone ? {} : {nonBone: true}),
      }
    }
  }

  let total = 0,
    rayBudget = 8000000
  for (const [i, obj] of nodes) {
    const {mesh, skin, extensions, weights} = doc.nodes[i]
    const batch = extensions?.EXT_mesh_gpu_instancing
    const instanceCount = batch
      ? doc.accessors[Object.values(batch.attributes)[0]].count
      : 0
    if (mesh === undefined) continue
    if (raycast && skin !== undefined) continue
    let skeleton: Skeleton | undefined
    if (skin !== undefined) {
      const bind = doc.skins![skin]
      const count = bind.joints.length
      ensure(
        Number.isInteger(skin) && count > 0 && count <= nodes.size,
        'Invalid skin',
      )
      const matrices =
        bind.inverseBindMatrices === undefined
          ? undefined
          : attribute(doc, binary, bind.inverseBindMatrices, count, 16)
      skeleton = new Skeleton(
        bind.joints.map((j) => nodes.get(j) as Bone),
        bind.joints.map((_, j) =>
          matrices ? new Matrix4().fromArray(matrices, 16 * j) : new Matrix4(),
        ),
      )
    }
    for (const p of doc.meshes[mesh].primitives) {
      const {POSITION, JOINTS_0, WEIGHTS_0} = p.attributes
      const position = doc.accessors[POSITION]
      const count = position.count
      ensure(
        Number.isInteger(mesh) &&
          (!batch ||
            (!skeleton &&
              [4, 5, 6].includes(p.mode ?? 4) &&
              Object.values(batch.attributes).every(
                (index) =>
                  Number.isInteger(index) &&
                  doc.accessors[index].count === instanceCount,
              ))) &&
          (total += count * (1 + (p.targets?.length ?? 0)) + instanceCount) <=
            4000000,
        'Unsupported mesh',
      )
      const compressed = p.extensions?.KHR_draco_mesh_compression
      let triangles: Uint32Array | undefined
      if (raycast) {
        const refs =
          p.indices === undefined ? count : doc.accessors[p.indices].count
        rayBudget -= refs * (instanceCount || 1)
        ensure(
          (p.mode ?? 4) === 4 && refs % 3 === 0 && rayBudget >= 0,
          'Unsupported triangle mesh',
        )
        if (p.indices !== undefined)
          triangles = triangleIndices(doc, binary, p.indices, !!compressed)
        else ensure(!compressed, 'Missing compressed indices')
      }
      const decoded =
        compressed &&
        decodeAttributes(
          dataView(doc, binary, compressed.bufferView),
          count,
          compressed.attributes,
          triangles,
        )
      const geometry = new BufferGeometry()
      if (triangles) {
        ensure(
          triangles.every((index) => index < count),
          'Triangle index out of range',
        )
        geometry.setIndex(new BufferAttribute(triangles, 1))
      }
      const coordinates = new BufferAttribute(
        attribute(doc, binary, POSITION, count, 3, decoded?.get('POSITION')),
        3,
      )
      geometry.setAttribute('position', coordinates)
      if (!skeleton)
        geometry.boundingBox = verifiedBounds(
          coordinates,
          position,
          !!compressed,
        )
      const targets = p.targets ?? []
      const influence = weights ?? doc.meshes[mesh].weights
      if (influence) tuple(influence, targets.length)
      if (targets.some((t) => t.POSITION !== undefined)) {
        const displacement = new Vector3()
        geometry.morphTargetsRelative = true
        geometry.morphAttributes.position = targets.map((target) => {
          const index = target.POSITION
          if (index === undefined) return coordinates
          const delta = new BufferAttribute(
            attribute(doc, binary, index, count, 3),
            3,
          )
          const accessor = doc.accessors[index]
          const bounds = verifiedBounds(delta, accessor)
          if (accessor.min && accessor.max)
            displacement.max(bounds.max).max(bounds.min.negate())
          return delta
        })
        if (position.min && position.max)
          geometry.boundingBox?.expandByVector(displacement)
        else geometry.boundingBox = null
      }
      let surface: Mesh
      if (skeleton) {
        const indices = attribute(
          doc,
          binary,
          JOINTS_0,
          count,
          4,
          decoded?.get('JOINTS_0'),
        )
        const weights = attribute(
          doc,
          binary,
          WEIGHTS_0,
          count,
          4,
          decoded?.get('WEIGHTS_0'),
        )
        ensure(
          indices.every(
            (j) => Number.isInteger(j) && j >= 0 && j < skeleton.bones.length,
          ) && weights.every((w) => w >= 0 && w <= 1),
          'Invalid skin attributes',
        )
        geometry.setAttribute('skinIndex', new BufferAttribute(indices, 4))
        geometry.setAttribute('skinWeight', new BufferAttribute(weights, 4))
        const skinned = new SkinnedMesh(geometry)
        skinned.normalizeSkinWeights()
        skinned.bind(skeleton, new Matrix4())
        surface = skinned
      } else
        surface = batch
          ? instances(doc, binary, batch.attributes, geometry, instanceCount)
          : new Mesh(geometry)
      if (influence && surface.morphTargetInfluences)
        surface.morphTargetInfluences = influence.slice()
      if (raycast && p.material !== undefined) {
        const material = doc.materials?.[p.material]
        ensure(
          Number.isInteger(p.material) &&
            material &&
            !Array.isArray(surface.material),
          'Invalid surface material',
        )
        if (material.doubleSided === true) surface.material.side = DoubleSide
      }
      obj.add(surface)
    }
  }
  scene.updateMatrixWorld(true)
  return {scene, bones}
}

// The caller verifies the container and hierarchy via validateGlb first.
// Rebuild geometry per evaluation, retaining no mesh data across revisions.
export function anchorSurface(doc: Glb, binary: Uint8Array) {
  const {scene} = reconstruct(doc, binary, true, true)
  scene.traverse((node) => {
    const det = node.matrixWorld.determinant()
    ensure(
      Number.isFinite(det) && Math.abs(det) > 1e-12,
      'Invalid terrain transform',
    )
  })
  return scene
}

export function calibrateAnchor(
  doc: Glb,
  binary: Uint8Array,
  stable = false,
): AnchorPivot {
  const {scene, bones} = reconstruct(doc, binary, false, stable)
  const mixamo = measureMixamoCalibration(scene)
  const box = new Box3().setFromObject(scene)
  const extent = box.getSize(new Vector3())
  ensure(
    !box.isEmpty() &&
      [...box.min.toArray(), ...box.max.toArray(), ...extent.toArray()].every(
        Number.isFinite,
      ),
    'Missing model bounds',
  )
  return {
    ...(mixamo
      ? {...mixamo, modelScale: mixamo.scale}
      : {
          lift: -box.min.y,
          scale: metricScaleFactor(Math.max(extent.x, extent.y, extent.z)),
        }),
    ...(Object.keys(bones).length ? {bones} : {}),
  }
}
