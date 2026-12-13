import {
  BoxGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Raycaster,
  SkinnedMesh,
  Vector3,
} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {enableStaticMeshPicking} from './staticMeshPicking'

function cast(mesh: Mesh, near = 0, far = Infinity) {
  mesh.updateWorldMatrix(true, false)
  const origin = mesh.localToWorld(new Vector3(0.123, 0.167, 3))
  const direction = mesh
    .localToWorld(new Vector3(0.123, 0.167, 0))
    .sub(origin)
    .normalize()
  return new Raycaster(origin, direction, near, far)
    .intersectObject(mesh, false)
    .map(({distance, point, faceIndex, face, uv, normal, object}) => ({
      distance,
      point,
      faceIndex,
      face,
      uv,
      normal,
      sameObject: object === mesh,
    }))
}

test.each([true, false])(
  'matches native picking without changing shared geometry (indexed: %s)',
  (indexed) => {
    const box = new BoxGeometry(2, 2, 2, 24, 24, 24)
    const geometry = indexed ? box : box.toNonIndexed()
    const originalIndex = geometry.index?.array.slice()
    const mesh = new Mesh(geometry, new MeshBasicMaterial({side: DoubleSide}))
    const original = mesh.clone()
    const group = new Group()
    group.scale.set(1.2, 2.5, 0.65)
    group.rotation.y = 0.31
    group.add(mesh, original)
    mesh.rotation.x = original.rotation.x = 0.23
    enableStaticMeshPicking(mesh)
    expect(mesh.raycast).not.toBe(original.raycast)
    expect(cast(mesh)).toEqual(cast(original))
    expect(cast(mesh)).toHaveLength(2)
    expect(cast(mesh, 1.8, 3)).toEqual(cast(original, 1.8, 3))
    expect(cast(mesh, 0, 0.5)).toHaveLength(0)
    expect(geometry.index?.array).toEqual(originalIndex)
    expect(geometry.boundsTree).toBeUndefined()
    mesh.position.set(4, 3, 2)
    original.position.copy(mesh.position)
    expect(cast(mesh)).toEqual(cast(original))
    geometry.dispose()
  },
)

test('rejects an initial miss using the existing box before scanning the geometry', () => {
  const geometry = new PlaneGeometry(20, 1, 32, 32)
  geometry.computeBoundingBox()
  const mesh = new Mesh(geometry)
  enableStaticMeshPicking(mesh)
  const ray = new Raycaster(new Vector3(0.1, 5, 3), new Vector3(0, 0, -1))
  expect(ray.intersectObject(mesh)).toHaveLength(0)
  expect(geometry.boundingSphere).toBeNull()
  expect(cast(mesh, 0, 0.5)).toHaveLength(0)
  expect(cast(mesh)).toHaveLength(1)
})

test('changes to positions, indices and draw range invalidate the previous hit', () => {
  const geometry = new PlaneGeometry(2, 2, 32, 32)
  const mesh = new Mesh(geometry)
  enableStaticMeshPicking(mesh)
  expect(cast(mesh)).toHaveLength(1)
  const position = geometry.getAttribute('position')
  for (let i = 0; i < position.count; i++) position.setZ(i, 1)
  position.needsUpdate = true
  expect(cast(mesh)[0].distance).toBeCloseTo(2)
  geometry.setDrawRange(0, 3)
  expect(cast(mesh)).toHaveLength(0)
  geometry.setDrawRange(0, Infinity)
  expect(cast(mesh)).toHaveLength(1)
  geometry.index!.array.fill(0)
  geometry.index!.needsUpdate = true
  expect(cast(mesh)).toHaveLength(0)
})

test('honors a vertex transform installed after building the tree', () => {
  const mesh = new Mesh(new PlaneGeometry(2, 2, 32, 32))
  enableStaticMeshPicking(mesh)
  expect(cast(mesh)[0].distance).toBeCloseTo(3)
  mesh.getVertexPosition = (index, target) =>
    Mesh.prototype.getVertexPosition.call(mesh, index, target).setZ(0.5)
  expect(cast(mesh)[0].distance).toBeCloseTo(2.5)
})

test('does not replace custom, deforming, instanced, grouped-material or small mesh picking', () => {
  const geometry = new PlaneGeometry(1, 1, 32, 32)
  const morph = geometry.clone()
  morph.morphAttributes.position = [geometry.attributes.position.clone()]
  const dynamic = geometry.clone()
  const position = dynamic.getAttribute('position')
  if ('data' in position) position.data.setUsage(DynamicDrawUsage)
  else position.setUsage(DynamicDrawUsage)
  const custom = new Mesh(geometry)
  custom.raycast = custom.raycast.bind(custom)
  class NoHitsMesh extends Mesh {
    _computeIntersections() {
      return
    }
  }
  const indexed = geometry.clone()
  indexed.boundsTree = new MeshBVH(indexed)
  const objects = [
    custom,
    new NoHitsMesh(geometry),
    new Mesh(indexed),
    new SkinnedMesh(geometry),
    new Mesh(morph),
    new Mesh(dynamic),
    new InstancedMesh(geometry, new MeshBasicMaterial(), 2),
    new Mesh(geometry, [new MeshBasicMaterial()]),
    new Mesh(new BoxGeometry()),
  ]
  const methods = objects.map((mesh) => mesh.raycast)
  const root = new Group()
  root.add(...objects)
  enableStaticMeshPicking(root)
  objects.forEach((mesh, i) => expect(mesh.raycast).toBe(methods[i]))
})
