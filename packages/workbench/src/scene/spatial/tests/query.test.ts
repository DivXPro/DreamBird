import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {
  BoxGeometry,
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Ray,
  Raycaster,
  SphereGeometry,
  Triangle,
  Vector3,
} from 'three'
import {bindKernel} from '../../modeling/kernel'
import {modelingMesh} from '../adapters/modeling'
import {createSpatialSnapshot} from '../snapshot'
import {createSpatialIndex} from '../spatialIndex'
import {createSpatialQuery} from '../query'
test('固定种子对照独立射线及暴力遍历，包含负缩放', () => {
  let state = 42
  function random() {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    return state / 4294967296
  }
  const o = new Mesh(new SphereGeometry(1, 20, 12), new MeshBasicMaterial())
  o.material.side = DoubleSide
  o.position.set(10, 3, -1)
  o.rotation.set(0.3, -0.7, 0.5)
  o.scale.set(-3, 0.5, 2)
  o.updateMatrixWorld()
  const q = createSpatialQuery(createSpatialIndex(createSpatialSnapshot(o)))
  const g = o.geometry
  for (let i = 0; i < 60; i++) {
    const p = new Vector3(random() - 0.5, random() - 0.5, random() - 0.5)
      .normalize()
      .multiplyScalar(6)
      .add(o.position)
    const dir = o.position.clone().sub(p).normalize()
    const ref = new Raycaster(p, dir).intersectObject(o)[0]
    const hit = q.raycast(new Ray(p, dir))!
    expect(hit.distance).toBeCloseTo(ref.distance, 6)
    let min = Infinity
    const at = (j: number) =>
      new Vector3()
        .fromBufferAttribute(g.attributes.position, g.index!.getX(j))
        .applyMatrix4(o.matrixWorld)
    for (let j = 0; j < g.index!.count; j += 3) {
      const t = new Triangle(at(j), at(j + 1), at(j + 2))
      min = Math.min(min, t.closestPointToPoint(p, new Vector3()).distanceTo(p))
    }
    expect(q.distanceToSurface(o.uuid, p)).toBeCloseTo(min, 7)
  }
})
test('WASM 建模数据、同距离排序、镜像和网格间距对称性', () => {
  const wasm = readFileSync(join(__dirname, '../../modeling/kernel.wasm'))
  const evaluate = bindKernel(
    new WebAssembly.Instance(new WebAssembly.Module(wasm)),
  )
  const packet = evaluate({width: 2, height: 2, depth: 2})
  const o = modelingMesh(packet, 'b', 'solid', '3'),
    a = modelingMesh(packet, 'a', 'solid', '3')
  const c = new Mesh(new BoxGeometry(2, 2, 2))
  c.position.set(5, 1, 0)
  c.scale.x = -2
  const q = createSpatialQuery(
    createSpatialIndex(createSpatialSnapshot([o, c, a])),
  )
  const r = new Ray(new Vector3(0.2, 1, 4), new Vector3(0, 0, -1))
  expect(q.raycast(r)?.objectId).toEqual('a')
  expect(
    q.raycastBatch([r, r], {exclude: ['a']}).map((h) => h?.objectId),
  ).toEqual(['b', 'b'])
  expect(q.raycast(r, {maxDistance: 2})).toBeNull()
  expect(q.distanceBetween('a', c.uuid).distance).toBeCloseTo(2)
  expect(q.distanceBetween(c.uuid, 'a').distance).toBeCloseTo(2)
  expect(q.distanceBetween('b', 'a').distance).toBe(0)
  expect(
    q.nearestObjects(new Vector3(0, 1, 0), {limit: 2}).map((h) => h.objectId),
  ).toEqual(['a', 'b'])
  expect(q.raycast(r)?.modelingFace).toBeDefined()
})
test.each([1e-5, 1e5])('尺度 %f 下的平行射线和最近点', (scale) => {
  const m = new Mesh(new BoxGeometry(2, 2, 2))
  m.scale.setScalar(scale)
  const query = createSpatialQuery(createSpatialIndex(createSpatialSnapshot(m)))
  expect(
    query.distanceToSurface(m.uuid, new Vector3(2 * scale, 0, 0)) / scale,
  ).toBeCloseTo(1)
  expect(
    query.raycast(new Ray(new Vector3(2 * scale, 0, 0), new Vector3(0, 1, 0))),
  ).toBeNull()
})

test('批量路径与三角面直接遍历一致，含零方向分量、边界、镜像和并列', () => {
  const meshes = [
    new Mesh(new BoxGeometry()),
    new Mesh(new SphereGeometry(1, 20, 12)),
  ]
  for (const [i, m] of meshes.entries()) {
    m.material = new MeshBasicMaterial({side: DoubleSide})
    m.position.x = i * 3
    m.scale.set(-1, 1.5, 0.7)
    m.rotation.z = 0.3
    m.updateMatrixWorld()
  }
  const index = createSpatialIndex(createSpatialSnapshot(meshes))
  const q = createSpatialQuery(index)
  const rays = Array.from(
    {length: 200},
    (_, i) =>
      new Ray(
        new Vector3((i % 2) * 3 + 0.45 * Math.cos(i), 0.5 * Math.sin(i), 4),
        new Vector3(i % 3 ? 0.001 : 0, 0, -1).normalize(),
      ),
  )
  const hits = q.raycastBatch(rays)
  for (const [i, r] of rays.entries()) {
    const ref = new Raycaster(r.origin, r.direction).intersectObjects(meshes)[0]
    if (!ref) {
      expect(hits[i]).toBeNull()
      continue
    }
    expect(hits[i]?.objectId).toBe(ref.object.uuid)
    expect(hits[i]?.distance).toBeCloseTo(ref.distance, 8)
    expect(hits[i]?.uv?.distanceTo(ref.uv!)).toBeLessThan(1e-6)
  }
  const q2 = createSpatialQuery(
    createSpatialIndex(
      createSpatialSnapshot([
        new Mesh(new BoxGeometry()),
        new Mesh(new BoxGeometry()),
      ]),
    ),
  )
  const r = new Ray(new Vector3(0.5, 0.2, 1.5), new Vector3(0, 0, -1))
  expect(q2.raycastBatch([r], {maxDistance: 1})[0]).toEqual(q2.raycast(r))
})

