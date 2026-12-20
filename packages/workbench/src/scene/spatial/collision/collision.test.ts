import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  MeshBasicMaterial,
  Matrix4,
  Mesh,
  PlaneGeometry,
  Quaternion,
  Shape,
  SphereGeometry,
  TetrahedronGeometry,
  Vector3,
} from 'three'
import {createSpatialSnapshot} from '../snapshot'
import {createSpatialIndex} from '../spatialIndex'
import {budget, scopedBudget} from '../types'
import {
  classifyMeshTopology,
  collideMeshes,
  collidePrimitiveMesh,
  collidePrimitives,
  containsMeshPoint,
  createCollisionDetector,
} from './index'
import type {CollisionPrimitive} from './index'
import {pointClassifier, surfaceMembership} from './solid'
import {
  boundsOfSegment,
  boxDistanceSq,
  buildBoxTree,
  segmentDistanceSq,
  visitBoxTree,
} from './proximity'

function mesh(
  id: string,
  geometry: BufferGeometry = new BoxGeometry(),
  x = 0,
  y = 0,
  z = 0,
) {
  const object = new Mesh<BufferGeometry>(geometry)
  object.userData.spatialId = id
  object.position.set(x, y, z)
  return object
}

function scene(...objects: Mesh[]) {
  const group = new Group()
  group.add(...objects)
  return createSpatialIndex(createSpatialSnapshot(group))
}

function triangle(id: string, coordinates: number[]) {
  return mesh(
    id,
    new BufferGeometry().setAttribute(
      'position',
      new Float32BufferAttribute(coordinates, 3),
    ),
  )
}

test('mesh queries distinguish separation, face tangency and overlapping solids', () => {
  const index = scene(
    mesh('a'),
    mesh('separated', undefined, 2),
    mesh('touch', undefined, 1),
    mesh('overlap', undefined, 0.75),
    mesh('turned', undefined, 0.45, 0.5, 0.4),
  )
  const detector = createCollisionDetector(index)
  expect(detector.checkCollision('a', 'separated')).toMatchObject({
    state: 'SEPARATED',
    distance: 1,
    method: 'mesh-bvh',
    normal: new Vector3(1, 0, 0),
  })
  expect(detector.checkCollision('a', 'touch')).toMatchObject({
    state: 'TOUCHING',
    depth: 0,
    faceA: expect.any(Number),
    faceB: expect.any(Number),
  })
  const overlap = detector.checkCollision('a', 'overlap')
  expect(overlap).toMatchObject({state: 'INTERSECTING', depth: 0.25})
  expect(overlap.separationVector?.length()).toBeCloseTo(0.25)
  expect(detector.checkCollision('a', 'turned').state).toBe('INTERSECTING')
})

test('closed containment and identical surfaces remain distinguishable after reflections and scaling', () => {
  const reflected = mesh('reflect')
  reflected.scale.set(-4, 3, 2)
  const duplicate = mesh('duplicate')
  duplicate.scale.set(4, 3, 2)
  const inner = mesh('inner', new SphereGeometry(0.25, 8, 6))
  const index = scene(reflected, inner, duplicate)
  const a = index.get('reflect')
  expect(collideMeshes(a, index.get('inner')).state).toBe('CONTAINED')
  expect(collideMeshes(a, index.get('duplicate')).state).toBe('INTERSECTING')
  expect(containsMeshPoint(a, new Vector3(2, 0, 0))).toBe(true)
  expect(containsMeshPoint(a, new Vector3(2.1, 0, 0))).toBe(false)
})

test('triangle intersection handles coplanar, transverse and separated open surfaces', () => {
  const index = scene(
    triangle('a', [-2, -2, 0, 2, -2, 0, 0, 2, 0]),
    triangle('coplanar', [-1, -1, 0, 1, -1, 0, 0, 1, 0]),
    triangle('crossing', [0, -1, -1, 0, -1, 1, 0, 1, 0]),
    triangle('far', [10, -2, 0, 12, -2, 0, 11, 2, 0]),
    mesh('box', new BoxGeometry(), 0, 0, 0.6),
    mesh('slanted', new PlaneGeometry(2), 0.9, 0.9, 0),
  )
  const detector = createCollisionDetector(index)
  expect(detector.checkCollision('a', 'coplanar').state).toBe('TOUCHING')
  expect(detector.checkCollision('a', 'crossing').state).toBe('INTERSECTING')
  expect(detector.checkCollision('a', 'far').state).toBe('SEPARATED')
  expect(detector.checkCollision('a', 'box').distance).toBeCloseTo(0.1)
  expect(containsMeshPoint(index.get('a'), new Vector3(1.9, 1.9, 0))).toBeNull()
  expect(detector.checkCollision('a', 'slanted').state).toBe('TOUCHING')
})

