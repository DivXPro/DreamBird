import {
  Bone,
  Skeleton,
  SkinnedMesh,
  AnimationClip,
  Group,
  VectorKeyframeTrack,
  Sphere,
  Box3,
  BoxGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera,
  Ray,
  Vector3,
  PlaneGeometry,
  BufferAttribute,
  Texture,
} from 'three'
import {
  sampleAnimationSnapshot,
  compareBounds,
  resizeBounds,
  createSpatialSnapshot,
  createSpatialIndex,
  createGeometryCache,
  createSpatialQuery,
  createLayoutSolver,
  createSpatialDiagnostics,
  dependencies,
  assertFresh,
} from '../index'

const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z)
function cube(id: string, x = 0) {
  const m = new Mesh(new BoxGeometry(), new MeshBasicMaterial())
  m.userData.spatialId = id
  m.position.x = x
  return m
}
test('裸几何重复采集版本稳定，主动失效和贴图变更可追踪', () => {
  const cache = createGeometryCache()
  const m = cube('x')
  const capture = () => createSpatialSnapshot(m.geometry, {cache})
  const before = dependencies(capture())
  assertFresh(before, capture())
  m.geometry.attributes.position.setX(0, 0.4)
  cache.invalidate(m.geometry)
  expect(() => assertFresh(before, capture())).toThrow(
    expect.objectContaining({code: 'STALE_SNAPSHOT'}),
  )
  m.material.map = new Texture()
  const ref = dependencies(createSpatialSnapshot(m))
  m.material.map = new Texture()
  expect(() => assertFresh(ref, createSpatialSnapshot(m))).toThrow()
})
test('逐实例求值独立变形并共享相同姿势', () => {
  const g = new BoxGeometry()
  g.morphTargetsRelative = true
  const data = new Float32Array(g.attributes.position.count * 3)
  for (let i = 0; i < data.length; i += 3) data[i] = 2
  g.morphAttributes.position = [new BufferAttribute(data, 3)]
  const model = new Mesh(g)
  const inst = new InstancedMesh(g, new MeshBasicMaterial(), 3)
  for (const [i, weight] of [0, 1, 1].entries()) {
    model.morphTargetInfluences![0] = weight
    inst.setMorphAt(i, model)
    inst.setMatrixAt(i, new Matrix4().makeTranslation(i * 10, 0, 0))
  }
  const index = createSpatialIndex(createSpatialSnapshot(inst))
  const a = index.get(inst.uuid + '#0'),
    b = index.get(inst.uuid + '#1'),
    c = index.get(inst.uuid + '#2')
  expect([a, b, c].map((o) => o.bounds.min.x)).toEqual([-0.5, 11.5, 21.5])
  expect(b.bvh).toBe(c.bvh)
  expect(a.geometryVersion).not.toEqual(b.geometryVersion)
})
test('最近邻剪枝保留同距稳定顺序，聚合预算和中止跨对象生效', () => {
  const objects = Array.from({length: 80}, (_, i) => cube(String(i), i * 4))
  const q = createSpatialQuery(
    createSpatialIndex(createSpatialSnapshot(objects)),
  )
  expect(q.nearestObject(v(316, 0, 2), {maxTriangles: 12})?.objectId).toBe('79')
  expect(q.nearestObjects(v(314), {limit: 2}).map((o) => o.objectId)).toEqual([
    '78',
    '79',
  ])
  expect(() => q.nearestObjects(v(), {maxTriangles: 12})).toThrow(
    expect.objectContaining({code: 'BUDGET_EXCEEDED'}),
  )
  const r = new Ray(v(0, 0, 2), v(0, 0, -1))
  expect(() => q.raycastBatch([r, r], {maxTriangles: 12})).toThrow(
    expect.objectContaining({code: 'BUDGET_EXCEEDED'}),
  )
  expect(() => q.queryRadius(v(), 1, {limit: 0})).toThrow()
  expect(() => q.queryRadius(v(), 1, {signal: AbortSignal.abort()})).toThrow()
  expect(() =>
    q.nearestObject(v(), {region: new Box3(v(), v(NaN, 0, 0))}),
  ).toThrow()
})
test('大网格射线按 BVH 实际访问面扣除预算', () => {
  const plane = new PlaneGeometry(20, 20, 100, 100)
  const q = createSpatialQuery(createSpatialIndex(createSpatialSnapshot(plane)))
  expect(
    q.raycast(new Ray(v(0.03, 0.07, 1), v(0, 0, -1)), {maxTriangles: 100})
      ?.distance,
  ).toBeCloseTo(1)
})
test('布局移走待排列对象的旧位置，固定物保留，失败对象原位参与整体复核', () => {
  const first = cube('first', 10),
    second = cube('second', 0)
  const l = createLayoutSolver(
    createSpatialIndex(createSpatialSnapshot([first, second])),
  )
  const options = {
    region: new Box3(v(-0.5, -0.5, -0.5), v(1.5, 0.5, 0.5)),
    step: 1,
  }
  expect(
    l
      .solveLayout(['first', 'second'], options)
      .plans.map((o) => o.world.elements[12]),
  ).toEqual([0, 1])
  expect(
    l.solveLayout(['first', 'second'], {...options, fixed: ['second']}).plans[0]
      .world.elements[12],
  ).toBe(1)
  expect(
    l.solveLayout(['first', 'second'], {...options, maxCandidates: 1}).plans,
  ).toHaveLength(0)
  expect(l.findFreeSpace('first', {...options, maxTriangles: 1}).status).toBe(
    'BUDGET_EXCEEDED',
  )
  expect(() =>
    l.solveLayout(['first'], {...options, fixed: ['missing']}),
  ).toThrow()
})
test('诊断排除的遮挡物不计入像素，净空、穿模和支撑陷入按阈值区分', () => {
  const a = cube('a'),
    b = cube('b'),
    floor = cube('floor')
  b.position.z = 2
  floor.position.y = -0.8
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 20)
  camera.position.z = 5
  const analyze = () =>
    createSpatialDiagnostics(
      createSpatialIndex(createSpatialSnapshot([a, b, floor])),
    )
  const cameras = [
    {camera, targets: ['a'], visibility: {width: 20, height: 20}},
  ]
  expect(analyze().analyze({cameras, exclude: ['b', 'floor']}).issues).toEqual(
    [],
  )
  expect(
    analyze()
      .analyze({cameras, supports: [['a', 'floor']]})
      .issues.map((i) => i.code),
  ).toEqual(
    expect.arrayContaining(['OCCLUDED', 'INTERSECTION', 'BELOW_SURFACE']),
  )
  floor.position.y = -1.05
  expect(
    analyze()
      .analyze({clearance: 0.1})
      .issues.map((i) => i.code),
  ).toContain('CLEARANCE')
  floor.position.y = -0.999999
  expect(
    analyze().analyze({supports: [['a', 'floor']], tolerance: 1e-5}).issues,
  ).toEqual([])
})

