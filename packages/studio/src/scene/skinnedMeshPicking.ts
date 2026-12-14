import {
  BufferGeometry,
  Matrix4,
  Mesh,
  Ray,
  SkinnedMesh,
  Sphere,
  Vector3,
} from 'three'
import type {Box3, Intersection, Material, Object3D, Raycaster} from 'three'
import {
  buildSkinnedRegions,
  createSkinnedBounds,
  REGION_SIZE,
} from './skinnedMeshPickingBounds'

const enabled = new WeakSet<SkinnedMesh>()

function geometrySignature(mesh: SkinnedMesh) {
  const {geometry, skeleton} = mesh
  const {position, skinIndex, skinWeight} = geometry.attributes
  const attributes = [
    position,
    skinIndex,
    skinWeight,
    geometry.index,
    ...(geometry.morphAttributes.position ?? []),
  ]
  const signature: unknown[] = [
    geometry,
    skeleton.bones.length,
    geometry.morphTargetsRelative,
  ]
  for (const attribute of attributes) {
    signature.push(
      attribute,
      attribute &&
        ('data' in attribute ? attribute.data.version : attribute.version),
    )
  }
  return signature
}

function snapshotPose(mesh: SkinnedMesh) {
  let values = new Float64Array(0)

  return () => {
    const {skeleton, morphTargetInfluences} = mesh
    const size =
      (2 + skeleton.bones.length * 2) * 16 +
      (morphTargetInfluences?.length ?? 0)
    let changed = values.length !== size
    if (changed) values = new Float64Array(size)
    let offset = 0
    const record = (matrix?: Matrix4) => {
      const elements = matrix?.elements
      for (let i = 0; i < 16; i++) {
        const value = elements?.[i] ?? 0
        changed ||= values[offset] !== value
        values[offset++] = value
      }
    }
    record(mesh.bindMatrix)
    record(mesh.bindMatrixInverse)
    for (let i = 0; i < skeleton.bones.length; i++) {
      record(skeleton.bones[i]?.matrixWorld)
      record(skeleton.boneInverses[i])
    }
    for (const value of morphTargetInfluences ?? []) {
      changed ||= values[offset] !== value
      values[offset++] = value
    }
    return changed
  }
}

function createProbe(mesh: SkinnedMesh) {
  const geometry = new BufferGeometry()
  const probe = new Mesh(geometry, mesh.material)
  geometry.boundingSphere = new Sphere(new Vector3(), Infinity)
  let positions = new Float64Array(0)
  let evaluated = new Uint8Array(0)
  probe.getVertexPosition = (index, target) => {
    const offset = index * 3
    if (evaluated[index]) return target.fromArray(positions, offset)
    mesh.getVertexPosition(index, target).toArray(positions, offset)
    evaluated[index] = 1
    return target
  }

  return {
    reset() {
      evaluated.fill(0)
    },
    raycast(
      raycaster: Raycaster,
      intersections: Intersection[],
      material: Material,
      materialIndex: number,
      start: number,
      end: number,
    ) {
      const {attributes, index} = mesh.geometry
      if (evaluated.length !== attributes.position.count) {
        evaluated = new Uint8Array(attributes.position.count)
        positions = new Float64Array(attributes.position.count * 3)
      }
      geometry.attributes = attributes
      geometry.index = index
      geometry.setDrawRange(start, end - start)
      probe.material = material
      probe.matrixWorld = mesh.matrixWorld
      const first = intersections.length
      probe.raycast(raycaster, intersections)
      for (let i = first; i < intersections.length; i++) {
        const hit = intersections[i]
        hit.object = mesh
        if (hit.face) hit.face.materialIndex = materialIndex
      }
    },
  }
}

function alignedStart(start: number) {
  return start >= 0 && start % 3 === 0
}

function supportsDrawRange(mesh: SkinnedMesh) {
  const {groups, drawRange} = mesh.geometry
  const {material} = mesh
  if (!Array.isArray(material))
    return alignedStart(Math.max(0, drawRange.start))
  return groups.every(
    (group) =>
      alignedStart(Math.max(group.start, drawRange.start)) &&
      group.materialIndex !== undefined &&
      material[group.materialIndex] != null,
  )
}

function visitCandidateRanges(
  ray: Ray,
  regions: NonNullable<ReturnType<typeof buildSkinnedRegions>>,
  start: number,
  end: number,
  visit: (start: number, end: number) => void,
) {
  let candidateStart = -1
  for (let offset = start; offset < end; ) {
    const region = Math.floor(offset / REGION_SIZE)
    const next = Math.min(end, (region + 1) * REGION_SIZE)
    if (ray.intersectsBox(regions[region].posed)) {
      if (candidateStart < 0) candidateStart = offset
    } else if (candidateStart >= 0) {
      visit(candidateStart, offset)
      candidateStart = -1
    }
    offset = next
  }
  if (candidateStart >= 0) visit(candidateStart, end)
}

