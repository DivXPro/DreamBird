import {createNodeSpatialPool} from '../node'
import {execFile} from 'node:child_process'
import {mkdtemp, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {build} from 'esbuild'
import {
  OrthographicCamera,
  InstancedMesh,
  Matrix4,
  DataTexture,
  Ray,
  BoxGeometry,
  Mesh,
  PlaneGeometry,
  Vector3,
  MeshBasicMaterial,
} from 'three'
import {
  createSpatialSnapshot,
  createCameraAnalyzer,
  createGeometryCache,
  createSpatialQuery,
  createSpatialIndex,
  assertFresh,
  dependencies,
  scopedBudget,
  budget,
  chargeCandidates,
  chargeBytes,
  createMemoryTracker,
  observeMemory,
} from '../index'
import {treeFor, indexed, releaseBvhBuffers} from '../cache'
const limit = expect.objectContaining({code: 'BUDGET_EXCEEDED'})
test('复合操作跨展开共享预算，多个独立调用互相隔离', () => {
  const plain = {maxTriangles: 4, maxCandidates: 2, maxBytes: 64}
  const scope = scopedBudget(plain)
  budget({...scope})(2)
  budget(scopedBudget({...scope}))(2)
  expect(() => budget(scope)(1)).toThrow(limit)
  expect(() => budget(plain)(4)).not.toThrow()
  const other = scopedBudget(plain)
  chargeBytes(other, 40)
  expect(() => chargeBytes({...other}, 25)).toThrow(limit)
  const third = scopedBudget(plain)
  chargeCandidates(third, 2)
  expect(() => chargeCandidates(third, 1)).toThrow(limit)
  expect(() => scopedBudget({maxBytes: NaN})).toThrow()
})
test('快照独立保护共享顶点、索引、材质、骨骼映射和 BVH', () => {
  const mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial())
  const cache = createGeometryCache()
  const snap = createSpatialSnapshot(mesh, {cache})
  const o = snap.objects[0]
  const before = o.geometry.attributes.position.getX(0)
  const first = o.geometry.index!.getX(0)
  Reflect.set(o.geometry.attributes.position.array, 0, 500)
  Reflect.set(o.geometry.index!.array, 0, 41)
  Reflect.set(o.materials[0], 'opacity', 0)
  Reflect.set(o.bvh.geometry.attributes.position.array, 0, 1000)
  expect(() =>
    (o.bones as Map<string, Vector3>).set('attack', new Vector3()),
  ).toThrow()
  expect(o.bones.size).toBe(0)
  expect(o.geometry.attributes.position.getX(0)).toBe(before)
  expect(o.geometry.index!.getX(0)).toBe(first)
  expect(o.materials[0].opacity).toBe(1)
  const next = createSpatialSnapshot(mesh, {cache})
  expect(next.objects[0].geometry).toBe(o.geometry)
  expect(
    createSpatialQuery(createSpatialIndex(next)).distanceToSurface(
      mesh.uuid,
      new Vector3(3, 0, 0),
    ),
  ).toBeCloseTo(2.5)
})
test('捕获前拦截过大几何和内存请求', () => {
  const g = new PlaneGeometry(10, 10, 100, 100)
  expect(() => createSpatialSnapshot(g, {maxBytes: 4096})).toThrow(limit)
  expect(() => createSpatialSnapshot(g, {maxTriangles: 19999})).toThrow(limit)
})

