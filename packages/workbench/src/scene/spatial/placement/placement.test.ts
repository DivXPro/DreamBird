import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  PlaneGeometry,
  Vector3,
} from 'three'
import {assertFresh, createSpatialSnapshot} from '../snapshot'
import {createSpatialIndex} from '../spatialIndex'
import {createPlacementSolver} from '.'
import type {PlacementResult} from '.'

function box(
  id: string,
  size: [number, number, number],
  position: [number, number, number],
) {
  const object = new Mesh(new BoxGeometry(...size))
  object.userData.spatialId = id
  object.position.set(...position)
  return object
}

function scene(...objects: Mesh[]) {
  const root = new Group()
  root.add(...objects)
  return {
    root,
    solver: createPlacementSolver(
      createSpatialIndex(createSpatialSnapshot(root)),
    ),
  }
}

function position(result: PlacementResult): Vector3 {
  return new Vector3().setFromMatrixPosition(result.world)
}

test('通过实际底部与台阶首先接触，验证间隙、碰撞及场景不变性', () => {
  const floor = box('floor', [10, 1, 10], [0, -0.5, 0])
  floor.scale.x = -1
  const platform = box('platform', [4, 1, 4], [0, 1, 0])
  const prop = box('prop', [2, 1, 2], [1, 5, 0])
  prop.rotation.y = Math.PI / 7
  const {solver} = scene(floor, platform, prop)
  expect(
    solver.findGround(new Vector3(0, 8, 0), {supportId: 'floor'})?.normal.y,
  ).toBe(1)
  expect(solver.findGround(new Vector3(0, 4, 0))?.objectId).toBe('platform')
  const above = solver.dropToGround('prop', {offset: 0.05, clearance: 0.02})
  expect(above).toMatchObject({
    status: 'placed',
    supportId: 'platform',
    stable: true,
  })
  expect(position(above).y).toBeCloseTo(2.05)
  expect(above.localTRS?.position.y).toBeCloseTo(2.05)
  expect(solver.dropToGround('prop', {maxDistance: 1}).status).toBe(
    'no-support',
  )
  expect(
    solver.dropToGround('prop', {offset: 0.2, maxDistance: 2.9}).status,
  ).toBe('placed')
  const blocked = solver.placeOnSurface('prop', {supportId: 'floor'})
  expect(blocked.status).toBe('blocked')
  expect(blocked.collisions).toHaveLength(1)
  expect(prop.position.y).toBe(5)
})

test('跨越两个支撑物并按支撑区域判断斜坡和悬空的稳定性', () => {
  const left = box('left', [1, 1, 2], [-1, 0, 0])
  const right = box('right', [1, 1, 2], [1, 0, 0])
  const prop = box('prop', [2, 1, 1], [0, 4, 0])
  const ramp = box('ramp', [4, 0.2, 4], [8, 0, 0])
  ramp.rotation.z = Math.PI / 12
  const crate = box('crate', [1, 1, 1], [8, 4, 0])
  const {solver} = scene(left, right, ramp, prop, crate)
  const supported = solver.dropToGround('prop')
  expect(supported.status).toBe('placed')
  expect(new Set(supported.supportIds)).toEqual(new Set(['left', 'right']))
  expect(position(supported).y).toBeCloseTo(1)
  expect(solver.dropToGround('prop', {supportId: 'left'}).status).toBe(
    'unstable',
  )
  const sloped = solver.dropToGround('crate', {offset: 0.05})
  expect(sloped.normal?.y).toBeCloseTo(Math.cos(Math.PI / 12))
  expect(position(sloped).y).toBeCloseTo(
    0.55 + 0.1 / Math.cos(Math.PI / 12) + 0.5 * Math.tan(Math.PI / 12),
  )
  expect(sloped.status).toBe('unstable')
  expect(
    solver.dropToGround('crate', {offset: 0.05, requireStable: false}).status,
  ).toBe('placed')
})

test('按实际几何求最近面、顶点、边及射线交点，对准指定局部接触点', () => {
  const plane = new Mesh(new PlaneGeometry(4, 4))
  plane.userData.spatialId = 'plane'
  const prop = box('prop', [1, 1, 1], [0, 0, 3])
  const {solver} = scene(plane, prop)
  const point = new Vector3(2.5, 1, 1)
  expect(
    solver.snapToFace(point, {supportId: 'plane'})?.point.toArray(),
  ).toEqual([2, 1, 0])
  expect(
    solver.snapToEdge(point, {supportId: 'plane'})?.point.toArray(),
  ).toEqual([2, 1, 0])
  expect(
    solver.snapToVertex(point, {supportId: 'plane'})?.point.toArray(),
  ).toEqual([2, 2, 0])
  expect(
    solver.snapToSurface(new Vector3(0.5, 0.5, 2), {
      supportId: 'plane',
      direction: new Vector3(0, 0, -1),
      maxDistance: 1,
    }),
  ).toBeUndefined()
  const localPoint = new Vector3(0, -0.5, 0)
  const aligned = solver.alignToNormal('prop', {
    supportId: 'plane',
    contactPoint: localPoint,
    offset: 0.1,
  })
  expect(aligned.status).toBe('placed')
  expect(aligned.localTRS).toBeDefined()
  expect(new Vector3(0, 1, 0).transformDirection(aligned.world).z).toBeCloseTo(
    1,
  )
  expect(localPoint.clone().applyMatrix4(aligned.world).z).toBeCloseTo(0.1)
  const preserved = solver.alignToNormal('prop', {
    supportId: 'plane',
    localAxis: new Vector3(1, 0, 0),
    keepAxis: new Vector3(0, 1, 0),
  })
  expect(
    new Vector3(0, 1, 0).transformDirection(preserved.world).toArray(),
  ).toEqual([0, 1, 0])
})

