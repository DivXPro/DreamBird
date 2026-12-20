import {Mesh, BoxGeometry, Matrix4, Vector3, Ray} from 'three'
import * as api from '../index'

test('R6 内部入口贯通快照、预检、诊断和版本校验', () => {
  const a = new Mesh(new BoxGeometry()),
    b = new Mesh(a.geometry)
  b.position.x = 3
  const capture = () => api.createSpatialSnapshot([a, b], {sceneVersion: 'r6'})
  const index = api.createSpatialIndex(capture())
  try {
    const query = api.createSpatialQuery(index)
    expect(
      query.raycast(new Ray(new Vector3(0, 0, 2), new Vector3(0, 0, -1)))
        ?.distance,
    ).toBe(1.5)
    expect(api.createCameraAnalyzer(index).fitCameraToObjects).toBeInstanceOf(
      Function,
    )
    expect(api.createSpatialDiagnostics(index).analyze().dependencies).toEqual(
      api.dependencies(index),
    )
    expect(api.createLayoutSolver(index).solveLayout).toBeInstanceOf(Function)
    const placement = api
      .createPlacementSolver(index)
      .dropToGround(b.uuid, {supportId: a.uuid})
    expect(placement.status).not.toBe('placed')
    const detector = api.createCollisionDetector(index)
    expect(
      detector.validateTransform(
        b.uuid,
        new Matrix4().makeTranslation(0.25, 0, 0),
      )[0].state,
    ).toBe('INTERSECTING')
    const refs = api.dependencies(index)
    api.assertFresh(refs, capture())
    b.position.y = 1
    expect(() => api.assertFresh(refs, capture())).toThrow(
      expect.objectContaining({code: 'STALE_SNAPSHOT'}),
    )
  } finally {
    index.dispose()
  }
})