test('字节淘汰、BVH 延迟计费、快照持有和释放', () => {
  const cache = createGeometryCache(10, 1024)
  const obj = createSpatialSnapshot(new BoxGeometry(), {cache}).objects[0]
  expect(cache.stats().bytes).toBeGreaterThan(0)
  void obj.bvh
  expect(cache.stats().bytes).toBeLessThanOrEqual(1024)
  createSpatialSnapshot(new PlaneGeometry(2, 2, 20, 20), {cache})
  expect(cache.stats().evictions).toBeGreaterThan(0)
  cache.dispose()
  expect(cache.stats().bytes).toBe(0)
  expect(obj.bvh.getBoundingBox(obj.bounds.clone()).max.x).toBeCloseTo(0.5)
})
test('局部更新 BVH 保留旧姿势，并与独立重建结果一致', () => {
  const g = new PlaneGeometry(8, 8, 32, 32)
  const cache = createGeometryCache()
  const cast = (
    q: ReturnType<typeof createSpatialQuery>,
    x: number,
    y: number,
  ) => q.raycast(new Ray(new Vector3(x, y, 5), new Vector3(0, 0, -1)))!.distance
  const first = createSpatialSnapshot(g, {cache})
  const old = createSpatialQuery(createSpatialIndex(first))
  expect(cast(old, 0, 0)).toBe(5)
  g.attributes.position.setZ(544, 2)
  g.attributes.position.needsUpdate = true
  const next = createSpatialSnapshot(g, {cache})
  expect(() => assertFresh(dependencies(first), next)).toThrow()
  const refit = createSpatialQuery(createSpatialIndex(next))
  const rebuilt = createSpatialQuery(
    createSpatialIndex(createSpatialSnapshot(g)),
  )
  expect(cache.stats().refits).toBe(1)
  for (let i = 0; i < 20; i++)
    expect(cast(refit, i / 110, i / 210)).toBeCloseTo(
      cast(rebuilt, i / 110, i / 210),
      10,
    )
  expect(cast(refit, 0, 0)).toBe(3)
  expect(cast(old, 0, 0)).toBe(5)
  g.index!.setX(0, 2)
  g.index!.needsUpdate = true
  createSpatialSnapshot(g, {cache})
  expect(cache.stats().refits).toBe(1)
})
test('Node Worker 池复用、排队取消、运行中取消、超时及释放', async () => {
  const pool = createNodeSpatialPool(1, 2)
  const capture = () => createSpatialSnapshot(new PlaneGeometry(4, 4, 12, 12))
  try {
    for (let i = 0; i < 2; i++) {
      const index = await pool.buildIndex(capture())
      const hit = createSpatialQuery(index).raycast(
        new Ray(new Vector3(0, 0, 4), new Vector3(0, 0, -1)),
      )
      expect(hit?.distance).toBe(4)
      index.dispose()
    }
    expect(pool.stats()).toMatchObject({started: 1, completed: 2})
    const controller = new AbortController(),
      queued = new AbortController()
    const running = pool.buildIndex(capture(), {signal: controller.signal})
    const pending = pool.buildIndex(capture(), {signal: queued.signal})
    expect(pool.stats()).toMatchObject({running: 1, queued: 1})
    queued.abort()
    controller.abort()
    await Promise.all(
      [running, pending].map((p) =>
        expect(p).rejects.toMatchObject({code: 'ABORTED'}),
      ),
    )
    await expect(
      pool.buildIndex(capture(), {timeoutMs: 1}),
    ).rejects.toMatchObject({code: 'BUDGET_EXCEEDED'})
    const index = await pool.buildIndex(capture())
    index.dispose()
    const last = pool.buildIndex(capture())
    const check = expect(last).rejects.toMatchObject({code: 'DISPOSED'})
    await pool.dispose()
    await check
    await expect(pool.buildIndex(capture())).rejects.toMatchObject({
      code: 'DISPOSED',
    })
    expect(pool.stats()).toMatchObject({
      workers: 0,
      running: 0,
      queued: 0,
      stopping: 0,
    })
  } finally {
    await pool.dispose()
  }
}, 20000)

test('独立加载的同修订资源可复核，切换资源、场景或修订会失效', () => {
  const capture = (
    geometryRevision = 'g1',
    sceneId = 'stage',
    materialRevision = 'm1',
  ) =>
    createSpatialSnapshot(new Mesh(new BoxGeometry()), {
      sceneVersion: '7',
      id: () => 'desk',
      authority: {
        sceneId,
        resource: () => ({id: 'deskAsset', geometryRevision, materialRevision}),
      },
    })
  const ref = JSON.parse(JSON.stringify(dependencies(capture())))
  assertFresh(ref, createSpatialIndex(capture()))
  for (const s of [
    capture('g2'),
    capture('g1', 'loft'),
    capture('g1', 'stage', 'm2'),
  ])
    expect(() => assertFresh(ref, s)).toThrow(
      expect.objectContaining({code: 'STALE_SNAPSHOT'}),
    )
  expect(() => capture('')).toThrow()
})
test('Alpha Test 纹理数据与矩阵隔离，不修改宿主纹理版本', () => {
  const map = new DataTexture(new Uint8Array([1, 2, 3, 4]), 1, 1)
  const version = map.source.version
  const m = new Mesh(
    new BoxGeometry(),
    new MeshBasicMaterial({map, alphaTest: 0.5}),
  )
  const snapshot = createSpatialSnapshot(m)
  const mat = snapshot.objects[0].materials[0] as MeshBasicMaterial
  const exposed = mat.map! as DataTexture
  exposed.offset.x = 0.5
  exposed.image.data![0] = 9
  expect(map.image.data![0]).toBe(1)
  expect(map.offset.x).toBe(0)
  expect(map.source.version).toBe(version)
  map.image.data![0] = 7
  expect((mat.map! as DataTexture).image.data![0]).toBe(1)
  expect(mat.map!.offset.x).toBe(0)
})

