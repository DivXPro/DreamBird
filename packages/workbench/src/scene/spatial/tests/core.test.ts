import {
  BoxGeometry,
  Box3,
  BufferAttribute,
  BufferGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Ray,
  Vector3,
} from 'three'
import {createSpatialSnapshot, dependencies, assertFresh} from '../snapshot'
import {createGeometryCache} from '../cache'
import {createSpatialIndex, buildSpatialIndex} from '../spatialIndex'
import {compareBounds, resizeBounds} from '../bounds'
import {createSpatialQuery} from '../query'

function box(id: string) {
  const o = new Mesh(new BoxGeometry(2, 2, 2))
  o.userData.spatialId = id
  return o
}
test('层级剪切、镜像、不可变来源与间接索引', () => {
  const root = new Group(),
    o = box('a')
  root.scale.set(-2, 1, 3)
  root.position.x = 4
  o.rotation.y = 0.4
  root.add(o)
  const original = o.geometry.index!.array.slice()
  const index = createSpatialIndex(createSpatialSnapshot(root))
  const q = createSpatialQuery(index)
  expect(q.getWorldBounds('a').conservative).toBe(true)
  expect(q.getBounds('a').aabb.min.toArray()).toEqual([-1, -1, -1])
  expect(q.containsPoint('a', new Vector3(4, 0, 0))).toBe(true)
  const hit = q.raycast(new Ray(new Vector3(4, 0, 0), new Vector3(0, 1, 0)))!
  expect(hit.distance).toBeCloseTo(1)
  expect(hit.barycentric!.toArray().reduce((a, b) => a + b)).toBeCloseTo(1)
  expect(hit.uv).toBeDefined()
  expect(o.geometry.index!.array).toEqual(original)
  expect(root.matrixWorld.elements).toEqual(new Matrix4().elements)
  expect(
    q.queryRadius(new Vector3(4, 0, 0), 1, {ancestor: root.uuid}),
  ).toHaveLength(1)
  expect(q.queryBox(index.get('a').bounds, {exclude: ['a']})).toHaveLength(0)
  expect(
    compareBounds(
      index.get('a').bounds,
      resizeBounds(index.get('a').bounds, -0.1),
    ).contains,
  ).toBe(true)
})
test('共享实例、变换增量更新、拓扑失效和释放', async () => {
  const g = new BoxGeometry(),
    m = new InstancedMesh(g, new MeshBasicMaterial(), 2)
  m.userData.spatialId = 'chairs'
  m.setMatrixAt(1, new Matrix4().makeTranslation(3, 0, 0))
  const cache = createGeometryCache(1)
  const next = () => createSpatialSnapshot(m, {cache})
  const s = next(),
    index = await buildSpatialIndex(s),
    tree = index.objects[0].bvh
  expect(index.objects[1].bvh).toBe(tree)
  m.position.x = 10
  index.update(next())
  expect(index.get('chairs#0').bvh).toBe(tree)
  expect(
    index.search(new Box3(new Vector3(12, -1, -1), new Vector3(14, 1, 1)))[0]
      .id,
  ).toBe('chairs#1')
  expect(() => assertFresh(dependencies(s), index)).toThrow()
  g.index!.needsUpdate = true
  index.update(next())
  expect(index.objects[0].bvh).not.toBe(tree)
  index.dispose()
  cache.dispose()
  expect(() => index.get('chairs#0')).toThrow()
  expect(next).toThrow()
  await expect(
    buildSpatialIndex(s, {signal: AbortSignal.abort()}),
  ).rejects.toMatchObject({code: 'ABORTED'})
  await expect(buildSpatialIndex(s, {timeoutMs: 0})).rejects.toMatchObject({
    code: 'BUDGET_EXCEEDED',
  })
})
test('非法输入、重复标识和无效几何', () => {
  const a = box('a'),
    b = box('a')
  expect(() => createSpatialSnapshot([a, b])).toThrow()
  a.scale.x = 0
  expect(() => createSpatialSnapshot(a)).toThrow()
  expect(() => createSpatialSnapshot(new BufferGeometry())).toThrow()
  b.geometry.index!.setX(0, 99999)
  expect(() => createSpatialSnapshot(b)).toThrow()
  const g = new BufferGeometry().setAttribute(
    'position',
    new BufferAttribute(new Float32Array(9), 3),
  )
  expect(() => createSpatialSnapshot(g)).toThrow()
  g.attributes.position.setX(0, Infinity)
  expect(() => createSpatialSnapshot(g)).toThrow()
  const root = new Group()
  root.add(box('cycle'))
  root.parent = root
  expect(() => createSpatialSnapshot(root)).toThrow()
})

test('组边界、外部父级可见性和材质版本', () => {
  const group = new Group(),
    child = box('mesh')
  group.userData.spatialId = 'group'
  group.add(child)
  const snapshot = createSpatialSnapshot(group)
  expect(snapshot.nodes[0].id).toBe('group')
  const q = createSpatialQuery(createSpatialIndex(snapshot))
  expect(q.getCombinedBounds(['group']).max.toArray()).toEqual([1, 1, 1])
  const material = Array.isArray(child.material)
    ? child.material[0]
    : child.material
  material.opacity = 0.4
  expect(() =>
    assertFresh(dependencies(snapshot), createSpatialSnapshot(group)),
  ).toThrow()
  group.visible = false
  expect(createSpatialSnapshot(child).objects[0].visible).toBe(false)
})