test('batch filtering, clearance and placement retain inconclusive candidates', () => {
  const hidden = mesh('hidden')
  hidden.visible = false
  const index = scene(
    mesh('a'),
    mesh('touch', undefined, 1),
    mesh('near', undefined, 1.1),
    mesh('far', undefined, 2.5),
    hidden,
  )
  const detector = createCollisionDetector(index)
  expect(detector.findOverlaps('a').map((hit) => hit.b)).toEqual(['touch'])
  expect(detector.findIntersections('a')).toEqual([])
  expect(detector.checkClearance('a', 0.2).map((hit) => hit.b)).toEqual([
    'near',
    'touch',
  ])
  expect(detector.findOverlaps('a', {whitelist: [['touch', 'a']]})).toEqual([])
  expect(detector.validateTransform('a', new Matrix4())).toEqual([])
  expect(
    detector
      .validateTransform('a', new Matrix4(), {
        exclude: ['touch'],
        clearance: 0.2,
      })
      .map((hit) => hit.b),
  ).toEqual(['near'])
  expect(
    detector.validateTransform('a', new Matrix4(), {maxPairs: 0}),
  ).toMatchObject([{b: 'touch', state: 'UNKNOWN', reason: 'BUDGET_EXCEEDED'}])
  expect(detector.checkCollision('a', 'touch', {maxTriangles: 25}).state).toBe(
    'UNKNOWN',
  )
  expect(detector.checkCollision('a', 'touch').state).toBe('TOUCHING')
})

test('analytic primitives expose distances and support all box, capsule and sphere pairs', () => {
  const origin = new Vector3()
  const shapes: CollisionPrimitive[] = [
    {type: 'sphere', id: 'sphere', center: origin, radius: 1},
    {
      type: 'capsule',
      id: 'capsule',
      start: new Vector3(-1, 0, 0),
      end: new Vector3(1, 0, 0),
      radius: 0.4,
    },
    {
      type: 'aabb',
      id: 'aabb',
      min: new Vector3(-1, -1, -1),
      max: new Vector3(1, 1, 1),
    },
    {
      type: 'obb',
      id: 'obb',
      center: origin,
      halfSize: new Vector3(0.9, 0.3, 0.45),
      rotation: new Quaternion().setFromAxisAngle(
        new Vector3(0, 1, 0),
        Math.PI / 4,
      ),
    },
  ]
  const box = scene(mesh('mesh')).get('mesh')
  for (const a of shapes) {
    expect(['CONTAINED', 'INTERSECTING']).toContain(
      collidePrimitiveMesh(a, box).state,
    )
    for (const b of shapes) {
      const result = collidePrimitives(a, b)
      expect(['CONTAINED', 'INTERSECTING']).toContain(result.state)
      expect(result.normal?.length()).toBeCloseTo(1)
      expect(result.depth).toBeGreaterThan(0)
    }
  }
  expect(
    collidePrimitives(shapes[0], {
      type: 'sphere',
      id: 'target',
      center: new Vector3(2.5, 0, 0),
      radius: 1,
    }),
  ).toMatchObject({
    state: 'SEPARATED',
    distance: 0.5,
  })
  expect(
    collidePrimitiveMesh(
      {
        type: 'capsule',
        id: 'through',
        start: new Vector3(0, 0, -2),
        end: new Vector3(0, 0, 2),
        radius: 0.1,
      },
      box,
    ).state,
  ).toBe('INTERSECTING')
})

test('concave solid queries use its occupied volume, including at a reflected scale', () => {
  const outline = new Shape()
  outline.moveTo(0, 0)
  outline.lineTo(3, 0)
  outline.lineTo(3, 1)
  outline.lineTo(1, 1)
  outline.lineTo(1, 3)
  outline.lineTo(0, 3)
  outline.closePath()
  const concave = mesh(
    'concave',
    new ExtrudeGeometry(outline, {depth: 1, bevelEnabled: false}),
  )
  concave.scale.set(-1, 2, 1)
  const index = scene(
    concave,
    mesh('occupied', new BoxGeometry(0.4, 0.4, 0.4), -0.5, 3.5, 0.5),
    mesh('void', new BoxGeometry(0.4, 0.4, 0.4), -2.2, 3.5, 0.5),
  )
  const detector = createCollisionDetector(index)
  expect(detector.checkCollision('concave', 'occupied').state).toBe('CONTAINED')
  expect(detector.checkCollision('concave', 'void').state).toBe('SEPARATED')
  expect(
    containsMeshPoint(index.get('concave'), new Vector3(-2.2, 3.5, 0.5)),
  ).toBe(false)
})

test('overlapping bounds of separated open meshes preserve unknown volume', () => {
  const index = scene(
    triangle('a', [0, 0, 0, 2, 0, 0, 0, 2, 0]),
    triangle('b', [1.9, 1.8, -1, 1.8, 1.9, 1, 1.6, 1.6, 0]),
  )
  const detector = createCollisionDetector(index)
  expect(detector.checkCollision('a', 'b')).toMatchObject({
    state: 'UNKNOWN',
    reason: 'OPEN_MESH',
    precision: 'unknown',
    distance: expect.any(Number),
  })
  expect(detector.validateTransform('a', new Matrix4())).toMatchObject([
    {b: 'b', state: 'UNKNOWN', reason: 'OPEN_MESH'},
  ])
})

test('closed meshes contacting only at an edge or a vertex remain admissible', () => {
  const index = scene(
    mesh('a'),
    mesh('edge', undefined, 1, 1, 0),
    mesh('point', undefined, 1, 1, 1),
  )
  const detector = createCollisionDetector(index)
  expect(detector.findOverlaps('a').map((result) => result.state)).toEqual([
    'TOUCHING',
    'TOUCHING',
  ])
  expect(detector.validateTransform('a', new Matrix4())).toEqual([])
})

test('thin dimensions retain their contact tolerance under strong nonuniform scaling', () => {
  const first = mesh('long-a')
  const second = mesh('long-b', undefined, 0, 0.95)
  first.scale.set(1e8, 1, 1)
  second.scale.copy(first.scale)
  const detector = createCollisionDetector(scene(first, second))
  const result = detector.checkCollision('long-a', 'long-b')
  expect(result.state).toBe('INTERSECTING')
  expect(result.depth).toBeCloseTo(0.05)
})