test('惰性索引在分配前检查累计字节，外部遍历不能破坏包围盒', () => {
  const mesh = new Mesh(new BoxGeometry())
  const index = createSpatialIndex(createSpatialSnapshot(mesh))
  const q = createSpatialQuery(index)
  const ray = new Ray(new Vector3(0, 0, 3), new Vector3(0, 0, -1))
  expect(() => q.raycast(ray, {maxBytes: 815})).toThrow(limit)
  expect(() => q.closestPoint(mesh.uuid, new Vector3(), {maxBytes: 1})).toThrow(
    limit,
  )
  expect(q.raycast(ray, {maxBytes: 816})?.distance).toBe(2.5)
  expect(q.raycast(ray, {maxBytes: 1})?.distance).toBe(2.5)
  index.visit(
    (box) => {
      expect(Reflect.set(box.min, 'x', 10)).toBe(false)
      return true
    },
    () => {},
  )
  expect(q.raycast(ray)?.distance).toBe(2.5)
})

test('Node Worker 保留局部绘制范围及原始面编号', async () => {
  const pool = createNodeSpatialPool(2)
  try {
    await Promise.all(
      [true, false].map(async (indexed) => {
        const g = indexed
          ? new PlaneGeometry(2, 2)
          : new PlaneGeometry(2, 2).toNonIndexed()
        g.setDrawRange(3, 3)
        const index = await pool.buildIndex(createSpatialSnapshot(g))
        const cast = (x: number) =>
          createSpatialQuery(index).raycast(
            new Ray(new Vector3(x, 0, 2), new Vector3(0, 0, -1)),
          )
        expect(cast(0.5)?.faceIndex).toBe(1)
        expect(cast(-0.5)).toBeNull()
        index.dispose()
      }),
    )
  } finally {
    await pool.dispose()
  }
})

test('内存遥测区分基线、当前值与峰值，并计入 ArrayBuffer 分配', () => {
  const observed = observeMemory()
  expect(observed.status).toBe('available')
  if (observed.status !== 'available') return
  expect(observed.source).toBe('node-process')
  expect(observed.heapUsed).toBeGreaterThan(0)
  expect(observed.arrayBuffers).not.toBeNull()
  const tracker = createMemoryTracker()
  const baseline = tracker.reset()
  expect(baseline.status).toBe('available')
  if (baseline.status !== 'available') return
  const bytes = 1024 * 1024 * 8
  const payload = new Float64Array(bytes / Float64Array.BYTES_PER_ELEMENT)
  payload.fill(1)
  const current = tracker.sample()
  expect(current.status).toBe('available')
  const snapshot = tracker.snapshot()
  expect(snapshot.status).toBe('available')
  if (snapshot.status !== 'available') return
  expect(snapshot.samples).toBeGreaterThanOrEqual(2)
  expect(snapshot.current).toBe(current)
  expect(snapshot.baseline.arrayBuffers).toBe(baseline.arrayBuffers)
  expect(snapshot.peak.arrayBuffers!).toBeGreaterThanOrEqual(
    baseline.arrayBuffers! + bytes,
  )
  expect(snapshot.delta.arrayBuffers!).toBeGreaterThanOrEqual(bytes)
  expect(snapshot.delta.heapUsed).toBeGreaterThanOrEqual(0)
  expect(payload.byteLength).toBe(bytes)
  tracker.reset()
  const reset = tracker.snapshot()
  expect(reset.status).toBe('available')
  if (reset.status === 'available') expect(reset.samples).toBe(1)
})

