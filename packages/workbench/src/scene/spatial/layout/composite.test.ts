import {Box3, BoxGeometry, Group, Mesh, Vector3} from 'three'
import {createPlacementSolver} from '../placement'
import {createSpatialIndex} from '../spatialIndex'
import {createSpatialSnapshot} from '../snapshot'
import {createLayoutSolver} from '.'

function node(id: string, y = 0) {
  const group = new Group()
  group.position.y = y
  group.userData.spatialId = id
  return group
}

function box(
  id: string,
  size: [number, number, number],
  position: [number, number, number],
) {
  const mesh = new Mesh(new BoxGeometry(...size))
  mesh.userData.spatialId = id
  mesh.position.set(...position)
  return mesh
}

function scenario() {
  const moving = node('model', 5)
  const lower = node('lower')
  const upper = node('upper', 1)
  lower.add(
    box('left-leg', [0.5, 1, 0.7], [-1, -1, 0]),
    box('right-leg', [0.5, 1, 0.7], [1, -1, 0]),
  )
  upper.add(box('body', [3, 1, 1], [0, 0, 0]))
  moving.add(lower, upper)
  const supports = node('supports')
  supports.add(
    box('left-support', [1, 1, 2], [-1, 0, 0]),
    box('right-support', [1, 1, 2], [1, 0, 0]),
  )
  const root = node('scene')
  root.add(moving, supports)
  return {root, moving, lower, upper, supports}
}

const region = () =>
  new Box3(new Vector3(-1.5, 0.5, -0.5), new Vector3(1.5, 4, 0.5))
const snapshot = (root: Group) =>
  createSpatialIndex(createSpatialSnapshot(root))

test('纯 Group 以组合足底第一次接触支撑组，保留各层相对变换并复查上层碰撞', () => {
  const {root, moving, lower, upper} = scenario()
  const index = snapshot(root)
  const solver = createPlacementSolver(index)
  const placed = solver.dropToGround('model', {supportId: 'supports'})
  expect(placed.status).toBe('placed')
  expect(placed.localTRS?.position.y).toBeCloseTo(2)
  expect(new Set(placed.supportIds)).toEqual(
    new Set(['left-support', 'right-support']),
  )
  expect(placed.stable).toBe(true)
  expect(solver.dropToGround('model', {supportId: 'left-support'}).status).toBe(
    'unstable',
  )
  root.add(box('obstruction', [0.2, 0.2, 0.2], [0, 3, 0]))
  index.update(createSpatialSnapshot(root))
  const blocked = solver.dropToGround('model', {supportId: 'supports'})
  expect(blocked.status).toBe('blocked')
  expect(blocked.collisions).toEqual(
    expect.arrayContaining([
      expect.objectContaining({a: 'body', b: 'obstruction'}),
    ]),
  )
  expect(moving.position.y).toBe(5)
  expect(lower.position.y).toBe(0)
  expect(upper.position.y).toBe(1)
})

test('布局搜索和批量验证使用整个模型，固定支撑组保持原位', () => {
  const {root, supports} = scenario()
  const index = snapshot(root)
  const solver = createLayoutSolver(index)
  const options = {region: region(), supportId: 'supports', maxCandidates: 1}
  const found = solver.findFreeSpace('model', options)
  expect(found.status).toBe('FOUND')
  expect(found.candidates[0].objectId).toBe('model')
  expect(found.candidates[0].bounds.min.y).toBeCloseTo(0.5)
  expect(found.candidates[0].bounds.max.y).toBeCloseTo(3.5)
  const layout = solver.solveLayout(['model', 'supports'], {
    ...options,
    fixed: ['supports'],
  })
  expect(layout.status).toBe('COMPLETE')
  expect(layout.plans.map(({objectId}) => objectId)).toEqual(['model'])
  expect(supports.position.y).toBe(0)
  root.add(box('obstruction', [0.2, 0.2, 0.2], [0, 3, 0]))
  index.update(createSpatialSnapshot(root))
  expect(solver.findFreeSpace('model', options).status).toBe('NO_SOLUTION')
})

test('共享三角与内存预算覆盖所有子网格，取消后仍可查询同一索引', () => {
  const {root} = scenario()
  const index = snapshot(root)
  const solver = createPlacementSolver(index)
  const options = {supportId: 'supports'}
  expect(() =>
    solver.dropToGround('model', {...options, maxTriangles: 45}),
  ).toThrow(expect.objectContaining({code: 'BUDGET_EXCEEDED'}))
  expect(() => solver.dropToGround('model', {...options, maxBytes: 1})).toThrow(
    expect.objectContaining({code: 'BUDGET_EXCEEDED'}),
  )
  expect(() =>
    solver.dropToGround('model', {...options, signal: AbortSignal.abort()}),
  ).toThrow(expect.objectContaining({code: 'ABORTED'}))
  const layout = createLayoutSolver(index)
  expect(
    layout.findFreeSpace('model', {
      ...options,
      region: region(),
      maxTriangles: 90,
    }).status,
  ).toBe('BUDGET_EXCEEDED')
  expect(solver.dropToGround('model', options).status).toBe('placed')
})

test('剪切层级中的群组可平移，世界旋转无法表示时保留候选矩阵', () => {
  const root = node('scene')
  const parent = node('scaled')
  parent.scale.set(2, 1, 1)
  const model = node('model', 5)
  model.rotation.y = 0.3
  model.add(box('body', [1, 1, 1], [0, 0, 0]))
  parent.add(model)
  root.add(parent, box('floor', [10, 1, 10], [0, -0.5, 0]))
  const index = snapshot(root)
  const placed = createPlacementSolver(index).dropToGround('model', {
    supportId: 'floor',
  })
  expect(placed.status).toBe('placed')
  expect(placed.localTRS?.position.y).toBeCloseTo(0.5)
  const layout = createLayoutSolver(index).findFreeSpace('model', {
    region: new Box3(new Vector3(-4, 0, -4), new Vector3(4, 3, 4)),
    supportId: 'floor',
    rotations: [Math.PI / 3],
  })
  expect(layout.status).toBe('FOUND')
  expect(layout.candidates[0].localTRS).toBeUndefined()
  expect(layout.candidates[0].world.determinant()).toBeCloseTo(2)
})