test('transform validation accounts for all selected descendants and ignores their old positions', () => {
  const root = new Group()
  root.userData.spatialId = 'assembly'
  root.position.set(2, 0, 0)
  const arm = mesh('arm', undefined, 2)
  const inset = mesh('inset', new BoxGeometry(0.2, 0.2, 0.2))
  arm.add(inset)
  root.add(arm)
  const obstacle = mesh('wall', undefined, 0, 5.3)
  const formerPosition = mesh('former', undefined, 4)
  const index = createSpatialIndex(
    createSpatialSnapshot([root, obstacle, formerPosition]),
  )
  const proposed = new Matrix4().makeRotationZ(Math.PI / 2).setPosition(0, 3, 0)
  const detector = createCollisionDetector(index)

  expect(
    detector.validateTransform('assembly', proposed, {include: ['wall']}),
  ).toMatchObject([
    {a: 'arm', b: 'wall'},
    {a: 'inset', b: 'wall'},
  ])
  expect(
    detector.validateTransform('assembly', proposed, {exclude: ['wall']}),
  ).toEqual([])
  expect(
    detector.validateTransform('assembly', proposed, {
      whitelist: [['wall', 'assembly']],
    }),
  ).toEqual([])
  expect(index.get('arm').world.elements[12]).toBe(4)
  expect(detector.findOverlaps('arm', {include: ['former']})).toMatchObject([
    {a: 'arm', b: 'former'},
  ])
})

test('instanced parent moves all instances while an instance ID moves only that instance', () => {
  const instances = new InstancedMesh(
    new BoxGeometry(),
    new MeshBasicMaterial(),
    2,
  )
  instances.userData.spatialId = 'props'
  instances.setMatrixAt(0, new Matrix4().makeTranslation(4, 0, 0))
  instances.setMatrixAt(1, new Matrix4().makeTranslation(10, 0, 0))
  const index = createSpatialIndex(
    createSpatialSnapshot([instances, mesh('obstacle')]),
  )
  const detector = createCollisionDetector(index)
  expect(
    detector.validateTransform(
      'props',
      new Matrix4().makeTranslation(-4, 0, 0),
    ),
  ).toMatchObject([{a: 'props#0', b: 'obstacle'}])
  expect(
    detector.validateTransform(
      'props#0',
      new Matrix4().makeTranslation(10, 0, 0),
    ),
  ).toMatchObject([{a: 'props#0', b: 'props#1'}])
})

test('batch scanning stops after the first unprocessed pair when either budget runs out', () => {
  const geometry = new BoxGeometry()
  const objects = Array.from({length: 128}, (_, i) =>
    mesh(`box-${String(i).padStart(3, '0')}`, geometry),
  )
  const detector = createCollisionDetector(scene(...objects))
  const results = detector.checkCollisions({maxPairs: 2})
  expect(results).toHaveLength(3)
  expect(
    results.filter((result) => result.reason === 'BUDGET_EXCEEDED'),
  ).toHaveLength(1)
  expect(detector.checkCollisions({maxTriangles: 1})).toMatchObject([
    {state: 'UNKNOWN', reason: 'BUDGET_EXCEEDED'},
  ])
  const explicit = objects
    .slice(1)
    .map((object) => ['box-000', object.userData.spatialId] as const)
  expect(detector.checkCollisions(explicit, {maxPairs: 0})).toMatchObject([
    {b: 'box-001', state: 'UNKNOWN', reason: 'BUDGET_EXCEEDED'},
  ])
})

test('small positive gaps retain their measured distance and differ from actual contact', () => {
  const box = mesh('box')
  const above = mesh('above', undefined, 0, 0, 1 + 1e-10)
  const index = scene(box, above)
  const detector = createCollisionDetector(index)
  const result = detector.checkCollision('box', 'above')
  expect(result.state).toBe('SEPARATED')
  expect(result.distance).toBeCloseTo(1e-10, 13)
  expect(detector.checkClearance('box', 'above', 5e-11)).toEqual([])
  expect(detector.checkClearance('box', 'above', 2e-10)).toHaveLength(1)
})

test('open meshes cross along tessellation seams only when both surfaces continue through the intersection', () => {
  const a = triangle(
    'horizontal',
    [0, -1, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 0, -1, 0, -1, 0, 0],
  )
  const b = triangle(
    'vertical',
    [0, -1, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, -1, 0, 0, 0, -1],
  )
  const half = triangle('vertical-half', [0, -1, 0, 0, 1, 0, 0, 0, 1])
  const detector = createCollisionDetector(scene(a, b, half))
  expect(detector.checkCollision('horizontal', 'vertical').state).toBe(
    'INTERSECTING',
  )
  expect(detector.checkCollision('vertical', 'horizontal').state).toBe(
    'INTERSECTING',
  )
  expect(detector.checkCollision('horizontal', 'vertical-half').state).toBe(
    'TOUCHING',
  )
})

test('a reported containment separation moves the second object to contact', () => {
  const index = scene(
    mesh('shell', new BoxGeometry(4, 4, 4)),
    mesh('part', undefined, 0.3, 0.2, 0),
  )
  const detector = createCollisionDetector(index)
  const contained = detector.checkCollision('shell', 'part')
  expect(contained).toMatchObject({
    state: 'CONTAINED',
    precision: 'exact',
    separationVerified: true,
  })
  const separated = new Matrix4().makeTranslation(
    contained.separationVector!.x + 0.3,
    contained.separationVector!.y + 0.2,
    contained.separationVector!.z,
  )
  expect(detector.validateTransform('part', separated)).toEqual([])
})