test('释放空间索引后 BVH 哨兵复位不破坏已持有查询', () => {
  const mesh = new Mesh(new BoxGeometry())
  const cache = createGeometryCache()
  const snapshot = createSpatialSnapshot(mesh, {cache})
  const index = createSpatialIndex(snapshot)
  const ray = new Ray(new Vector3(0, 0, 3), new Vector3(0, 0, -1))
  expect(createSpatialQuery(index).raycast(ray)?.distance).toBeCloseTo(2.5)
  index.dispose()
  releaseBvhBuffers()
  expect(
    createSpatialQuery(createSpatialIndex(snapshot)).raycast(ray)?.distance,
  ).toBeCloseTo(2.5)
  cache.dispose()
})

test('子进程回收后 three-mesh-bvh 根缓冲复位释放 ArrayBuffer', async () => {
  const source = `
    import {BufferGeometry, BufferAttribute, PlaneGeometry, Mesh, Ray, Vector3} from 'three'
    import {MeshBVH} from 'three-mesh-bvh'
    import {createSpatialSnapshot, createSpatialIndex, createSpatialQuery} from '../index'
    import {treeFor,indexed,releaseBvhBuffers} from '../cache'
    const collect = () => { globalThis.gc?.(); globalThis.gc?.(); globalThis.gc?.() }
    collect()
    const baseline = process.memoryUsage().arrayBuffers
    function rawWorkload() {
      const count = 100000
      const positions = new Float32Array(count * 9)
      for (let i = 0; i < count; i++) {
        const x = i % 100, z = (i / 100) | 0
        positions.set([x, 0, z, x + 1, 0, z, x, 0, z + 1], i * 9)
      }
      const indices = new Uint32Array(count * 3)
      for (let i = 0; i < count * 3; i++) indices[i] = i
      const geometry = new BufferGeometry()
      geometry.setAttribute('position', new BufferAttribute(positions, 3))
      geometry.setIndex(new BufferAttribute(indices, 1))
      let tree = new MeshBVH(geometry, {indirect: true, setBoundingBox: false})
      MeshBVH.serialize(tree, {cloneBuffers: false})
      tree = undefined
    }
    rawWorkload()
    collect()
    const rawRetained = process.memoryUsage().arrayBuffers - baseline
    releaseBvhBuffers()
    collect()
    const afterReset = process.memoryUsage().arrayBuffers
    function cancelledBuild() {
      const {geometry} = createSpatialSnapshot(new PlaneGeometry(10,10,100,500)).objects[0]
      const controller = new AbortController()
      try {
        treeFor(geometry, (cost, bytes) => {
          controller.signal.throwIfAborted()
          if(bytes) controller.abort()
        })
        throw new Error('expected cancellation')
      } catch(error) {
        if(error.name !== 'AbortError' || indexed(geometry)) throw error
      }
    }
    cancelledBuild()
    collect()
    const cancelledRetained = process.memoryUsage().arrayBuffers - afterReset
    function spatialWorkload() {
      const mesh = new Mesh(new PlaneGeometry(10, 10, 100, 500))
      const index = createSpatialIndex(createSpatialSnapshot(mesh))
      const query = createSpatialQuery(index)
      query.raycast(new Ray(new Vector3(0, 0, 3), new Vector3(0, 0, -1)))
      index.dispose()
    }
    spatialWorkload()
    collect()
    const spatialRetained = process.memoryUsage().arrayBuffers - afterReset
    console.log(JSON.stringify({rawRetained, afterReset: afterReset - baseline, cancelledRetained, spatialRetained}))
  `
  const bundled = await build({
    stdin: {contents: source, resolveDir: __dirname, loader: 'ts'},
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    write: false,
    logLevel: 'silent',
  })
  const directory = await mkdtemp(join(tmpdir(), 'db01-bvh-reset-'))
  const file = join(directory, 'probe.mjs')
  try {
    await writeFile(file, bundled.outputFiles[0].contents)
    const stdout = await new Promise<string>((resolve, reject) => {
      execFile(
        process.execPath,
        ['--expose-gc', file],
        {timeout: 60000, maxBuffer: 1024 * 1024},
        (error, output, stderr) => {
          if (error) reject(new Error(error.message + '\n' + stderr))
          else resolve(output)
        },
      )
    })
    const result = JSON.parse(stdout.trim()) as {
      rawRetained: number
      afterReset: number
      cancelledRetained: number
      spatialRetained: number
    }
    expect(result.rawRetained).toBeGreaterThan(500000)
    expect(result.rawRetained - result.afterReset).toBeGreaterThan(500000)
    expect(result.cancelledRetained).toBeLessThan(200000)
    expect(result.spatialRetained).toBeLessThan(200000)
  } finally {
    await rm(directory, {recursive: true, force: true})
  }
}, 90000)

