import {
  Box3,
  BoxGeometry,
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Ray,
  Vector3,
} from 'three'
import type {BufferGeometry as Geometry, Object3D} from 'three'
import {createCollisionDetector} from '../collision'
import {createSpatialQuery} from '../query'
import {createSpatialSnapshot} from '../snapshot'
import {createSpatialIndex} from '../spatialIndex'

function box(
  id: string,
  size: number | [number, number, number] = 1,
  geometry: Geometry = new BoxGeometry(
    ...(typeof size === 'number' ? [size, size, size] : size),
  ),
) {
  const mesh = new Mesh(geometry, new MeshBasicMaterial())
  mesh.userData.spatialId = id
  return mesh
}

function triangle(id: string, coordinates: number[]) {
  return box(
    id,
    1,
    new BufferGeometry().setAttribute(
      'position',
      new Float32BufferAttribute(coordinates, 3),
    ),
  )
}

function indexed(root: Object3D) {
  return createSpatialIndex(createSpatialSnapshot(root))
}

function boxArray(bounds: Box3) {
  return [...bounds.min.toArray(), ...bounds.max.toArray()]
}

function vertexBounds(root: Object3D, frame?: Matrix4) {
  root.updateMatrixWorld(true)
  const relative = frame?.clone().invert()
  const bounds = new Box3()
  const point = new Vector3()
  root.traverse((node) => {
    if (!(node instanceof Mesh) || node instanceof InstancedMesh) return
    const position = node.geometry.attributes.position
    const matrix = relative
      ? relative.clone().multiply(node.matrixWorld)
      : node.matrixWorld
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i).applyMatrix4(matrix)
      bounds.expandByPoint(point)
    }
  })
  return bounds
}

test('纯组、嵌套组、非均匀缩放与镜像变换的边界和包含查询一致', () => {
  const assembly = new Group()
  assembly.userData.spatialId = 'assembly'
  assembly.position.set(2, 1, 0)
  assembly.rotation.y = Math.PI / 2
  assembly.scale.set(1, 2, 0.5)
  const arm = box('arm', [2, 1, 1])
  arm.position.set(1, 0, 0)
  arm.scale.x = -1
  const pivot = new Group()
  pivot.userData.spatialId = 'pivot'
  pivot.position.set(0, 1, 0)
  pivot.rotation.x = 0.3
  const tool = box('tool', [1, 2, 1])
  tool.position.set(0, 2, 0)
  pivot.add(tool)
  assembly.add(arm, pivot)
  const root = new Group()
  root.add(assembly)
  const index = indexed(root)
  const query = createSpatialQuery(index)

  const expectedWorld = vertexBounds(assembly)
  const world = query.getWorldBounds('assembly')
  expect(world.conservative).toBe(true)
  expect(world.aabb.min.toArray()).toEqual(expectedWorld.min.toArray())
  expect(world.aabb.max.toArray()).toEqual(expectedWorld.max.toArray())

  const expectedLocal = vertexBounds(assembly, assembly.matrixWorld)
  const local = query.getBounds('assembly')
  expect(local.aabb.min.toArray()).toEqual(expectedLocal.min.toArray())
  expect(local.aabb.max.toArray()).toEqual(expectedLocal.max.toArray())

  const armCenter = new Vector3().setFromMatrixPosition(arm.matrixWorld)
  expect(query.containsPoint('assembly', armCenter)).toBe(true)
  expect(query.containsPoint('tool', armCenter)).toBe(false)
  expect(query.containsPoint('assembly', new Vector3(50, 0, 0))).toBe(false)
  expect(index.get('tool').world.elements[12]).toBeCloseTo(
    tool.matrixWorld.elements[12],
  )
})

