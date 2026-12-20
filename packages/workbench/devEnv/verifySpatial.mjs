import assert from 'node:assert/strict'
import {Mesh, BoxGeometry, Ray, Vector3} from 'three'
import {
  createSpatialSnapshot,
  createSpatialQuery,
  captureSharedSpatialSnapshot,
  createSpatialProposal,
} from '@dreamerbird/workbench/spatial'
import {createNodeSpatialPool} from '@dreamerbird/workbench/spatial/node'
import {
  describeSpatialScene,
  dispatchSpatialProposal,
} from '@dreamerbird/workbench/collaboration'
for (const fn of [
  captureSharedSpatialSnapshot,
  createSpatialProposal,
  describeSpatialScene,
  dispatchSpatialProposal,
])
  assert.equal(typeof fn, 'function')
const pool = createNodeSpatialPool(1)
try {
  const mesh = new Mesh(new BoxGeometry(2, 2, 2))
  const index = await pool.buildIndex(createSpatialSnapshot(mesh))
  try {
    const hit = createSpatialQuery(index).raycast(
      new Ray(new Vector3(0, 0, 5), new Vector3(0, 0, -1)),
    )
    assert.equal(hit?.distance, 4)
    console.log(
      import.meta.resolve('@dreamerbird/workbench/spatial'),
      hit.distance,
    )
  } finally {
    index.dispose()
    mesh.geometry.dispose()
  }
} finally {
  await pool.dispose()
}