test('非索引绘制范围和变换后的世界法线与 Three 参考一致', () => {
  const geometry = new PlaneGeometry(2, 2).toNonIndexed()
  geometry.setDrawRange(3, 3)
  const mesh = new Mesh(geometry, new MeshBasicMaterial({side: DoubleSide}))
  mesh.position.set(1.5, -0.75, 2)
  mesh.rotation.set(0.25, -0.4, 0.3)
  mesh.scale.set(-1.25, 1.75, 0.8)
  mesh.updateMatrixWorld(true)
  const q = createSpatialQuery(createSpatialIndex(createSpatialSnapshot(mesh)))
  let hits = 0,
    misses = 0
  for (const x of [-0.75, -0.25, 0.25, 0.75]) {
    const origin = new Vector3(x, 0, 2).applyMatrix4(mesh.matrixWorld)
    const direction = new Vector3(0, 0, -1).transformDirection(mesh.matrixWorld)
    const ray = new Ray(origin, direction)
    const reference = new Raycaster(ray.origin, ray.direction).intersectObject(
      mesh,
    )[0]
    const hit = q.raycast(ray)
    if (!reference) {
      expect(hit).toBeNull()
      misses++
      continue
    }
    expect(hit).not.toBeNull()
    hits++
    const referenceFace = reference.faceIndex!
    expect(hit!.distance).toBeCloseTo(reference.distance, 5)
    expect(hit!.faceIndex).toBe(referenceFace)
    expect(hit!.uv!.distanceTo(reference.uv!)).toBeLessThan(1e-6)
    const indices = [0, 1, 2].map((offset) =>
      geometry.index
        ? geometry.index.getX(referenceFace * 3 + offset)
        : referenceFace * 3 + offset,
    )
    const corners = indices.map((index) =>
      new Vector3()
        .fromBufferAttribute(geometry.attributes.position, index)
        .applyMatrix4(mesh.matrixWorld),
    )
    const normal = new Triangle(corners[0], corners[1], corners[2]).getNormal(
      new Vector3(),
    )
    expect(hit!.normal.distanceTo(normal)).toBeLessThan(1e-6)
  }
  expect(hits).toBeGreaterThan(0)
  expect(misses).toBeGreaterThan(0)
})

test('共面共享棱与交错几何输入在水密交点上保持一致', () => {
  const shared = new BufferGeometry()
  shared.setAttribute(
    'position',
    new Float32BufferAttribute(
      [0, 0, 0, 2, 0, 0, 0, 2, 0, 2, 0, 0, 2, 2, 0, 0, 2, 0],
      3,
    ),
  )
  const coplanar = new Mesh(shared, new MeshBasicMaterial({side: DoubleSide}))
  coplanar.updateMatrixWorld(true)
  const coplanarQuery = createSpatialQuery(
    createSpatialIndex(createSpatialSnapshot(coplanar)),
  )
  const edgeRay = new Ray(new Vector3(1, 1, 3), new Vector3(0, 0, -1))
  const edgeReference = new Raycaster(
    edgeRay.origin,
    edgeRay.direction,
  ).intersectObject(coplanar)[0]
  const edgeHit = coplanarQuery.raycast(edgeRay)
  expect(edgeHit).not.toBeNull()
  expect(edgeHit!.distance).toBeCloseTo(edgeReference.distance, 6)
  expect(edgeHit!.point.distanceTo(edgeReference.point)).toBeLessThan(1e-6)

  const raw = new Float32Array([0, 0, 0, 0, 0, 2, 0, 0, 1, 0, 0, 2, 0, 0, 1])
  const buffer = new InterleavedBuffer(raw, 5)
  const geometry = new BufferGeometry()
  geometry.setAttribute(
    'position',
    new InterleavedBufferAttribute(buffer, 3, 0),
  )
  geometry.setAttribute('uv', new InterleavedBufferAttribute(buffer, 2, 3))
  const interleaved = new Mesh(
    geometry,
    new MeshBasicMaterial({side: DoubleSide}),
  )
  interleaved.updateMatrixWorld(true)
  const ray = new Ray(new Vector3(0.4, 0.35, 3), new Vector3(0, 0, -1))
  const reference = new Raycaster(ray.origin, ray.direction).intersectObject(
    interleaved,
  )[0]
  const hit = createSpatialQuery(
    createSpatialIndex(createSpatialSnapshot(interleaved)),
  ).raycast(ray)
  expect(hit).not.toBeNull()
  expect(hit!.distance).toBeCloseTo(reference.distance, 6)
  expect(hit!.uv!.distanceTo(reference.uv!)).toBeLessThan(1e-6)
  expect(
    hit!.barycentric!.x + hit!.barycentric!.y + hit!.barycentric!.z,
  ).toBeCloseTo(1, 12)
})