test('descendants with fixed world matrices move only when explicitly selected', () => {
  const assembly = new Group()
  assembly.userData.spatialId = 'assembly'
  const fixed = new Group()
  fixed.userData.spatialId = 'fixed'
  fixed.matrixWorldAutoUpdate = false
  fixed.matrixWorld.makeTranslation(8, 0, 0)
  fixed.add(mesh('fixture'))
  assembly.add(mesh('mover'), fixed)
  const index = createSpatialIndex(
    createSpatialSnapshot([assembly, mesh('wall', undefined, 13)]),
  )
  const detector = createCollisionDetector(index)

  expect(
    detector.validateTransform(
      'assembly',
      new Matrix4().makeTranslation(5, 0, 0),
    ),
  ).toEqual([])
  expect(
    detector.validateTransform(
      'assembly',
      new Matrix4().makeTranslation(8, 0, 0),
    ),
  ).toMatchObject([{a: 'mover', b: 'fixture'}])
  expect(
    detector.validateTransform(
      'fixed',
      new Matrix4().makeTranslation(13, 0, 0),
    ),
  ).toMatchObject([{a: 'fixture', b: 'wall'}])
})

function triangleSoup(...geometries: BufferGeometry[]) {
  const positions: number[] = []
  for (const source of geometries) {
    const geometry = source.index ? source.toNonIndexed() : source
    const attribute = geometry.attributes.position
    for (let i = 0; i < attribute.count; i++) {
      positions.push(attribute.getX(i), attribute.getY(i), attribute.getZ(i))
    }
  }
  return new BufferGeometry().setAttribute(
    'position',
    new Float32BufferAttribute(positions, 3),
  )
}

test('multiple closed shells follow parity for cavities and disjoint components', () => {
  const shells = triangleSoup(
    new BoxGeometry(6, 6, 6),
    new BoxGeometry(2, 2, 2),
    new BoxGeometry(0.3, 0.3, 0.3),
    new BoxGeometry().translate(8, 0, 0),
  )
  const index = scene(
    mesh('shells', shells),
    mesh('void', new BoxGeometry(0.2, 0.2, 0.2), 0.6),
    mesh('solid', new BoxGeometry(0.2, 0.2, 0.2), 2),
    mesh('island', new BoxGeometry(0.05, 0.05, 0.05)),
    mesh('separate-shell', new BoxGeometry(0.2, 0.2, 0.2), 8),
  )
  const object = index.get('shells')
  expect(classifyMeshTopology(object)).toMatchObject({
    state: 'CLOSED',
    shellCount: 4,
  })
  const samples = [
    [0, true],
    [0.6, false],
    [2, true],
    [5, false],
    [8, true],
  ] as const
  for (const [x, expected] of samples) {
    expect(containsMeshPoint(object, new Vector3(x, 0, 0))).toBe(expected)
  }
  const detector = createCollisionDetector(index)
  expect(detector.checkCollision('shells', 'void').state).toBe('SEPARATED')
  for (const id of ['solid', 'island', 'separate-shell']) {
    expect(detector.checkCollision('shells', id).state).toBe('CONTAINED')
  }
})

test('self-intersecting shells and non-manifold vertices cannot certify occupied volume', () => {
  const self = mesh(
    'self',
    triangleSoup(
      new BoxGeometry(2, 2, 2),
      new BoxGeometry(2, 2, 2).rotateZ(0.4).translate(0.7, 0.3, 0.2),
    ),
  )
  const nonManifold = mesh(
    'bow-tie',
    triangleSoup(new BoxGeometry(), new BoxGeometry().translate(1, 1, 1)),
  )
  const duplicate = mesh(
    'duplicate-face',
    triangleSoup(new BoxGeometry(), new BoxGeometry()),
  )
  const probe = mesh('probe', new BoxGeometry(0.1, 0.1, 0.1), 0.1)
  const index = scene(self, nonManifold, duplicate, probe)
  const detector = createCollisionDetector(index)
  expect(classifyMeshTopology(index.get('self'))).toMatchObject({
    state: 'SELF_INTERSECTING',
    shellCount: 2,
  })
  expect(classifyMeshTopology(index.get('bow-tie')).state).toBe('NON_MANIFOLD')
  expect(classifyMeshTopology(index.get('duplicate-face')).state).toBe(
    'NON_MANIFOLD',
  )
  expect(
    containsMeshPoint(index.get('self'), new Vector3(0.1, 0, 0)),
  ).toBeNull()
  expect(detector.checkCollision('self', 'probe')).toMatchObject({
    state: 'UNKNOWN',
    reason: 'SELF_INTERSECTING_MESH',
    precision: 'unknown',
  })
  expect(detector.checkCollision('bow-tie', 'probe')).toMatchObject({
    state: 'UNKNOWN',
    reason: 'NON_MANIFOLD_MESH',
    precision: 'unknown',
  })
})