test('组合对象的最近点、距离、包含、相交与过滤按成员稳定归并', () => {
  const rig = new Group()
  rig.userData.spatialId = 'rig'
  rig.position.x = 10
  const payload = box('payload', 2)
  const handle = box('handle', 2)
  handle.position.x = 4
  rig.add(payload, handle)
  const probe = box('probe', 2)
  const inside = box('inside', 0.5)
  inside.position.x = 10
  const span = box('span', 0.5)
  span.position.x = 12
  const toucher = box('toucher', 2)
  toucher.position.x = 16
  const root = new Group()
  root.add(rig, probe, inside, span, toucher)
  const query = createSpatialQuery(indexed(root))

  const local = query.getBounds('rig')
  expect(local.aabb.min.toArray()).toEqual([-1, -1, -1])
  expect(local.aabb.max.toArray()).toEqual([5, 1, 1])
  expect(boxArray(query.getWorldBounds('rig').aabb)).toEqual([
    9, -1, -1, 15, 1, 1,
  ])
  expect(boxArray(query.getCombinedBounds(['rig', 'probe']))).toEqual([
    -1, -1, -1, 15, 1, 1,
  ])

  expect(query.closestPoint('rig', new Vector3(6, 0, 0))).toMatchObject({
    objectId: 'rig',
    memberId: 'payload',
    distance: 3,
    point: new Vector3(9, 0, 0),
  })
  expect(query.closestPoint('rig', new Vector3(12, 0, 0))).toMatchObject({
    objectId: 'rig',
    memberId: 'handle',
    distance: 1,
    point: new Vector3(13, 0, 0),
  })
  expect(query.distanceBetween('rig', 'probe').distance).toBeCloseTo(8)
  expect(query.distanceBetween('probe', 'rig').distance).toBeCloseTo(8)
  expect(query.distanceBetween('rig', 'payload').distance).toBe(0)
  expect(query.distanceToSurface('rig', new Vector3(12, 0, 0))).toBe(1)

  expect(query.containsPoint('rig', new Vector3(10, 0, 0))).toBe(true)
  expect(query.containsPoint('rig', new Vector3(12, 0, 0))).toBe(false)
  expect(query.containsObject('rig', 'inside')).toBe(true)
  expect(query.containsObject('rig', 'span')).toBe(false)
  expect(query.containsObject('rig', 'probe')).toBe(false)
  expect(query.intersects('rig', 'probe')).toBe(false)
  expect(query.intersects('rig', 'toucher')).toBe(true)

  const ray = new Ray(new Vector3(14, 0, 5), new Vector3(0, 0, -1))
  expect(query.raycast(ray, {include: ['rig']})).toMatchObject({
    objectId: 'handle',
    distance: 4,
  })
  expect(query.raycast(ray, {exclude: ['rig']})).toBeNull()
  expect(query.nearestObject(new Vector3(14, 0, 0))).toMatchObject({
    objectId: 'handle',
  })
  expect(payload.position.toArray()).toEqual([0, 0, 0])
  expect(handle.position.toArray()).toEqual([4, 0, 0])
})

test('实例容器和复合碰撞保留请求标识与实际成员并按预算保持未知状态', () => {
  const tiles = new InstancedMesh(
    new BoxGeometry(1, 1, 1),
    new MeshBasicMaterial(),
    2,
  )
  tiles.userData.spatialId = 'tiles'
  tiles.setMatrixAt(0, new Matrix4())
  tiles.setMatrixAt(1, new Matrix4().makeTranslation(4, 0, 0))
  tiles.instanceMatrix.needsUpdate = true
  const block = box('block', 1)
  block.position.x = 0.25
  const root = new Group()
  root.add(tiles, block)
  const index = indexed(root)
  const query = createSpatialQuery(index)
  const detector = createCollisionDetector(index)

  expect(boxArray(query.getWorldBounds('tiles').aabb)).toEqual([
    -0.5, -0.5, -0.5, 4.5, 0.5, 0.5,
  ])
  expect(query.closestPoint('tiles', new Vector3(2, 0, 0))).toMatchObject({
    objectId: 'tiles',
    memberId: 'tiles#0',
    distance: 1.5,
  })
  expect(query.containsPoint('tiles', new Vector3(0, 0, 0))).toBe(true)
  expect(query.containsPoint('tiles', new Vector3(2, 0, 0))).toBe(false)

  expect(detector.checkCollision('tiles', 'block')).toMatchObject({
    a: 'tiles',
    b: 'block',
    memberA: 'tiles#0',
    state: 'INTERSECTING',
  })
  expect(detector.findOverlaps('tiles', {include: ['block']})).toMatchObject([
    {
      a: 'tiles',
      b: 'block',
      memberA: 'tiles#0',
      state: 'INTERSECTING',
    },
  ])
  expect(
    detector.findOverlaps('tiles', {
      whitelist: [['tiles', 'block']],
    }),
  ).toEqual([])
  expect(
    detector.checkCollisions([['tiles', 'block']], {
      include: ['tiles', 'block'],
    }),
  ).toMatchObject([
    {
      a: 'tiles',
      b: 'block',
      memberA: 'tiles#0',
      state: 'INTERSECTING',
    },
  ])
})