test('在给定墙面保持竖直、选择朝向和间隔并报告障碍物', () => {
  const wall = box('wall', [10, 10, 0.2], [0, 0, -2])
  const prop = box('prop', [1, 1, 1], [0, 0, 1])
  prop.rotation.x = 0.2
  const blocker = box('blocker', [0.3, 0.3, 0.3], [0, 0, -1.4])
  const {solver} = scene(wall, prop, blocker)
  const blocked = solver.placeAgainstWall('prop', {
    supportId: 'wall',
    facing: 'front',
    offset: 0.1,
  })
  expect(blocked.status).toBe('blocked')
  expect(blocked.collisions.some(({b}) => b === 'blocker')).toBe(true)
  const placed = solver.placeAgainstWall('prop', {
    supportId: 'wall',
    facing: 'front',
    offset: 0.1,
    exclude: ['blocker'],
  })
  expect(placed.status).toBe('placed')
  expect(position(placed).z).toBeCloseTo(-1.3)
  expect(new Vector3(0, 0, 1).transformDirection(placed.world).z).toBeCloseTo(
    -1,
  )
  expect(new Vector3(0, 1, 0).transformDirection(placed.world).y).toBeCloseTo(1)
})

test('批量分布与网格保留固定对象，并复查批内和外部的冲突', () => {
  const a = box('a', [1, 1, 1], [0, 0, 0])
  const b = box('b', [2, 1, 1], [2, 0, 0])
  const c = box('c', [3, 1, 1], [10, 0, 0])
  const obstacle = box('obstacle', [0.5, 0.5, 0.5], [4.5, 0, 0])
  const {solver} = scene(a, b, c, obstacle)
  const center = solver.distributeObjects(['a', 'b', 'c'], {
    axis: 'x',
    mode: 'center',
  })
  expect(position(center[1]).x).toBeCloseTo(5)
  expect(center[1].status).toBe('blocked')
  const external = solver.distributeObjects(['a', 'b'], {
    axis: 'x',
    mode: 'center',
    referenceId: 'c',
  })
  expect(external.map(({objectId}) => objectId)).toEqual(['a', 'b'])
  expect(position(external[1]).x).toBeCloseTo(5)

  const edges = solver.distributeObjects(['a', 'b', 'c'], {
    axis: 'x',
    mode: 'edge',
    exclude: ['obstacle'],
  })
  expect(position(edges[1]).x).toBeCloseTo(4.5)
  expect(edges[1].status).toBe('placed')
  const spaced = solver.spaceObjects(['a', 'b', 'c'], {
    axis: 'x',
    spacing: 0.5,
    fixedIds: ['b'],
  })
  expect(spaced.map((result) => position(result).x)).toEqual([0, 2, 5])
  const grid = solver.arrangeGrid(['a', 'b', 'c'], {
    columns: 2,
    axes: ['x', 'z'],
    spacing: new Vector3(0.25, 0, 0.5),
    fixedIds: ['a'],
  })
  expect(grid.map((result) => position(result).toArray())).toEqual([
    [0, 0, 0],
    [3.75, 0, 0],
    [1, 0, 1.5],
  ])
  const aligned = solver.alignObjects(['a', 'b'], {
    axis: 'x',
    anchor: 'min',
    referenceId: 'a',
  })
  expect(aligned.map(({status}) => status)).toEqual(['blocked', 'blocked'])
})

test('局部坐标轴遵循参考父级，索引更新后返回新版本依赖', () => {
  const root = new Group()
  root.rotation.z = Math.PI / 2
  const a = box('a', [1, 1, 1], [0, 0, 0])
  const b = box('b', [1, 1, 1], [4, 4, 0])
  root.add(a, b)
  const index = createSpatialIndex(
    createSpatialSnapshot(root, {sceneVersion: 'before'}),
  )
  const solver = createPlacementSolver(index)
  const options = {axis: 'x', space: 'local', referenceId: 'a'} as const
  const first = solver.alignObjects(['a', 'b'], options)[1]
  expect(first.localTRS?.position.x).toBeCloseTo(0)
  expect(first.localTRS?.position.y).toBeCloseTo(4)
  expect(first.dependencies.sceneVersion).toBe('before')
  b.position.y = 6
  index.update(createSpatialSnapshot(root, {sceneVersion: 'after'}))
  const second = solver.alignObjects(['a', 'b'], options)[1]
  expect(second.localTRS?.position.y).toBeCloseTo(6)
  expect(second.dependencies.sceneVersion).toBe('after')
  expect(() => assertFresh(first.dependencies, index)).toThrow()
  expect(() => assertFresh(second.dependencies, index)).not.toThrow()
})