function minkowskiHullDepth(a: readonly Vector3[], b: readonly Vector3[]) {
  const differences = a.flatMap((pointA) =>
    b.map((pointB) => pointA.clone().sub(pointB)),
  )
  let minimum = Infinity
  for (let i = 0; i < differences.length; i++) {
    const origin = differences[i]
    for (let j = i + 1; j < differences.length; j++) {
      const edge = differences[j].clone().sub(origin)
      for (let k = j + 1; k < differences.length; k++) {
        const normal = edge.clone().cross(differences[k].clone().sub(origin))
        if (normal.lengthSq() < 1e-20) continue
        normal.normalize()
        const plane = origin.dot(normal)
        const values = differences.map((point) => point.dot(normal) - plane)
        if (Math.max(...values) < 1e-10) minimum = Math.min(minimum, plane)
        if (Math.min(...values) > -1e-10) minimum = Math.min(minimum, -plane)
      }
    }
  }
  return minimum
}

function seed(value: number) {
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0
    return value / 2 ** 32
  }
}

test('seeded transformed tetrahedra agree with independently enumerated Minkowski facets', () => {
  const random = seed(51023)
  const geometry = new TetrahedronGeometry(1)
  const corners = new Map<string, Vector3>()
  const attribute = geometry.attributes.position
  for (let i = 0; i < attribute.count; i++) {
    const p = new Vector3().fromBufferAttribute(attribute, i)
    corners.set(p.toArray().join(','), p)
  }
  expect(corners.size).toBe(4)
  for (let sample = 0; sample < 9; sample++) {
    const a = mesh('a', geometry)
    const b = mesh(
      'b',
      geometry,
      random() * 0.3,
      random() * 0.3,
      random() * 0.3,
    )
    a.rotation.set(random(), random(), random())
    b.rotation.set(random(), random(), random())
    a.scale.set(1 + random(), 0.5 + random(), 0.5 + random())
    b.scale.set(-1 - random(), 0.5 + random(), 0.5 + random())
    const index = scene(a, b)
    const first = index.get('a')
    const second = index.get('b')
    const cornersOf = (world: Matrix4) =>
      [...corners.values()].map((p) => p.clone().applyMatrix4(world))
    const expected = minkowskiHullDepth(
      cornersOf(first.world),
      cornersOf(second.world),
    )
    expect(expected).toBeGreaterThan(0)
    const result = collideMeshes(first, second)
    expect(result).toMatchObject({
      method: 'convex-sat',
      precision: 'exact',
      separationVerified: true,
    })
    expect(result.depth).toBeCloseTo(expected, 8)
    const world = second.world
      .clone()
      .setPosition(
        new Vector3()
          .setFromMatrixPosition(second.world)
          .add(result.separationVector!),
      )
    expect(
      createCollisionDetector(index).validateTransform('b', world),
    ).toEqual([])
  }
})

test('invalid volume topology preserves independently supported surface contact and crossing', () => {
  const self = mesh(
    'self',
    triangleSoup(
      new BoxGeometry(2, 2, 2),
      new BoxGeometry(2, 2, 2).translate(0.4, 0, 0.3),
    ),
  )
  const ground = mesh('ground', new BoxGeometry(8, 1, 8), 0, -1.5)
  const crossing = mesh('crossing', new PlaneGeometry(4, 4))
  const index = scene(self, ground, crossing)
  const object = index.get('self')
  const detector = createCollisionDetector(index)
  expect(classifyMeshTopology(object).state).toBe('SELF_INTERSECTING')
  expect(detector.checkCollision('self', 'ground')).toMatchObject({
    state: 'TOUCHING',
    depth: 0,
  })
  expect(detector.checkCollision('self', 'crossing').state).toBe('INTERSECTING')
  expect(
    collidePrimitiveMesh(
      {
        id: 'sphere',
        type: 'sphere',
        center: new Vector3(0, -1.2, 0),
        radius: 0.6,
      },
      object,
    ).state,
  ).toBe('INTERSECTING')
})

test('scene and primitive collision queries debit the shared computation budget', () => {
  const index = scene(mesh('a'), mesh('b', undefined, 0.5))
  const detector = createCollisionDetector(index)
  expect(classifyMeshTopology(index.get('a'), {maxBytes: 1})).toMatchObject({
    state: 'UNKNOWN',
    reason: 'BUDGET_EXCEEDED',
  })
  const shared = scopedBudget({maxCandidates: 1})
  expect(detector.checkCollisions([['a', 'b']], shared)[0].state).toBe(
    'INTERSECTING',
  )
  expect(detector.checkCollisions([['b', 'a']], shared)).toMatchObject([
    {state: 'UNKNOWN', reason: 'BUDGET_EXCEEDED'},
  ])
  expect(
    collidePrimitiveMesh(
      {id: 'sphere', type: 'sphere', center: new Vector3(), radius: 0.5},
      index.get('b'),
      {maxTriangles: 1},
    ),
  ).toMatchObject({
    state: 'UNKNOWN',
    reason: 'BUDGET_EXCEEDED',
  })
})

test('rotated box separation follows the minimum overlap in box axes', () => {
  const rotation = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 0.63)
  const normal = new Vector3(0, 1, 0).applyQuaternion(rotation)
  const a = {
    id: 'box-a',
    type: 'obb' as const,
    center: new Vector3(3, -2, 0),
    halfSize: new Vector3(2, 0.5, 1),
    rotation,
  }
  const b = {
    ...a,
    id: 'box-b',
    center: a.center.clone().addScaledVector(normal, 0.78),
  }
  const result = collidePrimitives(a, b)
  expect(result).toMatchObject({
    state: 'INTERSECTING',
    method: 'convex-sat',
    separationVerified: true,
    precision: 'exact',
  })
  expect(result.depth).toBeCloseTo(0.22, 10)
  expect(result.normal!.dot(normal)).toBeCloseTo(1, 10)
  expect(
    collidePrimitives(a, {
      ...b,
      center: b.center.clone().add(result.separationVector!),
    }).state,
  ).toBe('TOUCHING')
})

