import {strict as assert} from 'node:assert'
import {
  InstancedMesh,
  BoxGeometry,
  MeshBasicMaterial,
  Matrix4,
  Ray,
  Vector3,
} from 'three'
import {
  createSpatialSnapshot,
  createSpatialIndex,
  createSpatialQuery,
} from '../index'
const m = new InstancedMesh(new BoxGeometry(), new MeshBasicMaterial(), 10000)
const rays = Array.from({length: m.count}, (_, i) => {
  const x = (i % 100) * 2,
    y = Math.floor(i / 100) * 2
  m.setMatrixAt(i, new Matrix4().makeTranslation(x, y, 0))
  return new Ray(new Vector3(x + 0.1, y, 4), new Vector3(0, 0, -1))
})
const index = createSpatialIndex(createSpatialSnapshot(m))
const q = createSpatialQuery(index)
for (const mode of ['vertical', 'oblique']) {
  if (mode === 'oblique')
    for (const r of rays) r.direction.set(0.04, 0.025, -1).normalize()
  const times: number[] = []
  for (let i = 0; i < 45; i++) {
    const start = performance.now()
    const hits = q.raycastBatch(rays)
    const ms = performance.now() - start
    assert.equal(hits.length, 10000)
    for (let j = 0; j < hits.length; j++) {
      const h = hits[j]!
      assert.equal(h.instanceId, j)
      assert(Math.abs(h.distance * rays[j].direction.z + 3.5) < 1e-9)
    }
    if (i >= 5) times.push(ms)
  }
  const sorted = times.slice().sort((a, b) => a - b)
  console.log(
    JSON.stringify({
      mode,
      p50: sorted[19],
      p95: sorted[37],
      times,
      peakKiB: process.resourceUsage().maxRSS,
    }),
  )
}
index.dispose()
