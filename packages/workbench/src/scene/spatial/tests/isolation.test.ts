import {
  AnimationClip,
  AnimationMixer,
  BoxGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Ray,
  Vector3,
  VectorKeyframeTrack,
} from 'three'
import {
  sampleAnimationSnapshot,
  createCameraAnalyzer,
  createSpatialIndex,
  createSpatialQuery,
  createPlacementSolver,
  createSpatialSnapshot,
  createSpatialDiagnostics,
  createLayoutSolver,
  createCollisionDetector,
  buildSpatialIndex,
} from '../index'
test('隔离动画采样，成功、失败、取消、超时与释放均保留业务对象', async () => {
  const root = new Group(),
    mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial())
  mesh.name = 'sample'
  const floor = new Mesh(new BoxGeometry(6, 0.25, 6))
  floor.position.y = -0.125
  mesh.position.y = 2
  root.add(mesh, floor)
  const camera = new PerspectiveCamera(45, 1, 0.1, 30)
  camera.position.z = 5
  const clip = new AnimationClip('motion', 1, [
    new VectorKeyframeTrack('sample.position', [0, 1], [0, 2, 0, 2, 4, 0]),
  ])
  const live = new AnimationMixer(root)
  live.clipAction(clip).play()
  live.setTime(0.25)
  root.updateMatrixWorld()
  const inspect = () =>
    JSON.stringify([
      root.toJSON(),
      camera.toJSON(),
      live.time,
      root.children.map((child) => [
        child.parent?.uuid,
        child.matrix.elements,
        child.matrixWorld.elements,
      ]),
      mesh.geometry.attributes.position.array,
      mesh.geometry.index!.array,
    ])
  const before = inspect()
  const snap = sampleAnimationSnapshot(root, clip, 0.75, {sceneVersion: 'v8'})
  const index = createSpatialIndex(snap)
  expect(index.get(mesh.uuid).world.elements[12]).toBeCloseTo(1.5)
  expect(index.get(mesh.uuid).world.elements[13]).toBeCloseTo(3.5)
  const query = createSpatialQuery(index)
  const ray = new Ray(new Vector3(1.5, 3.5, 5), new Vector3(0, 0, -1))
  expect(query.raycast(ray)?.objectId).toBe(mesh.uuid)
  expect(() => query.raycast(ray, {maxTriangles: 1})).toThrow()
  expect(() =>
    query.closestPoint(mesh.uuid, new Vector3(), {maxTriangles: 1}),
  ).toThrow()
  expect(query.closestPoint(mesh.uuid, new Vector3()).distance).toBeGreaterThan(
    0,
  )
  const place = createPlacementSolver(index).dropToGround(mesh.uuid, {
    supportId: floor.uuid,
  })
  expect(place.status).toBe('placed')
  expect(
    createCollisionDetector(index).validateTransform(mesh.uuid, place.world),
  ).toHaveLength(0)
  createCameraAnalyzer(index).analyzeVisibility(camera, [mesh.uuid], {
    width: 32,
    height: 32,
  })
  createSpatialDiagnostics(index).analyze({supports: [[mesh.uuid, floor.uuid]]})
  expect(() =>
    createLayoutSolver(index).solveLayout([mesh.uuid], {
      region: index.get(floor.uuid).bounds,
      signal: AbortSignal.abort(),
    }),
  ).toThrow()
  await expect(
    buildSpatialIndex(createSpatialSnapshot(root), {timeoutMs: 0}),
  ).rejects.toMatchObject({code: 'BUDGET_EXCEEDED'})
  index.dispose()
  expect(() => query.raycast(ray)).toThrow()
  expect(inspect()).toBe(before)
})
