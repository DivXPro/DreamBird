import {
  Bone,
  Box3,
  BufferGeometry,
  DoubleSide,
  Float16BufferAttribute,
  Float32BufferAttribute,
  Group,
  MeshBasicMaterial,
  Raycaster,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
  Vector3,
} from 'three'
import type {Intersection} from 'three'
import {enableSkinnedMeshPicking} from './skinnedMeshPicking'

function createCharacter() {
  const geometry = new BufferGeometry()
  geometry.setAttribute(
    'position',
    new Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 0, 1, 0], 3),
  )
  geometry.setAttribute(
    'skinIndex',
    new Uint16BufferAttribute(Array(12).fill(0), 4),
  )
  geometry.setAttribute(
    'skinWeight',
    new Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4),
  )
  const mesh = new SkinnedMesh(
    geometry,
    new MeshBasicMaterial({side: DoubleSide}),
  )
  const bone = new Bone()
  mesh.add(bone)
  mesh.bind(new Skeleton([bone]))
  const character = new Group()
  character.add(mesh)
  character.updateMatrixWorld(true)
  mesh.computeBoundingSphere()
  mesh.computeBoundingBox()
  enableSkinnedMeshPicking(character)
  return {character, mesh, bone}
}

test('picks a skinned mesh after its bones move outside cached bounds', () => {
  const {character, bone} = createCharacter()
  bone.position.x = 5
  character.updateMatrixWorld(true)
  const ray = new Raycaster(new Vector3(5, 0, 3), new Vector3(0, 0, -1))
  expect(ray.intersectObject(character, true)).toHaveLength(1)
  bone.position.x = -5
  character.updateMatrixWorld(true)
  ray.ray.origin.x = -5
  expect(ray.intersectObject(character, true)).toHaveLength(1)
  ray.ray.origin.x = 5
  expect(ray.intersectObject(character, true)).toHaveLength(0)
})

test('picks a skinned mesh after the character moves', () => {
  const {character} = createCharacter()
  character.position.x = 3
  character.updateMatrixWorld(true)
  const ray = new Raycaster(new Vector3(3, 0, 3), new Vector3(0, 0, -1))
  expect(ray.intersectObject(character, true)).toHaveLength(1)
})

test('picks between separated bones with non-normalized mixed weights', () => {
  const {mesh, character, bone} = createCharacter()
  const other = new Bone()
  mesh.add(other)
  mesh.bind(new Skeleton([bone, other]))
  mesh.geometry.setAttribute(
    'skinIndex',
    new Uint16BufferAttribute([0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0], 4),
  )
  mesh.geometry.setAttribute(
    'skinWeight',
    new Float32BufferAttribute(
      [0.25, 0.25, 0, 0, 0.25, 0.25, 0, 0, 0.25, 0.25, 0, 0],
      4,
    ),
  )
  const ray = new Raycaster(new Vector3(0, 0, 3), new Vector3(0, 0, -1))
  for (const distance of [8, 20]) {
    bone.position.x = -distance
    other.position.x = distance
    character.updateMatrixWorld(true)
    expect(ray.intersectObject(mesh)[0]?.point).toEqual(new Vector3(0, 0, 0))
  }
})

function createStrip() {
  const positions: number[] = []
  const skinIndices: number[] = []
  const weights: number[] = []
  const uvs: number[] = []

  for (let i = 0; i < 220; i++) {
    const x = i * 4
    positions.push(x - 1, -1, 0, x + 1, -1, 0, x, 1, 0)
    skinIndices.push(0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0)
    weights.push(0.6, 0.4, 0, 0, 0.75, 0.25, 0, 0, 0.5, 0.5, 0, 0)
    uvs.push(0, 0, 1, 0, 0.5, 1)
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(skinIndices, 4))
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4))
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2))
  geometry.setAttribute('uv1', new Float32BufferAttribute(uvs, 2))
  geometry.computeVertexNormals()
  return geometry
}

function createRig(mesh: SkinnedMesh) {
  const torso = new Bone()
  const arm = new Bone()
  torso.add(arm)
  mesh.add(torso)
  arm.position.set(0, 1, 0)
  mesh.bind(new Skeleton([torso, arm]))
  const parent = new Group()
  parent.add(mesh)
  parent.updateMatrixWorld(true)
  return {parent, torso, arm}
}