test('凹槽内壁按指定方向复核分离位移，预算不足保留未知状态', () => {
  const shape = new Shape()
  shape.moveTo(0, 0)
  for (const [x, y] of [
    [4, 0],
    [4, 1],
    [1, 1],
    [1, 4],
    [0, 4],
    [0, 0],
  ])
    shape.lineTo(x, y)
  const wall = mesh(
    'wall',
    new ExtrudeGeometry(shape, {depth: 4, bevelEnabled: false}),
  )
  const prop = mesh('prop', new BoxGeometry(0.4, 0.4, 0.4), 1.1, 2, 2)
  const index = scene(wall, prop)
  const detector = createCollisionDetector(index)
  const options = {refineDirection: new Vector3(1, 0, 0)}
  const result = detector.checkCollision('wall', 'prop', options)
  expect(result.state).toBe('INTERSECTING')
  expect(result.depth).toBeCloseTo(0.1, 6)
  expect(result.separationVerified).toBe(true)
  expect(result.precision).toBe('conservative')
  expect(
    detector.checkCollision('wall', 'prop', {...options, maxCandidates: 1})
      .state,
  ).toBe('UNKNOWN')
  expect(() =>
    detector.checkCollision('wall', 'prop', {refineDirection: new Vector3()}),
  ).toThrow()
  expect(prop.position.x).toBe(1.1)
})

test('凹角全局分离同时满足两条内壁约束，正反顺序与旋转一致', () => {
  for (const [angle, offset] of [
    [0, 0],
    [0.37, 0],
    [0.37, 1000000],
  ]) {
    const s = new Shape()
    s.moveTo(0, 0)
    for (const [x, y] of [
      [4, 0],
      [4, 1],
      [1, 1],
      [1, 4],
      [0, 4],
      [0, 0],
    ])
      s.lineTo(x, y)
    const wall = mesh(
      'wall',
      new ExtrudeGeometry(s, {depth: 4, bevelEnabled: false}),
    )
    const box = mesh('box', new BoxGeometry(0.5, 0.5, 0.5), 1.125, 1.0625, 2)
    const root = new Group()
    root.rotation.z = angle
    root.position.set(offset, -offset, offset)
    root.add(wall, box)
    const index = createSpatialIndex(createSpatialSnapshot(root))
    const detector = createCollisionDetector(index)
    const expected = new Vector3(0.125, 0.1875, 0).applyQuaternion(
      root.quaternion,
    )
    for (const sign of [1, -1]) {
      const [a, b] = sign === 1 ? ['wall', 'box'] : ['box', 'wall']
      const result = detector.checkCollision(a, b, {globalMinimum: true})
      expect(result.method).toBe('mesh-global')
      expect(
        result.separationVector!.distanceTo(
          expected.clone().multiplyScalar(sign),
        ),
      ).toBeLessThan(1e-7)
      expect(result.depth).toBeCloseTo(Math.sqrt(13) / 16, 7)
    }
    expect(
      detector.checkCollision('wall', 'box', {
        globalMinimum: true,
        maxCandidates: 1,
      }).state,
    ).toBe('UNKNOWN')
  }
})

test('全局特征缓存复用同一对象并保持不同配对的世界平移结果', () => {
  const outline = new Shape()
  outline.moveTo(0, 0)
  for (const [x, y] of [
    [2, 0],
    [2, 1],
    [1, 1],
    [1, 2],
    [0, 2],
    [0, 0],
  ])
    outline.lineTo(x, y)
  const index = scene(
    mesh(
      'stair',
      new ExtrudeGeometry(outline, {depth: 4, bevelEnabled: false}),
    ),
    mesh('near', new BoxGeometry(0.5, 0.5, 0.5), 1.125, 1.0625, 1),
    mesh('far', new BoxGeometry(0.5, 0.5, 0.5), 1.125, 1.0625, 3),
  )
  const detector = createCollisionDetector(index)
  const expected = new Vector3(0.125, 0.1875, 0)
  for (const id of ['near', 'far', 'near'])
    expect(
      detector
        .checkCollision('stair', id, {globalMinimum: true})
        .separationVector!.distanceTo(expected),
    ).toBeLessThan(1e-7)
})

test('三面凹角的全局最小平移同时接触三个内壁，内存耗尽不返回近似成功', () => {
  const xyz: number[] = []
  const inside = (v: number[]) =>
    v.every((x) => x >= 0 && x < 2) && v.some((x) => x === 0)
  for (let mask = 0; mask < 7; mask++) {
    const pos = [mask & 1, (mask >> 1) & 1, (mask >> 2) & 1]
    for (let axis = 0; axis < 3; axis++)
      for (const sign of [-1, 1]) {
        const next = pos.slice()
        next[axis] += sign
        if (inside(next)) continue
        const u = (axis + 1) % 3,
          w = (axis + 2) % 3
        for (const i of sign > 0 ? [0, 1, 3, 0, 3, 2] : [0, 3, 1, 0, 2, 3]) {
          const v = pos.slice()
          if (sign > 0) v[axis]++
          v[u] += i & 1
          v[w] += i >> 1
          xyz.push(...v)
        }
      }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(xyz, 3))
  const index = scene(
    mesh('corner', g),
    mesh('cube', new BoxGeometry(0.5, 0.5, 0.5), 1.125, 1.0625, 1.1875),
  )
  const detector = createCollisionDetector(index)
  const options = {globalMinimum: true}
  const result = detector.checkCollision('corner', 'cube', options)
  expect(result.state).toBe('INTERSECTING')
  expect(
    result.separationVector!.distanceTo(new Vector3(0.125, 0.1875, 0.0625)),
  ).toBeLessThan(1e-7)
  expect(result.depth).toBeCloseTo(Math.sqrt(14) / 16, 7)
  expect(
    detector.checkCollision('corner', 'cube', {...options, maxBytes: 32}),
  ).toMatchObject({state: 'UNKNOWN', reason: 'BUDGET_EXCEEDED'})
})

