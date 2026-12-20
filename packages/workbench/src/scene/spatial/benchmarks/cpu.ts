import {arch, cpus, platform, release} from 'node:os'
import {strict as assert} from 'node:assert'
import {
  Box3,
  BoxGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera,
  PlaneGeometry,
  Ray,
  Vector3,
} from 'three'
import {
  createSpatialSnapshot,
  createSpatialIndex,
  createSpatialQuery,
  createGeometryCache,
  createCollisionDetector,
  createLayoutSolver,
  createCameraAnalyzer,
} from '../index'
function clock(fn: () => unknown) {
  const start = performance.now()
  fn()
  return performance.now() - start
}
function measure(count: number, fn: (i: number) => unknown) {
  const ms = Array.from({length: count}, (_, i) => clock(() => fn(i))).sort(
    (a, b) => a - b,
  )
  return {
    count,
    p50: ms[Math.ceil(count * 0.5) - 1],
    p95: ms[Math.ceil(count * 0.95) - 1],
  }
}
function scene(count: number, shared: boolean) {
  const objects: Mesh[] = []
  const instance = new InstancedMesh(
    new BoxGeometry(),
    new MeshBasicMaterial(),
    count,
  )
  if (shared) objects.push(instance)
  for (let i = 0; i < count; i++) {
    const x = (i % 100) * 2,
      y = Math.floor(i / 100) * 2
    if (shared) instance.setMatrixAt(i, new Matrix4().makeTranslation(x, y, 0))
    else {
      const m = new Mesh(new BoxGeometry())
      m.position.set(x, y, 0)
      objects.push(m)
    }
  }
  const cache = createGeometryCache(count)
  const capture = () => createSpatialSnapshot(objects, {cache})
  const start = performance.now()
  const index = createSpatialIndex(capture())
  const snapshotIndex = performance.now() - start
  const bvh = clock(() => index.objects.forEach((o) => void o.bvh))
  const q = createSpatialQuery(index)
  const rays = Array.from(
    {length: 10000},
    (_, i) =>
      new Ray(
        new Vector3(
          ((i % count) % 100) * 2 + 0.1,
          Math.floor((i % count) / 100) * 2,
          4,
        ),
        new Vector3(0, 0, -1),
      ),
  )
  const ray = measure(1000, (i) =>
    assert.equal(q.raycast(rays[i])?.distance, 3.5),
  )
  const nearest = measure(40, (i) =>
    assert.equal(q.nearestObject(rays[i].origin)?.distance, 3.5),
  )
  const batch = shared
    ? [100, 1000, 10000].map((n) => ({
        n,
        ...measure(5, () =>
          assert(
            q
              .raycastBatch(rays.slice(0, n))
              .every((hit) => hit?.distance === 3.5),
          ),
        ),
      }))
    : []
  const cacheHit = measure(5, () => index.update(capture()))
  const incremental = measure(5, () =>
    index.update(createSpatialSnapshot(objects, {cache, previous: index})),
  )
  const transform = measure(5, (i) => {
    objects[0].position.z = i + 1
    index.update(capture())
  })
  const incrementalTransform = measure(5, (i) => {
    objects[0].position.z = i + 6
    index.update(createSpatialSnapshot(objects, {cache, previous: index}))
    assert.equal(
      index.objects[0].bounds.max.z,
      shared
        ? i + 6.5
        : index.objects[0].id === objects[0].uuid
          ? i + 6.5
          : 0.5,
    )
  })
  const stats = cache.stats()
  assert.equal(stats.size, shared ? 1 : count)
  index.dispose()
  cache.dispose()
  assert.equal(cache.stats().size, 0)
  return {
    count,
    shared,
    snapshotIndex,
    bvh,
    ray,
    nearest,
    batch,
    cacheHit,
    incremental,
    transform,
    incrementalTransform,
    stats,
    afterRelease: cache.stats().size,
  }
}
function mesh(triangles: number) {
  const g = new PlaneGeometry(10, 10, 100, triangles / 200)
  assert.equal(g.index!.count / 3, triangles)
  const cache = createGeometryCache()
  const capture = () => createSpatialSnapshot(g, {cache}).objects[0]
  const t = performance.now(),
    cold = capture()
  const snapshot = performance.now() - t
  const bvh = clock(() => void cold.bvh)
  const hot = measure(20, () => assert.equal(capture().bvh, cold.bvh))
  const index = createSpatialIndex(createSpatialSnapshot(g, {cache}))
  const query = createSpatialQuery(index)
  const rays = measure(300, (i) =>
    assert.equal(
      query.raycast(
        new Ray(new Vector3((i % 9) - 4, 0.002, 1), new Vector3(0, 0, -1)),
      )?.distance,
      1,
    ),
  )
  const geometryUpdate = clock(() => {
    g.attributes.position.setZ(0, 0.1)
    g.attributes.position.needsUpdate = true
    assert.notEqual(capture().bvh, cold.bvh)
  })
  index.dispose()
  cache.dispose()
  return {triangles, snapshot, bvh, hot, rays, geometryUpdate}
}
async function main() {
  const report = {
    node: process.version,
    os: platform() + ' ' + release(),
    arch: arch(),
    cpu: cpus()[0].model,
    logical: cpus().length,
  }
  const scenes = [10, 100, 1000, 10000].map((n) => scene(n, n === 10000))
  const geometry = [10000, 100000, 1000000].map(mesh)
  const a = new Mesh(new BoxGeometry()),
    b = new Mesh(new BoxGeometry())
  a.userData.spatialId = 'a'
  b.userData.spatialId = 'b'
  b.position.x = 0.8
  const index = createSpatialIndex(createSpatialSnapshot([a, b]))
  const detect = createCollisionDetector(index)
  const collision = measure(100, () =>
    assert.equal(detect.checkCollision('a', 'b').state, 'INTERSECTING'),
  )
  const solver = createLayoutSolver(index)
  const region = new Box3(new Vector3(-4, 0, -4), new Vector3(4, 2, 4))
  const layout = measure(20, () =>
    assert.equal(
      solver.solveLayout(['a', 'b'], {region, step: 1.2, clearance: 0.1})
        .status,
      'COMPLETE',
    ),
  )
  const cam = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10)
  cam.position.z = 3
  const analyzer = createCameraAnalyzer(index)
  const visibility = measure(10, () =>
    analyzer.analyzeVisibility(cam, ['a'], {width: 128, height: 128}),
  )
  const timeline = []
  for (const frames of [24, 120, 300]) {
    const start = performance.now()
    const result = await analyzer.analyzeCameraTimeline({
      start: 0,
      end: frames - 1,
      step: 1,
      subjectIds: ['a'],
      maxSamples: frames,
      width: 32,
      height: 32,
      sample(time) {
        const camera = cam.clone()
        camera.position.x = Math.sin(time / 10)
        return {camera, index}
      },
    })
    assert.equal(result.samples, frames)
    timeline.push({frames, ms: performance.now() - start})
  }
  console.log(
    JSON.stringify(
      {
        report,
        scenes,
        geometry,
        collision,
        layout,
        visibility,
        timeline,
        peakKiB: process.resourceUsage().maxRSS,
      },
      null,
      2,
    ),
  )
}
void main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