test.each([true, false])(
  'matches native raycasting with material groups, draw range, world transforms and indexed=%s',
  (indexed) => {
    const geometry = createStrip()
    if (indexed)
      geometry.setIndex(
        Array.from({length: 660}, (_, i) => 657 - i + 2 * (i % 3)),
      )
    geometry.addGroup(96 * 3, 110 * 3, 1)
    geometry.addGroup(98 * 3, 6 * 3, 0)
    geometry.addGroup(0, 96 * 3, 0)
    geometry.setDrawRange(97 * 3, 104 * 3)
    const index = geometry.index
    const attributes = {...geometry.attributes}
    const groups = geometry.groups.map((group) => ({...group}))
    const drawRange = {...geometry.drawRange}
    const materials = [
      new MeshBasicMaterial({side: DoubleSide}),
      new MeshBasicMaterial({side: DoubleSide}),
    ]
    const native = new SkinnedMesh(geometry, materials)
    const picking = new SkinnedMesh(geometry, materials)
    const rigs = [createRig(native), createRig(picking)]
    enableSkinnedMeshPicking(picking)

    const target = new Vector3()
    const origin = new Vector3()
    const direction = new Vector3()
    const vertex = new Vector3()
    const compare = (raycaster: Raycaster, hitCount: number) => {
      const hits = raycaster.intersectObject(picking)
      const expected = raycaster.intersectObject(native)
      expect(expected).toHaveLength(hitCount)
      expect(hits).toHaveLength(hitCount)
      for (let i = 0; i < hits.length; i++) {
        expect(hits[i].object).toBe(picking)
        expect({...hits[i], object: native}).toEqual(expected[i])
      }
    }
    for (const angle of [0.12, -0.25]) {
      for (const {parent, torso, arm} of rigs) {
        parent.position.set(12, -9, 2)
        parent.rotation.set(angle, 0.45, -0.3)
        parent.scale.set(-2, 0.8, 1.1)
        torso.rotation.z = angle
        arm.position.x = 2
        arm.rotation.z = -angle * 0.4
        parent.updateMatrixWorld(true)
      }
      native.computeBoundingSphere()
      native.computeBoundingBox()
      for (const [faceIndex, hitCount] of [
        [20, 0],
        [97, 1],
        [100, 2],
        [196, 1],
      ]) {
        target.set(0, 0, 0)
        for (let i = faceIndex * 3; i < faceIndex * 3 + 3; i++) {
          const vertexIndex = index ? index.getX(i) : i
          target.add(native.getVertexPosition(vertexIndex, vertex))
        }
        target.multiplyScalar(1 / 3)
        origin.copy(target)
        origin.z += 4
        native.localToWorld(origin)
        native.localToWorld(target)
        direction.subVectors(target, origin).normalize()
        const ray = new Raycaster(origin, direction)
        compare(ray, hitCount)
        ray.far = 1
        compare(ray, 0)
      }
    }

    expect(geometry.index).toBe(index)
    expect(geometry.attributes).toEqual(attributes)
    expect(geometry.groups).toEqual(groups)
    expect(geometry.drawRange).toEqual(drawRange)
    expect(geometry.boundingBox).toBeNull()
    expect(geometry.boundingSphere).toBeNull()
  },
)

test('refreshes regional bounds after geometry and bind-pose edits', () => {
  const {mesh} = createCharacter()
  const ray = new Raycaster(new Vector3(0, 0, 3), new Vector3(0, 0, -1))
  expect(ray.intersectObject(mesh)).toHaveLength(1)
  const position = mesh.geometry.attributes.position
  for (let i = 0; i < position.count; i++)
    position.setX(i, position.getX(i) + 4)
  position.needsUpdate = true
  expect(ray.intersectObject(mesh)).toHaveLength(0)
  ray.ray.origin.x = 4
  expect(ray.intersectObject(mesh)).toHaveLength(1)
  mesh.skeleton.boneInverses[0].makeTranslation(3, 0, 0)
  mesh.bindMatrix.makeTranslation(2, 0, 0)
  ray.ray.origin.x = 9
  expect(ray.intersectObject(mesh)[0]?.point.x).toBe(9)
})

test('reads half-float skin weights in the same format as native raycasting', () => {
  const {mesh, character, bone} = createCharacter()
  const weights = new Float16BufferAttribute(new Uint16Array(12), 4)
  for (let i = 0; i < weights.count; i++) weights.setX(i, 1)
  mesh.geometry.setAttribute('skinWeight', weights)
  bone.position.x = 4
  character.updateMatrixWorld(true)
  const ray = new Raycaster(new Vector3(4, 0, 3), new Vector3(0, 0, -1))
  expect(ray.intersectObject(mesh)[0]?.point.x).toBe(4)
})