test('多面墙网格沿最近墙面贴靠并允许刚好满足净空', () => {
  const near = new BoxGeometry(8, 8, 0.2).toNonIndexed().translate(0, 0, -0.1)
  const far = new BoxGeometry(8, 8, 0.2).toNonIndexed().translate(0, 0, 4)
  const walls = new BufferGeometry().setAttribute(
    'position',
    new BufferAttribute(
      new Float32Array([
        ...near.attributes.position.array,
        ...far.attributes.position.array,
      ]),
      3,
    ),
  )
  const wall = new Mesh(walls)
  wall.userData.spatialId = 'wall'
  wall.scale.x = -1
  const prop = box('prop', [1, 1, 1], [0, 0, 1])
  const {solver} = scene(wall, prop)
  const placed = solver.placeAgainstWall('prop', {offset: 0.1, clearance: 0.1})
  expect(placed).toMatchObject({status: 'placed', collisions: []})
  expect(position(placed).z).toBeCloseTo(0.6)
  expect(placed.point?.z).toBeCloseTo(0)
  expect(placed.distance).toBeCloseTo(0.4)
})

test('同一网格的多层支撑选择最近可达层', () => {
  const layers = new BufferGeometry().setAttribute(
    'position',
    new BufferAttribute(
      new Float32Array([
        -4, 0, -4, 4, 0, 4, 4, 0, -4, -4, 0, -4, -4, 0, 4, 4, 0, 4, -4, 4, -4,
        4, 4, 4, 4, 4, -4, -4, 4, -4, -4, 4, 4, 4, 4, 4,
      ]),
      3,
    ),
  )
  const support = new Mesh(layers)
  support.userData.spatialId = 'support'
  const prop = box('prop', [1, 1, 1], [0, 1, 0])
  const {solver} = scene(support, prop)
  const placed = solver.placeOnSurface('prop', {supportId: 'support'})
  expect(placed.status).toBe('placed')
  expect(position(placed).y).toBeCloseTo(0.5)
})

test('批量检查共享预算并在固定锚点间报告不相容的间距', () => {
  const a = box('a', [1, 1, 1], [0, 0, 0])
  const b = box('b', [1, 1, 1], [5, 0, 0])
  const c = box('c', [1, 1, 1], [10, 0, 0])
  const {solver} = scene(a, b, c)
  expect(() =>
    solver.spaceObjects(['a', 'b', 'c'], {
      axis: 'x',
      spacing: 1,
      maxTriangles: 30,
    }),
  ).toThrow(expect.objectContaining({code: 'BUDGET_EXCEEDED'}))
  const cancelled = AbortSignal.abort()
  expect(() => solver.alignObjects([], {axis: 'x', signal: cancelled})).toThrow(
    expect.objectContaining({code: 'ABORTED'}),
  )
  const results = solver.spaceObjects(['a', 'b', 'c'], {
    axis: 'x',
    spacing: 1,
    fixedIds: ['a', 'c'],
  })
  expect(results.map(({reason}) => reason)).toEqual([
    'fixed-constraint',
    'fixed-constraint',
    'fixed-constraint',
  ])
  expect(results.map((result) => position(result).x)).toEqual([0, 2, 10])
})

test('批量变换按候选父矩阵计算子项局部变换并复查随父移动的网格', () => {
  const parent = box('parent', [1, 1, 1], [10, 0, 0])
  const child = box('child', [1, 1, 1], [2, 5, 0])
  const reference = box('reference', [1, 1, 1], [0, 20, 0])
  const obstacle = box('obstacle', [1, 1, 1], [2, 5, 0])
  parent.add(child)
  const {solver} = scene(parent, reference, obstacle)
  const options = {axis: 'x', referenceId: 'reference'} as const
  const inherited = solver.alignObjects(['parent'], options)[0]
  expect(inherited.status).toBe('blocked')
  expect(inherited.collisions).toEqual(
    expect.arrayContaining([
      expect.objectContaining({a: 'child', b: 'obstacle'}),
    ]),
  )
  const [movedParent, movedChild] = solver.alignObjects(
    ['parent', 'child'],
    options,
  )
  expect([movedParent.status, movedChild.status]).toEqual(['placed', 'placed'])
  expect(position(movedParent).x).toBeCloseTo(0)
  expect(position(movedChild).x).toBeCloseTo(0)
  expect(movedChild.localTRS?.position.x).toBeCloseTo(0)
  expect(child.position.x).toBe(2)
})
