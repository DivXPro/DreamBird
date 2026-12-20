import {strict as assert} from 'node:assert'
import {BoxGeometry, ExtrudeGeometry, Mesh, Shape} from 'three'
import {
  createSpatialSnapshot,
  createSpatialIndex,
  createCollisionDetector,
} from '../index'

for (const steps of [2, 8, 24, 48, 96, 192]) {
  const outline = new Shape()
  outline.moveTo(0, 0)
  outline.lineTo(steps, 0)
  for (let i = 1; i <= steps; i++) {
    outline.lineTo(steps + 1 - i, i)
    outline.lineTo(steps - i, i)
  }
  outline.closePath()
  const stair = new Mesh(
    new ExtrudeGeometry(outline, {depth: 4, bevelEnabled: false}),
  )
  const cube = new Mesh(new BoxGeometry(0.5, 0.5, 0.5))
  cube.position.set(steps - 1 + 0.125, 1 + 0.0625, 2)
  const index = createSpatialIndex(createSpatialSnapshot([stair, cube]))
  const detector = createCollisionDetector(index)
  const samples: number[] = []
  for (let i = 0; i < 11; i++) {
    const t = performance.now()
    const result = detector.checkCollision(stair.uuid, cube.uuid, {
      globalMinimum: true,
    })
    samples.push(performance.now() - t)
    assert.equal(result.method, 'mesh-global', JSON.stringify(result))
    assert(result.separationVerified)
    assert(Math.abs(result.depth! - Math.sqrt(13) / 16) < 1e-7)
  }
  const cold = samples.shift()
  samples.sort((a, b) => a - b)
  console.log(
    JSON.stringify({
      steps,
      triangles: stair.geometry.attributes.position.count / 3,
      cold,
      p50: samples[4],
      p95: samples[9],
    }),
  )
  index.dispose()
}