test('refreshes exact object bounds on demand after a pick in a mixed pose', () => {
  const {mesh, character, bone} = createCharacter()
  const other = new Bone()
  mesh.add(other)
  mesh.bind(new Skeleton([bone, other]))
  mesh.geometry.setAttribute(
    'skinIndex',
    new Uint16BufferAttribute([0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0], 4),
  )
  mesh.geometry.setAttribute(
    'skinWeight',
    new Float32BufferAttribute(
      [0.5, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0.5, 0.5, 0, 0],
      4,
    ),
  )
  bone.position.x = -10
  other.position.x = 14
  character.updateMatrixWorld(true)
  const ray = new Raycaster(new Vector3(2, 0, 3), new Vector3(0, 0, -1))
  expect(ray.intersectObject(mesh)).toHaveLength(1)
  expect(mesh.boundingBox).toBeNull()
  const exact = new Box3().setFromObject(mesh)
  expect(exact.min).toEqual(new Vector3(1, -1, 0))
  expect(exact.max).toEqual(new Vector3(3, 1, 0))
})

test('refreshes native bounds when only a morph influence changes', () => {
  const {mesh} = createCharacter()
  mesh.geometry.morphTargetsRelative = true
  mesh.geometry.morphAttributes.position = [
    new Float32BufferAttribute([9, 0, 0, 9, 0, 0, 9, 0, 0], 3),
  ]
  mesh.updateMorphTargets()
  const ray = new Raycaster(new Vector3(0, 0, 3), new Vector3(0, 0, -1))
  expect(ray.intersectObject(mesh)).toHaveLength(1)
  mesh.morphTargetInfluences![0] = 1
  expect(ray.intersectObject(mesh)).toHaveLength(0)
  ray.ray.origin.x = 9
  expect(ray.intersectObject(mesh)[0]?.point.x).toBe(9)
})

test('preserves custom vertex deformation and raycasting', () => {
  class CustomMesh extends SkinnedMesh {
    offset = 0

    getVertexPosition(index: number, target: Vector3) {
      super.getVertexPosition(index, target)
      target.x += this.offset
      return target
    }

    raycast(raycaster: Raycaster, intersections: Intersection[]) {
      super.raycast(raycaster, intersections)
      for (const hit of intersections) hit.distanceToRay = 42
    }
  }

  const mesh = new CustomMesh(
    createStrip(),
    new MeshBasicMaterial({side: DoubleSide}),
  )
  createRig(mesh)
  enableSkinnedMeshPicking(mesh)
  enableSkinnedMeshPicking(mesh)
  const ray = new Raycaster(new Vector3(0, 0, 3), new Vector3(0, 0, -1))
  expect(ray.intersectObject(mesh)[0]?.distanceToRay).toBe(42)
  mesh.offset = -9
  ray.ray.origin.x = -9
  expect(ray.intersectObject(mesh)[0]?.point.x).toBe(-9)
  expect(ray.intersectObject(mesh)[0]?.distanceToRay).toBe(42)
})

test('skins only candidate regions and reuses vertices within a pose', () => {
  class MeasuredPositions extends Float32BufferAttribute {
    reads = 0

    getX(index: number) {
      this.reads++
      return super.getX(index)
    }
  }
  const geometry = createStrip()
  const positions = new MeasuredPositions(geometry.attributes.position.array, 3)
  geometry.setAttribute('position', positions)
  const mesh = new SkinnedMesh(
    geometry,
    new MeshBasicMaterial({side: DoubleSide}),
  )
  const {parent, torso} = createRig(mesh)
  enableSkinnedMeshPicking(mesh)
  const ray = new Raycaster(new Vector3(400, 0, 3), new Vector3(0, 0, -1))
  expect(ray.intersectObject(mesh)).toHaveLength(1)
  positions.reads = 0
  expect(ray.intersectObject(mesh)).toHaveLength(1)
  expect(positions.reads).toBe(0)

  torso.position.x = 2
  parent.updateMatrixWorld(true)
  ray.ray.origin.x = 402
  expect(ray.intersectObject(mesh)).toHaveLength(1)
  expect(positions.reads).toBeGreaterThan(0)
  expect(positions.reads).toBeLessThan(positions.count)
})