test('长阶梯锐角共顶点保持闭合，196 面整体分离与解析解一致', () => {
  const outline = new Shape()
  outline.moveTo(0, 0)
  outline.lineTo(24, 0)
  for (let y = 1; y <= 24; y++) {
    outline.lineTo(25 - y, y)
    outline.lineTo(24 - y, y)
  }
  outline.closePath()
  const geometry = new ExtrudeGeometry(outline, {depth: 4, bevelEnabled: false})
  expect(geometry.attributes.position.count / 3).toBe(196)
  const index = scene(
    mesh('stair', geometry),
    mesh('cube', new BoxGeometry(0.5, 0.5, 0.5), 23.125, 1.0625, 2),
  )
  expect(classifyMeshTopology(index.get('stair')).state).toBe('CLOSED')
  const result = createCollisionDetector(index).checkCollision(
    'stair',
    'cube',
    {globalMinimum: true},
  )
  expect(result.depth).toBeCloseTo(Math.sqrt(13) / 16, 7)
  expect(result.separationVerified).toBe(true)
})

test('96 级凹形阶梯在近距离剪枝下保持解析解并遵守候选预算', () => {
  const outline = new Shape()
  outline.moveTo(0, 0)
  outline.lineTo(96, 0)
  for (let y = 1; y <= 96; y++) {
    outline.lineTo(97 - y, y)
    outline.lineTo(96 - y, y)
  }
  outline.closePath()
  const stair = mesh(
    'stair',
    new ExtrudeGeometry(outline, {depth: 4, bevelEnabled: false}),
  )
  const cube = mesh('cube', new BoxGeometry(0.5, 0.5, 0.5), 95.125, 1.0625, 2)
  const index = scene(stair, cube)
  const detector = createCollisionDetector(index)
  const result = detector.checkCollision('stair', 'cube', {
    globalMinimum: true,
    timeoutMs: 5000,
  })
  expect(result.method).toBe('mesh-global')
  expect(result.precision).toBe('exact')
  expect(result.depth).toBeCloseTo(Math.sqrt(13) / 16, 7)
  expect(result.separationVerified).toBe(true)
  expect(
    detector.checkCollision('stair', 'cube', {
      globalMinimum: true,
      maxCandidates: 1,
    }),
  ).toMatchObject({state: 'UNKNOWN', reason: 'BUDGET_EXCEEDED'})
})

test('镜像与旋转父级下的全局分离保持刚体平移方向', () => {
  for (const [angle, offset] of [
    [0, 0],
    [0.37, 0],
    [0.37, 1000000],
  ]) {
    const s = new Shape()
    s.moveTo(0, 0)
    for (const [x, y] of [
      [4, 0],
      [4, 1],
      [1, 1],
      [1, 4],
      [0, 4],
      [0, 0],
    ])
      s.lineTo(x, y)
    const wall = mesh(
      'mirror-wall',
      new ExtrudeGeometry(s, {depth: 4, bevelEnabled: false}),
    )
    const box = mesh(
      'mirror-box',
      new BoxGeometry(0.5, 0.5, 0.5),
      1.125,
      1.0625,
      2,
    )
    const root = new Group()
    root.rotation.z = angle
    root.scale.x = -1
    root.position.set(3 + offset, -2 - offset, 1 + offset)
    root.add(wall, box)
    root.updateMatrixWorld(true)
    const index = createSpatialIndex(createSpatialSnapshot(root))
    const result = createCollisionDetector(index).checkCollision(
      'mirror-wall',
      'mirror-box',
      {globalMinimum: true},
    )
    const local = new Vector3(0.125, 0.1875, 0)
    const expected = local
      .clone()
      .transformDirection(root.matrixWorld)
      .multiplyScalar(local.length())
    expect(result.method).toBe('mesh-global')
    expect(result.separationVector!.distanceTo(expected)).toBeLessThan(1e-7)
    expect(result.depth).toBeCloseTo(Math.sqrt(13) / 16, 7)
  }
})