test('旋转盒、球和轴对齐盒的实体距离、最近点、包含与收缩', () => {
  const a = cube('a'),
    b = cube('b', 3)
  a.rotation.z = Math.PI / 4
  b.rotation.z = -Math.PI / 4
  const q = createSpatialQuery(
    createSpatialIndex(createSpatialSnapshot([a, b])),
  )
  const x = q.getWorldBounds('a').obb,
    y = q.getWorldBounds('b').obb
  const result = compareBounds(x, y)
  expect(result.distance).toBeCloseTo(3 - Math.SQRT2, 12)
  expect(result.pointA.distanceTo(result.pointB)).toBeCloseTo(
    result.distance,
    12,
  )
  expect(compareBounds(y, x).distance).toBe(result.distance)
  expect(compareBounds(x, new Sphere(v(), 0.45)).contains).toBe(true)
  expect(compareBounds(new Sphere(v(), 1), y).distance).toBeCloseTo(
    2 - Math.SQRT1_2,
    12,
  )
  expect(compareBounds(resizeBounds(x, 2), y).intersects).toBe(true)
  expect(
    compareBounds(x, new Box3(v(-0.1, -0.1, -0.1), v(0.1, 0.1, 0.1))).contains,
  ).toBe(true)
  expect(() => resizeBounds(x, -0.6)).toThrow()
})

test('增量快照保留未变化实例，树中只移动变化叶且旧快照可读', () => {
  const mesh = new InstancedMesh(new BoxGeometry(), new MeshBasicMaterial(), 16)
  mesh.userData.spatialId = 'row'
  for (let i = 0; i < 16; i++)
    mesh.setMatrixAt(i, new Matrix4().makeTranslation(i * 2, 0, 0))
  const cache = createGeometryCache()
  const a = createSpatialSnapshot(mesh, {cache})
  const index = createSpatialIndex(a)
  const old = index.get('row#8'),
    unchanged = index.get('row#10')
  for (let i = 0; i < 10; i++)
    mesh.setMatrixAt(i, new Matrix4().makeTranslation(i * 2, 0, 10))
  index.update(createSpatialSnapshot(mesh, {cache, previous: index}))
  expect(index.get('row#10')).toBe(unchanged)
  expect(index.get('row#8')).not.toBe(old)
  expect(index.get('row#8').bvh).toBe(old.bvh)
  expect(() => {
    'use strict'
    old.world.elements[12] = 9
  }).toThrow()
  expect(() => {
    'use strict'
    old.bounds.max.x = 9
  }).toThrow()
  expect(Object.isFrozen(old.world.elements)).toBe(true)
  expect(Object.isFrozen(old.bounds.max)).toBe(true)
  expect(old.world.elements[12]).toBe(16)
  expect(old.bounds.max.x).toBe(16.5)
  expect(old.world.elements[14]).toBe(0)
  expect(index.search(new Box3(v(-1, -1, 9), v(32, 1, 11)))).toHaveLength(10)
  expect(index.search(new Box3(v(-1, -1, -1), v(32, 1, 1)))).toHaveLength(6)
  mesh.material = new MeshBasicMaterial({visible: false})
  index.update(createSpatialSnapshot(mesh, {cache, previous: index}))
  expect(index.get('row#10')).not.toBe(unchanged)
})

