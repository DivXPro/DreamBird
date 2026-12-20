import {Box3, BoxGeometry, Mesh, OrthographicCamera, Vector3} from 'three'
import {
  createSpatialIndex,
  createSpatialSnapshot,
  createLayoutSolver,
  createSpatialDiagnostics,
} from '../index'
const v = (x: number, y: number, z: number) => new Vector3(x, y, z)
function fixture() {
  const a = new Mesh(new BoxGeometry()),
    b = new Mesh(a.geometry),
    table = new Mesh(new BoxGeometry(6, 1, 4))
  a.userData.spatialId = 'a'
  b.userData.spatialId = 'b'
  table.userData.spatialId = 'table'
  a.position.x = 10
  b.position.x = 12
  table.position.y = -0.5
  const index = createSpatialIndex(createSpatialSnapshot([a, b, table]))
  return {a, b, table, index, solver: createLayoutSolver(index)}
}
const region = new Box3(v(-3, 0, -2), v(3, 2, 2))
test('桌面支撑、固定对象、批量净空和保留通道', () => {
  const {a, b, solver} = fixture()
  const reserved = [new Box3(v(-3, 0, -2), v(-1, 2, 2))]
  const options = {
    region,
    supportId: 'table',
    clearance: 0.2,
    reserved,
    step: 0.6,
  }
  const layout = solver.solveLayout(['a', 'b'], options)
  expect(layout.status).toBe('COMPLETE')
  expect(layout.plans.map((p) => p.world.elements)).toEqual(
    solver.solveLayout(['a', 'b'], options).plans.map((p) => p.world.elements),
  )
  for (const p of layout.plans) {
    expect(p.bounds.min.x).toBeGreaterThan(-0.81)
    expect(p.bounds.min.y).toBeCloseTo(0)
  }
  expect(layout.plans[0].bounds.intersectsBox(layout.plans[1].bounds)).toBe(
    false,
  )
  expect(
    solver
      .solveLayout(['a', 'b'], {...options, fixed: ['b']})
      .plans.map((p) => p.objectId),
  ).toEqual(['a'])
  expect(a.position.x).toBe(10)
  expect(b.position.x).toBe(12)
})
test('尺寸探测、靠墙、环形、空间不足、预算、取消与部分解', () => {
  const {solver} = fixture()
  const only = new Box3(v(-0.5, 0, -0.5), v(0.5, 1, 0.5))
  expect(solver.findFreeSpace(v(2, 1, 1), {region: only}).status).toBe(
    'NO_SOLUTION',
  )
  expect(solver.findFreeSpace(v(1, 1, 1), {region, mode: 'wall'}).status).toBe(
    'FOUND',
  )
  expect(
    solver.findPlacementCandidates('a', {
      region,
      mode: 'circle',
      limit: 3,
      rotations: [0, Math.PI / 2],
    }).candidates,
  ).toHaveLength(3)
  expect(solver.findFreeSpace('a', {region, step: 0}).status).toBe(
    'INVALID_INPUT',
  )
  expect(
    solver.findFreeSpace('a', {region, maxCandidates: 2, reserved: [region]})
      .status,
  ).toBe('BUDGET_EXCEEDED')
  expect(solver.solveLayout(['a', 'b'], {region: only}).status).toBe('PARTIAL')
  expect(() =>
    solver.solveLayout(['a'], {region, signal: AbortSignal.abort()}),
  ).toThrow()
})
test('诊断支撑、重合、保留空间、异常输入、相机与豁免', () => {
  const {a, b, table} = fixture()
  a.position.set(0, 2, 0)
  b.position.copy(a.position)
  const broken = new Mesh(new BoxGeometry())
  broken.scale.x = 0
  const c = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10)
  c.position.set(0, 2, 0)
  const report = createSpatialDiagnostics(
    createSpatialIndex(
      createSpatialSnapshot([a, b, table, broken], {onInvalid: 'collect'}),
    ),
  )
  const issues = report.analyze({
    supports: [['a', 'table']],
    reserved: [region],
    cameras: [
      {camera: c, targets: ['table'], visibility: {width: 16, height: 16}},
    ],
  }).issues
  expect(issues.map((i) => i.code)).toEqual(
    expect.arrayContaining([
      'INVALID_TRANSFORM',
      'UNSUPPORTED',
      'DUPLICATE',
      'RESERVED',
      'CAMERA_INSIDE',
      'OUT_OF_FRAME',
    ]),
  )
  expect(
    report.analyze({allowed: [['a', 'b']], include: ['a', 'b']}).issues,
  ).toEqual([])
})