test('组合碰撞区分内部成员、白名单、净空与不可判定开放网格', () => {
  const assembly = new Group()
  assembly.userData.spatialId = 'assembly'
  const first = box('first')
  const second = box('second')
  second.position.y = 0.75
  assembly.add(first, second)
  const obstacle = box('obstacle', 0.5)
  obstacle.position.x = 0.5
  const root = new Group()
  root.add(assembly, obstacle)
  const index = indexed(root)
  const detector = createCollisionDetector(index)

  expect(detector.checkCollision('assembly', 'obstacle')).toMatchObject({
    a: 'assembly',
    b: 'obstacle',
    memberA: 'first',
    state: 'INTERSECTING',
    depth: 0.25,
  })
  expect(
    detector.findOverlaps('assembly').map(({a, b, memberA, state}) => ({
      a,
      b,
      memberA,
      state,
    })),
  ).toEqual([
    {
      a: 'assembly',
      b: 'obstacle',
      memberA: 'first',
      state: 'INTERSECTING',
    },
    {
      a: 'assembly',
      b: 'obstacle',
      memberA: 'second',
      state: 'TOUCHING',
    },
  ])
  expect(
    detector.findOverlaps('assembly', {
      whitelist: [['assembly', 'obstacle']],
    }),
  ).toEqual([])
  expect(
    detector
      .findOverlaps('assembly', {
        whitelist: [['first', 'obstacle']],
      })
      .map(({a, b, memberA, state}) => ({a, b, memberA, state})),
  ).toEqual([
    {a: 'assembly', b: 'obstacle', memberA: 'second', state: 'TOUCHING'},
  ])
  expect(
    detector
      .findOverlaps('assembly', {
        exclude: ['second'],
      })
      .map(({a, b, memberA, state}) => ({a, b, memberA, state})),
  ).toEqual([
    {a: 'assembly', b: 'obstacle', memberA: 'first', state: 'INTERSECTING'},
  ])
  expect(detector.checkClearance('assembly', 'obstacle', 0.3)).toMatchObject([
    {a: 'assembly', b: 'obstacle', memberA: 'first', state: 'INTERSECTING'},
  ])
  expect(
    detector.checkClearance('assembly', 'obstacle', 0.3, {maxTriangles: 1}),
  ).toMatchObject([{state: 'UNKNOWN', reason: 'BUDGET_EXCEEDED'}])

  const mixed = new Group()
  mixed.userData.spatialId = 'mixed'
  const far = box('far')
  far.position.x = 10
  const openA = triangle('openA', [0, 0, 0, 2, 0, 0, 0, 2, 0])
  openA.material.side = DoubleSide
  mixed.add(far, openA)
  const openB = triangle('openB', [1.9, 1.8, -1, 1.8, 1.9, 1, 1.6, 1.6, 0])
  openB.material.side = DoubleSide
  const openRoot = new Group()
  openRoot.add(mixed, openB)
  const openDetector = createCollisionDetector(indexed(openRoot))
  expect(openDetector.checkCollision('mixed', 'openB')).toMatchObject({
    a: 'mixed',
    b: 'openB',
    memberA: 'openA',
    state: 'UNKNOWN',
    reason: 'OPEN_MESH',
  })
  expect(
    openDetector.findIntersections('mixed', {include: ['openB']}),
  ).toMatchObject([
    {
      a: 'mixed',
      b: 'openB',
      memberA: 'openA',
      state: 'UNKNOWN',
    },
  ])
})

test('空组与缺失标识返回结构化错误且成员查询保持只读', () => {
  const root = new Group()
  const empty = new Group()
  empty.userData.spatialId = 'empty'
  const mesh = box('mesh')
  mesh.position.x = 3
  root.add(empty, mesh)
  const index = indexed(root)
  const query = createSpatialQuery(index)
  expect(() => query.getWorldBounds('empty')).toThrow(
    expect.objectContaining({code: 'INVALID_GEOMETRY', objectId: 'empty'}),
  )
  expect(() => query.getCombinedBounds(['empty'])).toThrow(
    expect.objectContaining({code: 'INVALID_GEOMETRY', objectId: 'empty'}),
  )
  expect(() => query.getWorldBounds('missing')).toThrow(
    expect.objectContaining({code: 'OBJECT_NOT_FOUND', objectId: 'missing'}),
  )
  expect(mesh.position.toArray()).toEqual([3, 0, 0])
  expect(index.get('mesh').world.elements[12]).toBe(3)
  index.dispose()
  expect(() => query.getWorldBounds('mesh')).toThrow(
    expect.objectContaining({code: 'DISPOSED'}),
  )
  expect(() => query.getWorldBounds('empty')).toThrow(
    expect.objectContaining({code: 'DISPOSED'}),
  )
})