test('动画根保持外层坐标、隐藏状态和局部矩阵，失效轨道报错', () => {
  const parent = new Group(),
    root = new Group(),
    item = cube('item')
  parent.visible = false
  parent.position.x = 10
  root.matrixAutoUpdate = false
  root.matrix.makeTranslation(2, 0, 0)
  parent.add(root)
  root.add(item)
  item.name = 'item'
  const clip = (id: string) =>
    new AnimationClip('move', 1, [
      new VectorKeyframeTrack(id + '.position', [0, 1], [0, 0, 0, 4, 0, 0]),
    ])
  const snap = sampleAnimationSnapshot(root, clip('item'), 0.5)
  expect(snap.objects[0].world.elements[12]).toBe(14)
  expect(snap.nodes[0].local.elements[12]).toBe(2)
  expect(snap.objects[0].visible).toBe(false)
  expect(snap.objects[0].ancestors).toEqual([parent.uuid, root.uuid])
  expect(parent.children).toEqual([root])
  expect(() => sampleAnimationSnapshot(root, clip('missing'), 0.5)).toThrow(
    expect.objectContaining({code: 'OBJECT_NOT_FOUND'}),
  )
})
test('闭合网格包含自身和同形体，开放面不定义内部', () => {
  const a = cube('a'),
    b = cube('b'),
    plane = new Mesh(new PlaneGeometry())
  const q = createSpatialQuery(
    createSpatialIndex(createSpatialSnapshot([a, b, plane])),
  )
  expect(q.containsObject('a', 'a')).toBe(true)
  expect(q.containsObject('a', 'b')).toBe(true)
  expect(q.containsObject(plane.uuid, plane.uuid)).toBeNull()
})

test('布局按随动子树的合并尺寸取样并复核子网格、保留区和固定世界矩阵', () => {
  const root = cube('root', 10),
    part = cube('part', 2),
    other = cube('other', 20)
  root.add(part)
  const layout = () =>
    createLayoutSolver(createSpatialIndex(createSpatialSnapshot([root, other])))
  const region = new Box3(v(-0.5, -0.5, -0.5), v(2.5, 0.5, 0.5))
  const reserved = [new Box3(v(1.75, -0.25, -0.25), v(2.25, 0.25, 0.25))]
  expect(layout().findFreeSpace('root', {region, reserved}).status).toBe(
    'NO_SOLUTION',
  )
  const plan = layout().solveLayout(['root', 'other'], {region, step: 1})
  expect(plan.status).toBe('COMPLETE')
  expect(plan.plans[0].bounds.max.x).toBe(2.5)
  expect(plan.plans[1].world.elements[12]).toBe(1)
  other.position.x = 2
  expect(layout().findFreeSpace('root', {region}).status).toBe('NO_SOLUTION')
  part.matrixWorldAutoUpdate = false
  part.matrixWorld.makeTranslation(12, 0, 0)
  expect(layout().findFreeSpace('root', {region, reserved}).status).toBe(
    'FOUND',
  )
  expect(root.position.x).toBe(10)
})

test('非法骨骼引用可按对象收集，材质 alphaHash 变更使建议过期', () => {
  const g = new BoxGeometry(),
    count = g.attributes.position.count
  const skin = new BufferAttribute(new Uint16Array(count * 4), 4)
  const weights = new BufferAttribute(new Float32Array(count * 4), 4)
  for (let i = 0; i < count; i++) weights.setX(i, 1)
  skin.setX(0, 4)
  g.setAttribute('skinIndex', skin)
  g.setAttribute('skinWeight', weights)
  const actor = new SkinnedMesh(g, new MeshBasicMaterial())
  const bone = new Bone()
  actor.add(bone)
  actor.bind(new Skeleton([bone]))
  const valid = cube('valid')
  const state = createSpatialSnapshot([actor, valid], {onInvalid: 'collect'})
  expect(state.issues).toMatchObject([
    {code: 'INVALID_GEOMETRY', objectId: actor.uuid},
  ])
  expect(state.objects.map((o) => o.id)).toEqual(['valid'])
  const ref = dependencies(createSpatialSnapshot(valid))
  valid.material.alphaHash = true
  expect(() => assertFresh(ref, createSpatialSnapshot(valid))).toThrow()
})