function raycastCandidates(
  mesh: SkinnedMesh,
  ray: Ray,
  regions: NonNullable<ReturnType<typeof buildSkinnedRegions>>,
  raycast: (
    material: Material,
    materialIndex: number,
    start: number,
    end: number,
  ) => void,
) {
  const {index, attributes, drawRange, groups} = mesh.geometry
  const count = index?.count ?? attributes.position.count
  const drawEnd = Math.min(count, drawRange.start + drawRange.count)
  if (!Array.isArray(mesh.material)) {
    const material = mesh.material
    visitCandidateRanges(
      ray,
      regions,
      Math.max(0, drawRange.start),
      drawEnd,
      (start, end) => raycast(material, 0, start, end),
    )
    return
  }

  for (const group of groups) {
    const materialIndex = group.materialIndex!
    const material = mesh.material[materialIndex]
    visitCandidateRanges(
      ray,
      regions,
      Math.max(drawRange.start, group.start),
      Math.min(drawEnd, group.start + group.count),
      (start, end) => raycast(material, materialIndex, start, end),
    )
  }
}

function installPicking(mesh: SkinnedMesh) {
  const nativeRaycast = mesh.raycast
  const poseChanged = snapshotPose(mesh)
  const bounds = createSkinnedBounds()
  const inverseWorld = new Matrix4()
  const localRay = new Ray()
  let geometry: unknown[] = []
  let regions: ReturnType<typeof buildSkinnedRegions> = null
  let hasBounds = false
  let probe: ReturnType<typeof createProbe> | undefined
  const externalBounds: {boundingBox: Box3 | null} = mesh
  let sphere = mesh.boundingSphere
  let box = mesh.boundingBox

  mesh.raycast = (raycaster, intersections) => {
    if (!mesh.skeleton || !mesh.material)
      return nativeRaycast.call(mesh, raycaster, intersections)
    const signature = geometrySignature(mesh)
    const changedGeometry =
      signature.length !== geometry.length ||
      signature.some((value, i) => value !== geometry[i])
    const changedPose = poseChanged()
    const customDeformation =
      mesh.constructor !== SkinnedMesh ||
      mesh.getVertexPosition !== SkinnedMesh.prototype.getVertexPosition ||
      mesh.applyBoneTransform !== SkinnedMesh.prototype.applyBoneTransform ||
      mesh.computeBoundingSphere !==
        SkinnedMesh.prototype.computeBoundingSphere ||
      mesh.computeBoundingBox !== SkinnedMesh.prototype.computeBoundingBox ||
      Reflect.get(mesh, '_computeIntersections') !==
        Reflect.get(SkinnedMesh.prototype, '_computeIntersections')
    const refresh = changedGeometry || changedPose
    if (refresh) {
      hasBounds = false
      probe?.reset()
    }
    if (changedGeometry) {
      geometry = signature
      regions =
        nativeRaycast === SkinnedMesh.prototype.raycast &&
        !customDeformation &&
        !mesh.geometry.morphAttributes.position?.length
          ? buildSkinnedRegions(mesh)
          : null
    }

    if (regions && !customDeformation && supportsDrawRange(mesh)) {
      const newBounds = !hasBounds && bounds.update(mesh, regions)
      hasBounds ||= newBounds
      if (hasBounds) {
        if (newBounds) externalBounds.boundingBox = null
        if (newBounds || sphere !== mesh.boundingSphere) {
          sphere = mesh.boundingSphere = bounds.all.getBoundingSphere(
            mesh.boundingSphere ?? new Sphere(),
          )
        }
        box = mesh.boundingBox
        localRay
          .copy(raycaster.ray)
          .applyMatrix4(inverseWorld.copy(mesh.matrixWorld).invert())
        if (bounds.all.isEmpty() || !localRay.intersectsBox(bounds.all)) return

        raycastCandidates(
          mesh,
          localRay,
          regions,
          (material, materialIndex, start, end) => {
            probe ??= createProbe(mesh)
            probe.raycast(
              raycaster,
              intersections,
              material,
              materialIndex,
              start,
              end,
            )
          },
        )
        return
      }
    }

    if (
      refresh ||
      customDeformation ||
      sphere !== mesh.boundingSphere ||
      box !== mesh.boundingBox
    ) {
      mesh.computeBoundingSphere()
      if (mesh.boundingBox) mesh.computeBoundingBox()
      sphere = mesh.boundingSphere
      box = mesh.boundingBox
    }
    return nativeRaycast.call(mesh, raycaster, intersections)
  }
}

export function enableSkinnedMeshPicking(root: Object3D): void {
  root.traverse((object) => {
    const mesh = object as SkinnedMesh
    if (!mesh.isSkinnedMesh || enabled.has(mesh)) return
    enabled.add(mesh)
    installPicking(mesh)
  })
}