test('单实例矩阵直接更新、容器整体移动与旧实例保持独立', () => {
  const group = new InstancedMesh(new BoxGeometry(), new MeshBasicMaterial(), 4)
  const cache = createGeometryCache()
  for (let i = 0; i < 4; i++)
    group.setMatrixAt(i, new Matrix4().makeTranslation(i * 2, 0, 0))
  const first = createSpatialSnapshot(group, {cache})
  group.setMatrixAt(1, new Matrix4().makeTranslation(5, 2, 3))
  const next = createSpatialSnapshot(group, {cache, previous: first})
  expect(next.objects[0]).toBe(first.objects[0])
  expect(next.objects[1].world.elements.slice(12, 15)).toEqual([5, 2, 3])
  expect(first.objects[1].local.elements.slice(12, 15)).toEqual([2, 0, 0])
  group.position.x = 9
  const last = createSpatialSnapshot(group, {cache, previous: next})
  expect(last.objects.map((o) => o.world.elements[12])).toEqual([9, 14, 13, 15])
  expect(last.objects[2].local).toBe(first.objects[2].local)
})

test('批量射线结果槽与实例记录在分配前拒绝超预算请求', () => {
  const m = new InstancedMesh(new BoxGeometry(), new MeshBasicMaterial(), 10000)
  expect(() => createSpatialSnapshot(m, {maxBytes: 79999})).toThrow(limit)
  const q = createSpatialQuery(
    createSpatialIndex(createSpatialSnapshot(new BoxGeometry())),
  )
  const ray = new Ray(new Vector3(3, 0, 3), new Vector3(0, 0, -1))
  expect(() => q.raycastBatch([ray, ray], {maxBytes: 15})).toThrow(limit)
  expect(q.raycastBatch([ray, ray], {maxBytes: 16})).toEqual([null, null])
})

test('批量求交按命中计费，纹理遮罩超预算在解码前中止', () => {
  const map = new DataTexture(new Uint8Array(128 * 128 * 4).fill(255), 128, 128)
  const mesh = new Mesh(
    new PlaneGeometry(2, 2),
    new MeshBasicMaterial({map, alphaTest: 0.5}),
  )
  const index = createSpatialIndex(createSpatialSnapshot(mesh))
  const q = createSpatialQuery(index)
  const ray = new Ray(new Vector3(0.2, 0.1, 2), new Vector3(0, 0, -1))
  expect(() => q.raycastBatch([ray], {maxBytes: 256})).toThrow(limit)
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10)
  camera.position.z = 2
  const a = createCameraAnalyzer(index)
  expect(() =>
    a.analyzeVisibility(camera, [mesh.uuid], {
      width: 8,
      height: 8,
      maxBytes: 65536,
    }),
  ).toThrow(limit)
  expect(
    a.analyzeVisibility(camera, [mesh.uuid], {width: 8, height: 8}).subjects[0]
      .visiblePixels,
  ).toBe(64)
})

test('建树后取消不会安装未完成的索引，原快照可重试', () => {
  const o = createSpatialSnapshot(new PlaneGeometry(10, 10, 100, 100))
    .objects[0]
  const controller = new AbortController()
  const tick = budget({signal: controller.signal})
  expect(() =>
    treeFor(o.geometry, (cost, bytes) => {
      tick(cost, bytes)
      if (bytes) controller.abort()
    }),
  ).toThrow(expect.objectContaining({code: 'ABORTED'}))
  expect(indexed(o.geometry)).toBe(false)
  expect(o.bvh).toBeDefined()
})