test('点分类器平移复用与单壳包含判断保持一致', () => {
  const container = mesh('container', new BoxGeometry(4, 4, 4))
  const probe = mesh('probe', new BoxGeometry())
  const outside = mesh('outside', new BoxGeometry(), 3)
  const index = scene(container, probe, outside)
  const epsilon = 1e-5
  const classify = pointClassifier(index.get('probe'), epsilon, budget({}))
  expect(classify(new Vector3(0, 0, 0))).toBe('inside')
  expect(classify(new Vector3(0.5 + epsilon / 2, 0, 0))).toBe('boundary')
  expect(classify(new Vector3(2, 0, 0))).toBe('outside')
  classify.translate(3, 0, 0)
  const moved = createSpatialSnapshot(mesh('moved', new BoxGeometry(), 3))
    .objects[0]
  const fresh = pointClassifier(moved, epsilon, budget({}))
  for (const point of [
    new Vector3(3, 0, 0),
    new Vector3(3.5 + epsilon / 2, 0, 0),
    new Vector3(0, 0, 0),
  ])
    expect(classify(point)).toBe(fresh(point))
  expect(classify.bounds.min.distanceTo(fresh.bounds.min)).toBe(0)
  expect(classify.bounds.max.distanceTo(fresh.bounds.max)).toBe(0)

  const containerClass = pointClassifier(
    index.get('container'),
    epsilon,
    budget({}),
  )
  expect(
    surfaceMembership(index.get('probe'), containerClass, budget({}), true),
  ).toEqual({inside: true, outside: false})
  expect(
    surfaceMembership(index.get('outside'), containerClass, budget({}), true),
  ).toEqual({inside: false, outside: true})
})

test('表面成员判断只处理绘制范围并复用临时标记', () => {
  const container = mesh('container', new BoxGeometry(10, 10, 10))
  const source = new BoxGeometry(2, 2, 2)
  source.deleteAttribute('uv')
  const positions = source.attributes.position
  const extended = new Float32Array((positions.count + 3) * 3)
  extended.set(positions.array as Float32Array)
  extended.set(
    [100, 100, 100, 101, 100, 100, 100, 101, 100],
    positions.count * 3,
  )
  source.setAttribute('position', new BufferAttribute(extended, 3))
  const indices = new Uint16Array(source.index!.count + 3)
  indices.set(source.index!.array as Uint16Array)
  indices.set(
    [positions.count, positions.count + 1, positions.count + 2],
    source.index!.count,
  )
  source.setIndex(new BufferAttribute(indices, 1))
  source.setDrawRange(0, 36)
  const index = scene(container, mesh('box', source))
  const containerClass = pointClassifier(
    index.get('container'),
    1e-5,
    budget({}),
  )
  const scratch = new Uint8Array(extended.length / 3)
  for (let i = 0; i < 2; i++)
    expect(
      surfaceMembership(
        index.get('box'),
        containerClass,
        budget({}),
        false,
        scratch,
      ),
    ).toEqual({inside: true, outside: false})
})

test('线段距离、包围盒距离与包围树遍历满足对称性和保守筛选', () => {
  const a = new Vector3(0, 0, 0),
    b = new Vector3(4, 0, 0),
    c = new Vector3(1, 0, 2),
    d = new Vector3(1, 0, 4)
  expect(segmentDistanceSq(a, b, c, d)).toBeCloseTo(4, 12)
  expect(segmentDistanceSq(c, d, a, b)).toBeCloseTo(4, 12)
  expect(
    segmentDistanceSq(
      new Vector3(0, 0, 0),
      new Vector3(1, 1, 0),
      new Vector3(0, 1, 0),
      new Vector3(1, 0, 0),
    ),
  ).toBeCloseTo(0, 12)
  expect(
    segmentDistanceSq(
      new Vector3(0, 0, 0),
      new Vector3(2, 0, 0),
      new Vector3(5, 0, 0),
      new Vector3(5, 0, 0),
    ),
  ).toBeCloseTo(9, 12)
  expect(
    segmentDistanceSq(
      new Vector3(0, 0, 0),
      new Vector3(1, 0, 0),
      new Vector3(0, 1, 0),
      new Vector3(1 + 1e-15, 1, 0),
    ),
  ).toBeCloseTo(1, 11)

  let state = 97
  const random = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    return state / 4294967296
  }
  const entries = Array.from({length: 120}, (_, i) => {
    const x = (random() - 0.5) * 20,
      y = (random() - 0.5) * 20,
      z = (random() - 0.5) * 20
    const p = new Vector3(x, y, z)
    return {
      id: i,
      box: boundsOfSegment(p, new Vector3(x + 0.5, y + 0.25, z - 0.1)),
    }
  })
  for (let i = 0; i < entries.length; i++)
    for (const j of [(i + 1) % entries.length, (i * 7) % entries.length])
      expect(boxDistanceSq(entries[i].box, entries[j].box)).toBeCloseTo(
        boxDistanceSq(entries[j].box, entries[i].box),
        12,
      )
  const tree = buildBoxTree(
    entries.map((entry) => ({box: entry.box, value: entry})),
  )
  for (const [qx, qy, qz, radius] of [
    [0, 0, 0, 2],
    [7.5, -3.25, 4, 1.5],
    [-8, 6, -7, 0.5],
  ] as const) {
    const query = boundsOfSegment(
      new Vector3(qx, qy, qz),
      new Vector3(qx + 0.2, qy - 0.1, qz + 0.15),
    )
    const found: number[] = []
    visitBoxTree(tree, query, radius * radius, (entry) => found.push(entry.id))
    const expected = entries
      .filter((entry) => boxDistanceSq(entry.box, query) <= radius * radius)
      .map((entry) => entry.id)
    expect(found.sort((x, y) => x - y)).toEqual(expected.sort((x, y) => x - y))
  }
})

test('热缓存点分类在射线遍历中耗尽预算后可再次查询', () => {
  const o = createSpatialSnapshot(new Mesh(new SphereGeometry(1, 32, 16)))
    .objects[0]
  const center = new Vector3()
  expect(containsMeshPoint(o, center)).toBe(true)
  expect(containsMeshPoint(o, center, {maxTriangles: 1})).toBeNull()
  expect(containsMeshPoint(o, center)).toBe(true)
})
