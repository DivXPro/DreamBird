// Compare local domain validation costs without network, rendering or persistence.
import assert from 'node:assert/strict'
import {largeMeshScene} from '../examples/playground/devEnv/gridFixture'
import {applySharedEdits} from '../packages/workbench/src/scene/collaboration/domain'
import {readScene} from '../packages/workbench/src/scene/collaboration/domainScene'

const state = largeMeshScene(71)
const original = readScene(state).objects.Box.modelingDocument
for (const count of [1, 8]) {
  const samples: number[] = []
  for (let i = -3; i < 20; i++) {
    const edits = Array.from({length: count}, (_, j) => ({
      uid: 'lamp',
      source: `target | position(${i + 4 + j}, 2, 3)`,
    }))
    const start = performance.now()
    const change = applySharedEdits(state, edits)
    const ms = performance.now() - start
    const checked = readScene(change.state)
    assert.deepEqual(checked.items.get('lamp')?.position, [i + 3 + count, 2, 3])
    assert.equal(checked.objects.Box.modelingDocument, original)
    if (i >= 0) samples.push(ms)
  }
  const sorted = samples.slice().sort((a, b) => a - b)
  console.log(
    JSON.stringify({
      count,
      triangles: 10082,
      warmup: 3,
      medianMs: (sorted[9] + sorted[10]) / 2,
      p95Ms: sorted[18],
      samples,
    }),
  )
}
