import {expect, test} from '@playwright/test'
import type * as Three from 'three'
import type * as Picking from '@dreamerbird/workbench/scene/staticMeshPicking'
import type * as Index from '@dreamerbird/workbench/scene/staticMeshIndex'

declare global {
  interface Window {
    picking: Pick<
      typeof Three,
      'Mesh' | 'PlaneGeometry' | 'Raycaster' | 'Vector3'
    > &
      typeof Picking &
      typeof Index
  }
}

test('large meshes remain pickable during worker builds and discard stale indices', async ({
  page,
}) => {
  const workers: string[] = []
  page.on('worker', (worker) => workers.push(worker.url()))
  await page.goto('/src/testFixtures/meshPicking.html')
  const result = await page.evaluate(async () => {
    const {
      Mesh,
      PlaneGeometry,
      Raycaster,
      Vector3,
      meshIndex,
      hasMeshIndex,
      enableStaticMeshPicking,
      prepareStaticMeshPicking,
    } = window.picking
    const geometry = new PlaneGeometry(4, 4, 200, 200)
    const mesh = new Mesh(geometry)
    const clone = mesh.clone()
    const ray = new Raycaster(
      new Vector3(0.121, 0.122, 3),
      new Vector3(0, 0, -1),
    )
    const hit = () => ray.intersectObject(mesh)[0]
    const native = hit()
    enableStaticMeshPicking(mesh)
    enableStaticMeshPicking(clone)
    const first = hit()
    const stale = meshIndex(geometry)
    const started = Boolean(stale.pending && !stale.tree)
    const pending = prepareStaticMeshPicking(clone)
    await Promise.resolve()
    geometry.translate(0, 0, 1)
    const second = hit()
    const fresh = meshIndex(geometry)
    const shared = fresh.pending === meshIndex(clone.geometry).pending
    await Promise.all([pending, prepareStaticMeshPicking(mesh)])
    const ready = Boolean(fresh.tree && !stale.tree && !fresh.pending)
    const last = hit()
    const sameFace = [first, second, last].every(
      (h) => h.faceIndex === native.faceIndex,
    )
    const buffersIntact =
      geometry.index!.array.byteLength > 0 &&
      geometry.attributes.position.array.byteLength > 0
    geometry.dispose()
    return {
      started,
      shared,
      ready,
      sameFace,
      buffersIntact,
      released: !hasMeshIndex(geometry),
      distances: [first.distance, second.distance, last.distance],
    }
  })
  expect(workers).toHaveLength(1)
  expect(result).toEqual({
    started: true,
    shared: true,
    ready: true,
    sameFace: true,
    buffersIntact: true,
    released: true,
    distances: [3, 2, 2],
  })
})

test('picking remains available when the host blocks workers', async ({
  page,
}) => {
  await page.goto('/src/testFixtures/meshPicking.html')
  const result = await page.evaluate(async () => {
    const policy = document.createElement('meta')
    policy.httpEquiv = 'Content-Security-Policy'
    policy.content = "worker-src 'none'"
    document.head.append(policy)
    const {
      Mesh,
      PlaneGeometry,
      Raycaster,
      Vector3,
      meshIndex,
      enableStaticMeshPicking,
      prepareStaticMeshPicking,
    } = window.picking
    const geometry = new PlaneGeometry(4, 4, 140, 140).toNonIndexed()
    const mesh = new Mesh(geometry)
    enableStaticMeshPicking(mesh)
    await prepareStaticMeshPicking(mesh)
    const ray = new Raycaster(
      new Vector3(0.121, 0.122, 3),
      new Vector3(0, 0, -1),
    )
    const hits = ray.intersectObject(mesh)
    return {
      distance: hits[0].distance,
      ready: Boolean(meshIndex(geometry).tree),
      indexed: geometry.index !== null,
    }
  })
  expect(result).toEqual({distance: 3, ready: true, indexed: false})
})
