import {BoxGeometry, Group, Matrix4, Mesh, PerspectiveCamera} from 'three'
import type {Object3D} from 'three'
import {
  SPATIAL_QUERY_OPERATIONS,
  SPATIAL_SOLVE_OPERATIONS,
  assertSpatialProposalFresh,
  createSpatialCommandEngine,
} from '../commandEngine'
import type {SpatialApplyHostResult, SpatialCommandHost} from '../commandEngine'
import type {SpatialCaptureEnvelope} from '../dto'
import {createSpatialSnapshot} from '../snapshot'
import {SpatialError} from '../types'

type Fixture = ReturnType<typeof createFixture>

function createFixture() {
  const floor = new Mesh(new BoxGeometry(20, 1, 20))
  floor.userData.spatialId = 'floor'
  floor.position.y = -0.5
  const cube = new Mesh(new BoxGeometry(1, 1, 1))
  cube.userData.spatialId = 'cube'
  cube.position.set(0, 5, 0)
  const neighbor = new Mesh(new BoxGeometry(1, 1, 1))
  neighbor.userData.spatialId = 'neighbor'
  neighbor.position.set(1, 5, 0)
  const parent = new Group()
  parent.userData.spatialId = 'parent'
  parent.position.set(4, 3, 0)
  const child = new Mesh(new BoxGeometry(1, 1, 1))
  child.userData.spatialId = 'child'
  child.position.set(0, 2, 0)
  parent.add(child)
  const roots = [floor, cube, neighbor, parent]
  const targets = new Map<string, Object3D>([
    ['floor', floor],
    ['cube', cube],
    ['neighbor', neighbor],
    ['parent', parent],
    ['child', child],
  ])
  const camera = new PerspectiveCamera(60, 1, 0.1, 100)
  camera.position.set(0, 5, 10)
  camera.lookAt(0, 5, 0)
  camera.updateMatrixWorld(true)
  let revision = 1
  const scene = 'local-i4-test'
  const incarnation = 'inc-1'

  function capture(
    request: Parameters<SpatialCommandHost['capture']>[0],
  ): SpatialCaptureEnvelope {
    for (const object of targets.values()) object.updateMatrixWorld(true)
    const snapshot = createSpatialSnapshot(roots, {
      ...request.budget,
      time: request.time ?? 0,
      sceneVersion: String(revision),
      id: (node) => {
        const id = node.userData.spatialId
        if (typeof id !== 'string') throw new Error('missing test id')
        return id
      },
      authority: {
        sceneId: JSON.stringify([scene, incarnation]),
        resource: (mesh) => ({
          id: 'resource:' + mesh.userData.spatialId,
          geometryRevision: 'g1',
          materialRevision: 'm1',
        }),
      },
    })
    return Object.freeze({
      snapshot,
      cursor: Object.freeze({scene, incarnation, revision}),
      items: Object.freeze(
        [
          ['floor', undefined],
          ['cube', undefined],
          ['neighbor', undefined],
          ['parent', undefined],
          ['child', 'parent'],
        ].map(([uid, parentId]) =>
          Object.freeze({
            uid: uid!,
            ...(parentId ? {parent: parentId} : {}),
            dynamic: false,
            positive: true,
            operations: Object.freeze(['position', 'rotate', 'scale']),
          }),
        ),
      ),
    })
  }

  const host: SpatialCommandHost = {
    capture,
    camera(id) {
      return id === 'main' ? camera : undefined
    },
    async apply(proposal, request): Promise<SpatialApplyHostResult> {
      const fresh = capture({
        expectedRevision: request.expectedRevision,
        budget: {timeoutMs: 5000},
      })
      if (fresh.cursor.revision !== request.expectedRevision)
        throw new SpatialError('STALE_SNAPSHOT', 'revision')
      assertSpatialProposalFresh(proposal, fresh)
      if (request.mode === 'preflight')
        return {
          status: 'previewed',
          revision: fresh.cursor.revision,
          result: {valid: true, objects: proposal.transforms.length},
          capture: fresh,
        }
      for (const transform of proposal.transforms) {
        const object = targets.get(transform.uid)
        if (!object) throw new SpatialError('OBJECT_NOT_FOUND', transform.uid)
        const position = transform.props.position
        const rotation = transform.props.rotation
        const scale = transform.props.scale
        if (position)
          for (const axis of ['x', 'y', 'z'] as const)
            if (position[axis] !== undefined)
              object.position[axis] = position[axis]
        if (rotation)
          for (const axis of ['x', 'y', 'z'] as const)
            if (rotation[axis] !== undefined)
              object.rotation[axis] = rotation[axis]
        if (scale)
          for (const axis of ['x', 'y', 'z'] as const)
            if (scale[axis] !== undefined) object.scale[axis] = scale[axis]
        object.updateMatrixWorld(true)
      }
      revision += 1
      return {
        status: 'committed',
        revision,
        result: {
          scope: {reads: [], writes: proposal.transforms.map((t) => t.uid)},
          reversible: true,
          receipt: {revision},
        },
        capture: capture({budget: {timeoutMs: 5000}}),
      }
    },
  }

  return {
    engine: createSpatialCommandEngine(host),
    capture,
    host,
    targets,
    cube,
    neighbor,
    child,
    parent,
    camera,
    get revision() {
      return revision
    },
  }
}

test('空间查询保留只读快照、稳定命中并支持需求中的别名', async () => {
  const fixture = createFixture()
  const bounds = await fixture.engine.query({
    operation: 'getWorldBounds',
    input: {objectId: 'cube'},
    expectedRevision: 1,
  })
  expect(bounds.status).toBe('ok')
  expect(bounds.revision).toBe(1)
  expect(bounds.snapshot.objects).toBeGreaterThanOrEqual(4)
  expect(bounds.result).toMatchObject({
    aabb: {
      min: {x: -0.5, y: 4.5, z: -0.5},
      max: {x: 0.5, y: 5.5, z: 0.5},
    },
  })

  const hit = await fixture.engine.query({
    operation: 'raycast',
    input: {
      ray: {
        origin: {x: 0, y: 10, z: 0},
        direction: {x: 0, y: -1, z: 0},
      },
    },
  })
  expect(hit.result).toMatchObject({
    objectId: 'cube',
    distance: 4.5,
    geometryId: 'resource:cube',
  })

  const all = await fixture.engine.query({
    operation: 'raycastBatch',
    input: {
      rays: [
        {
          origin: {x: 0, y: 10, z: 0},
          direction: {x: 0, y: -1, z: 0},
        },
        {
          origin: {x: 1, y: 10, z: 0},
          direction: {x: 0, y: -1, z: 0},
        },
      ],
    },
  })
  expect(
    (all.result as Array<{objectId: string}>).map((item) => item.objectId),
  ).toEqual(['cube', 'neighbor'])

  const nearest = await fixture.engine.query({
    operation: 'nearestObject',
    input: {point: {x: 0.2, y: 7, z: 0}},
  })
  expect(nearest.result).toMatchObject({objectId: 'cube'})

  const combined = await fixture.engine.query({
    operation: 'getCombinedBounds',
    input: {objectIds: ['cube', 'neighbor']},
  })
  expect(combined.status).toBe('ok')
  expect(combined.result).toMatchObject({
    min: {x: -0.5, y: 4.5},
    max: {x: 1.5, y: 5.5},
  })

  const region = await fixture.engine.query({
    operation: 'findObjectsInRegion',
    input: {
      box: {
        min: {x: -0.6, y: 4.4, z: -0.6},
        max: {x: 0.25, y: 5.6, z: 0.6},
      },
    },
  })
  expect(region.result).toEqual([
    expect.objectContaining({
      objectId: 'cube',
      geometryId: 'resource:cube',
      visible: true,
    }),
  ])

  const point = await fixture.engine.query({
    operation: 'containsPoint',
    input: {objectId: 'cube', point: {x: 0, y: 5, z: 0}},
  })
  expect(point.result).toBe(true)

  const spatial = await fixture.engine.query({
    operation: 'distanceToSurface',
    input: {objectId: 'cube', point: {x: 0, y: 8, z: 0}},
  })
  expect(spatial.result).toBeCloseTo(2.5)
})

test('碰撞别名区分接触、相交、安全间距和包含结果', async () => {
  const fixture = createFixture()
  const touching = await fixture.engine.query({
    operation: 'checkCollision',
    input: {a: 'cube', b: 'neighbor'},
  })
  expect(touching.result).toMatchObject({state: 'TOUCHING', distance: 0})

  const overlaps = await fixture.engine.query({
    operation: 'findOverlaps',
    input: {objectId: 'cube'},
  })
  expect(overlaps.result).toEqual([
    expect.objectContaining({a: 'cube', b: 'neighbor', state: 'TOUCHING'}),
  ])

  const clearance = await fixture.engine.query({
    operation: 'checkClearance',
    input: {objectId: 'cube', clearance: 0.25},
  })
  expect(clearance.result).toEqual(
    expect.arrayContaining([
      expect.objectContaining({a: 'cube', b: 'neighbor', state: 'TOUCHING'}),
    ]),
  )

  const pairs = await fixture.engine.query({
    operation: 'checkCollisions',
    input: {pairs: [['cube', 'floor']]},
  })
  const pairResults = pairs.result as Array<Record<string, unknown>>
  expect(pairResults).toHaveLength(1)
  expect(pairResults[0]).toMatchObject({state: 'SEPARATED'})

  const inside = await fixture.engine.query({
    operation: 'containsPoint',
    input: {objectId: 'floor', point: {x: 0, y: -0.5, z: 0}},
  })
  expect(inside.result).toBe(true)
})

test('摄影机查询使用真实 PerspectiveCamera 并严格区分覆盖率和像素预算', async () => {
  const fixture = createFixture()
  const camera = {cameraId: 'main'}
  const projected = await fixture.engine.query({
    operation: 'projectPoint',
    input: {camera, point: {x: 0, y: 5, z: 0}},
  })
  const ndc = (projected.result as {ndc: {x: number; y: number}}).ndc
  expect(ndc.x).toBeCloseTo(0, 6)
  expect(ndc.y).toBeCloseTo(0, 6)

  const screen = await fixture.engine.query({
    operation: 'getScreenBounds',
    input: {camera, objectIds: ['cube']},
  })
  expect(screen.result).toMatchObject({
    inFrustum: true,
    cropped: {left: false, right: false, top: false, bottom: false},
  })

  const visibility = await fixture.engine.query({
    operation: 'analyzeVisibility',
    input: {camera, objectIds: ['cube'], width: 32, height: 32},
  })
  expect(visibility.result).toMatchObject({
    method: 'cpu',
    width: 32,
    height: 32,
  })

  const coverage = await fixture.engine.query({
    operation: 'measureScreenCoverage',
    input: {camera, objectId: 'cube', width: 32, height: 32},
  })
  expect(typeof coverage.result).toBe('number')
  expect(coverage.result as number).toBeGreaterThan(0)
  expect(coverage.result as number).toBeLessThanOrEqual(1)

  const occluders = await fixture.engine.query({
    operation: 'findOccluders',
    input: {camera, objectId: 'cube', width: 32, height: 32},
  })
  expect(occluders.result).toEqual([])

  await expect(
    fixture.engine.query({
      operation: 'measureScreenCoverage',
      input: {
        camera,
        objectId: 'cube',
        width: 32,
        height: 32,
        renderer: true,
      },
    }),
  ).rejects.toMatchObject({code: 'CAPABILITY_UNAVAILABLE'})

  await expect(
    fixture.engine.query({
      operation: 'analyzeVisibility',
      input: {
        camera,
        objectIds: ['cube'],
        width: 32,
        height: 32,
        renderer: 'yes',
      },
    }),
  ).rejects.toMatchObject({code: 'INVALID_INPUT'})

  await expect(
    fixture.engine.query({
      operation: 'cameraTimeline',
      input: {
        camera,
        objectIds: ['cube'],
        start: 0,
        end: 1,
        step: 0.5,
        width: 4096,
        height: 4096,
      },
    }),
  ).rejects.toMatchObject({code: 'BUDGET_EXCEEDED'})

  await expect(
    fixture.engine.query({
      operation: 'diagnostics',
      input: {
        cameras: [
          {
            camera,
            targets: ['cube'],
            visibility: {width: 4096, height: 4096},
          },
        ],
      },
    }),
  ).rejects.toMatchObject({code: 'BUDGET_EXCEEDED'})
})

test('求解落地与对齐只返回完整提案，原场景在提交前保持不变', async () => {
  const fixture = createFixture()
  const solved = await fixture.engine.solve({
    operation: 'dropToGround',
    input: {objectId: 'cube', supportId: 'floor'},
    expectedRevision: 1,
  })
  expect(solved.status).toBe('placed')
  expect(solved.revision).toBe(1)
  expect(solved.result).toMatchObject({status: 'placed', objectId: 'cube'})
  expect(solved.proposal).toMatchObject({
    schemaVersion: 'db01.i4/1',
    apiVersion: 1,
    kind: 'spatial-proposal',
    status: 'placed',
    changed: true,
    operation: 'dropToGround',
    cursor: {scene: 'local-i4-test', incarnation: 'inc-1', revision: 1},
  })
  expect(solved.proposal?.transforms).toEqual([
    {uid: 'cube', props: {position: {y: 0.5}}},
  ])
  expect(solved.proposal?.objects).toMatchObject([
    {
      objectId: 'cube',
      status: 'placed',
      world: new Matrix4().makeTranslation(0, 0.5, 0).toArray(),
      localTRS: expect.any(Object),
      supportId: 'floor',
      supportIds: ['floor'],
    },
  ])
  expect(fixture.cube.position.toArray()).toEqual([0, 5, 0])
  expect(fixture.revision).toBe(1)

  const proposal = solved.proposal!
  const preview = await fixture.engine.apply({
    proposal,
    expectedRevision: 1,
    mode: 'preflight',
  })
  expect(preview.status).toBe('previewed')
  expect(preview.revision).toBe(1)
  expect(fixture.cube.position.toArray()).toEqual([0, 5, 0])
  expect(fixture.revision).toBe(1)

  const committed = await fixture.engine.apply({
    proposal,
    expectedRevision: 1,
    mode: 'submit',
  })
  expect(committed.status).toBe('committed')
  expect(committed.revision).toBe(2)
  expect(committed.result).toMatchObject({
    reversible: true,
    receipt: {revision: 2},
  })
  expect(fixture.cube.position.y).toBeCloseTo(0.5)
  expect(fixture.revision).toBe(2)

  await expect(
    fixture.engine.apply({proposal, expectedRevision: 1}),
  ).rejects.toMatchObject({code: 'STALE_SNAPSHOT'})

  fixture.neighbor.position.y = 7
  const aligned = await fixture.engine.solve({
    operation: 'alignObjects',
    input: {objectIds: ['cube', 'neighbor'], axis: 'y', anchor: 'center'},
  })
  expect(aligned.status).toBe('COMPLETE')
  expect(aligned.proposal?.transforms.map((item) => item.uid)).toEqual([
    'cube',
    'neighbor',
  ])
  expect(aligned.proposal?.transforms[0]?.props.position?.y).toBeCloseTo(3.75)
  expect(aligned.proposal?.transforms[1]?.props.position?.y).toBeCloseTo(3.75)
  expect(fixture.neighbor.position.y).toBe(7)
})

test('多层级组合、相机取景和布局求解接入真实几何并拒绝过期提案', async () => {
  const fixture = createFixture()
  const child = await fixture.engine.solve({
    operation: 'dropToGround',
    input: {objectId: 'child', supportId: 'floor'},
    expectedRevision: 1,
  })
  expect(child.status).toBe('placed')
  expect(child.proposal?.transforms).toEqual([
    {uid: 'child', props: {position: {y: -2.5}}},
  ])
  expect(fixture.child.position.y).toBe(2)
  expect(fixture.parent.position.y).toBe(3)

  const layout = await fixture.engine.solve({
    operation: 'solveLayout',
    input: {
      objectIds: ['cube', 'neighbor'],
      region: {
        min: {x: -3, y: 0, z: -3},
        max: {x: 3, y: 1, z: 3},
      },
      supportId: 'floor',
      step: 1,
      clearance: 0.1,
      maxCandidates: 100,
    },
  })
  expect(layout.status).toBe('COMPLETE')
  expect(layout.proposal?.transforms).toHaveLength(2)
  expect(layout.proposal?.dependencies.objects.length).toBeGreaterThanOrEqual(4)
  expect(fixture.cube.position.toArray()).toEqual([0, 5, 0])
  expect(fixture.neighbor.position.toArray()).toEqual([1, 5, 0])

  const free = await fixture.engine.query({
    operation: 'findFreeSpace',
    input: {
      dimensions: {x: 0.5, y: 0.5, z: 0.5},
      region: {
        min: {x: -4, y: 0, z: -4},
        max: {x: 4, y: 1, z: 4},
      },
      supportId: 'floor',
      step: 1,
      maxCandidates: 100,
    },
  })
  expect(free.status).toBe('FOUND')
  expect(free.result).toMatchObject({status: 'FOUND'})

  const camera = {cameraId: 'main'}
  const fit = await fixture.engine.solve({
    operation: 'fitCameraToObjects',
    input: {camera, objectIds: ['cube', 'neighbor'], safeMargin: 0.1},
  })
  expect(fit.status).toBe('ok')
  expect(fit.proposal).toBeUndefined()
  expect(fit.result).toMatchObject({fits: true})

  const distance = await fixture.engine.solve({
    operation: 'suggestCameraDistance',
    input: {camera, objectIds: ['cube', 'neighbor']},
  })
  expect(typeof distance.result).toBe('number')
  expect(distance.result as number).toBeGreaterThan(0)

  const suggested = await fixture.engine.solve({
    operation: 'suggestCameraTransform',
    input: {camera, objectIds: ['cube', 'neighbor'], width: 24, height: 24},
  })
  expect(suggested.status).toBe('ok')
  expect(suggested.result).toMatchObject({best: expect.any(Object)})

  const candidates = await fixture.engine.solve({
    operation: 'evaluateCameraCandidates',
    input: {
      cameraIds: ['main'],
      objectIds: ['cube', 'neighbor'],
      width: 24,
      height: 24,
    },
  })
  expect(candidates.status).toBe('ok')
  expect(candidates.result).toHaveLength(1)

  await expect(
    fixture.engine.solve({
      operation: 'suggestCameraTransform',
      input: {
        camera,
        objectIds: ['cube'],
        renderer: true,
      },
    }),
  ).rejects.toMatchObject({code: 'CAPABILITY_UNAVAILABLE'})

  const staleProposal = child.proposal!
  fixture.cube.position.x = 0.25
  await expect(
    fixture.engine.apply({proposal: staleProposal, expectedRevision: 1}),
  ).rejects.toMatchObject({code: 'STALE_SNAPSHOT'})
})

test('预算、取消、空提案和未知操作使用结构化错误', async () => {
  const fixture = createFixture()
  for (const budget of [
    {timeoutMs: 0},
    {timeoutMs: 2_147_483_648},
    {maxTriangles: 50_000_001},
    {maxCandidates: 0},
    {maxBytes: 0},
    {maxBytes: 4_294_967_297},
  ])
    await expect(
      fixture.engine.query({operation: 'bounds', budget}),
    ).rejects.toMatchObject({code: 'INVALID_INPUT'})

  await expect(
    fixture.engine.query(
      {operation: 'bounds', input: {objectId: 'cube'}},
      {signal: AbortSignal.abort()},
    ),
  ).rejects.toMatchObject({code: 'ABORTED'})

  await expect(
    fixture.engine.query({operation: 'notRegistered'}),
  ).rejects.toMatchObject({code: 'INVALID_INPUT'})

  await expect(
    fixture.engine.apply({
      proposal: {
        schemaVersion: 'db01.i4/1',
        apiVersion: 1,
        kind: 'spatial-proposal',
        status: 'placed',
        changed: false,
        operation: 'dropToGround',
        cursor: {scene: 'local-i4-test', incarnation: 'inc-1', revision: 1},
        dependencies: JSON.parse(
          JSON.stringify(fixture.capture({budget: {timeoutMs: 5000}}).snapshot),
        ),
        objects: [],
        transforms: [],
      },
      expectedRevision: 1,
    }),
  ).rejects.toMatchObject({code: 'INVALID_INPUT'})
})

test('空间查询命令覆盖全部已冻结操作且只返回可序列化结果', async () => {
  const fixture = createFixture()
  const camera = {cameraId: 'main'}
  const rayInput = {
    origin: {x: 0, y: 10, z: 0},
    direction: {x: 0, y: -1, z: 0},
  }
  const box = {
    min: {x: -0.6, y: 4.4, z: -0.6},
    max: {x: 0.25, y: 5.6, z: 0.6},
  }
  function inputFor(operation: string): Record<string, unknown> {
    switch (operation) {
      case 'getBounds':
      case 'getWorldBounds':
      case 'closestPoint':
        return operation === 'closestPoint'
          ? {objectId: 'cube', point: {x: 0, y: 8, z: 0}}
          : {objectId: 'cube'}
      case 'getCombinedBounds':
        return {objectIds: ['cube', 'neighbor']}
      case 'bounds':
        return {objectId: 'cube', mode: 'local'}
      case 'raycast':
      case 'raycastAll':
        return {ray: rayInput}
      case 'raycastBatch':
        return {rays: [rayInput]}
      case 'nearestObject':
      case 'nearestObjects':
        return {point: {x: 0.2, y: 7, z: 0}}
      case 'distanceBetween':
      case 'intersects':
        return {a: 'cube', b: 'neighbor'}
      case 'distanceToSurface':
        return {objectId: 'cube', point: {x: 0, y: 8, z: 0}}
      case 'queryBox':
      case 'findObjectsInRegion':
        return {box}
      case 'querySphere':
        return {
          sphere: {center: {x: 0, y: 5, z: 0}, radius: 0.75},
        }
      case 'queryRadius':
        return {point: {x: 0, y: 5, z: 0}, radius: 0.75}
      case 'findObjectsInDirection':
        return {origin: {x: 0, y: 10, z: 0}, direction: {x: 0, y: -1, z: 0}}
      case 'containsPoint':
        return {objectId: 'cube', point: {x: 0, y: 5, z: 0}}
      case 'containsObject':
        return {outer: 'floor', inner: 'cube'}
      case 'checkCollision':
      case 'collision':
        return {a: 'cube', b: 'neighbor'}
      case 'checkCollisions':
      case 'collisions':
        return {}
      case 'findOverlaps':
      case 'overlaps':
      case 'findIntersections':
      case 'intersections':
        return {objectId: 'cube'}
      case 'checkClearance':
      case 'clearance':
        return {objectId: 'cube', clearance: 0.1}
      case 'validateTransform':
        return {
          objectId: 'cube',
          world: new Matrix4().makeTranslation(0, 0.5, 0).toArray(),
        }
      case 'projectPoint':
      case 'unprojectPoint':
        return {
          camera,
          ...(operation === 'projectPoint'
            ? {point: {x: 0, y: 5, z: 0}}
            : {ndc: {x: 0, y: 0, z: 0}}),
        }
      case 'screenRay':
        return {camera, ndc: {x: 0, y: 0}}
      case 'getScreenBounds':
      case 'screenBounds':
        return {camera, objectIds: ['cube']}
      case 'isInFrustum':
        return {camera, objectId: 'cube'}
      case 'analyzeVisibility':
      case 'visibility':
      case 'analyzeOcclusion':
      case 'occlusion':
        return {camera, objectIds: ['cube'], width: 16, height: 16}
      case 'findOccluders':
      case 'occluders':
      case 'measureScreenCoverage':
      case 'screenCoverage':
        return {camera, objectId: 'cube', width: 16, height: 16}
      case 'composition':
        return {camera, objectIds: ['cube'], width: 16, height: 16}
      case 'diagnostics':
        return {options: {allowed: [['cube', 'neighbor']]}}
      case 'findFreeSpace':
        return {
          dimensions: {x: 0.25, y: 0.25, z: 0.25},
          region: box,
          supportId: 'floor',
          step: 0.25,
          maxCandidates: 40,
        }
      case 'findPlacementCandidates':
        return {
          dimensions: {x: 0.25, y: 0.25, z: 0.25},
          region: box,
          supportId: 'floor',
          step: 0.25,
          maxCandidates: 40,
          limit: 2,
        }
      case 'findAvailableSurface':
        return {
          objectId: 'cube',
          region: box,
          supportId: 'floor',
          step: 0.25,
          maxCandidates: 40,
        }
      case 'cameraTimeline':
        return {
          camera,
          objectIds: ['cube'],
          start: 0,
          end: 1,
          step: 0.5,
          width: 8,
          height: 8,
          maxSamples: 8,
        }
      default:
        throw new Error(`missing query test input ${operation}`)
    }
  }

  for (const operation of SPATIAL_QUERY_OPERATIONS) {
    const result = await fixture.engine.query({
      operation,
      input: inputFor(operation),
    })
    expect(result).toMatchObject({
      schemaVersion: 'db01.i4/1',
      apiVersion: 1,
      command: 'spatial.query',
      operation,
      snapshot: {
        scene: 'local-i4-test',
        incarnation: 'inc-1',
        revision: 1,
      },
    })
  }
  expect(fixture.cube.position.toArray()).toEqual([0, 5, 0])
  expect(fixture.revision).toBe(1)
})

test('空间求解命令覆盖全部已冻结操作且原场景保持不变', async () => {
  const fixture = createFixture()
  const camera = {cameraId: 'main'}
  const region = {
    min: {x: -3, y: 0, z: -3},
    max: {x: 3, y: 1, z: 3},
  }
  function inputFor(operation: string): Record<string, unknown> {
    switch (operation) {
      case 'findGround':
        return {point: {x: 0, y: 10, z: 0}}
      case 'dropToGround':
      case 'placeOnSurface':
      case 'snapToSurface':
      case 'snapToVertex':
      case 'snapToEdge':
      case 'snapToFace':
      case 'alignToNormal':
      case 'placeAgainstWall':
        return {objectId: 'cube', supportId: 'floor'}
      case 'alignObjects':
      case 'distributeObjects':
      case 'spaceObjects':
        return {
          objectIds: ['cube', 'neighbor'],
          axis: 'x',
          ...(operation === 'spaceObjects' ? {spacing: 0.25} : {}),
        }
      case 'arrangeGrid':
        return {
          objectIds: ['cube', 'neighbor'],
          columns: 2,
          axes: ['x', 'z'],
        }
      case 'solveLayout':
        return {
          objectIds: ['cube', 'neighbor'],
          region,
          supportId: 'floor',
          step: 1,
          maxCandidates: 100,
        }
      case 'fitCameraToObjects':
      case 'suggestCameraDistance':
        return {camera, objectIds: ['cube', 'neighbor'], safeMargin: 0.1}
      case 'suggestCameraTransform':
        return {camera, objectIds: ['cube', 'neighbor'], width: 16, height: 16}
      case 'evaluateCameraCandidates':
        return {
          cameraIds: ['main'],
          objectIds: ['cube', 'neighbor'],
          width: 16,
          height: 16,
        }
      default:
        throw new Error(`missing solve test input ${operation}`)
    }
  }

  for (const operation of SPATIAL_SOLVE_OPERATIONS) {
    const result = await fixture.engine.solve({
      operation,
      input: inputFor(operation),
    })
    expect(result).toMatchObject({
      schemaVersion: 'db01.i4/1',
      apiVersion: 1,
      command: 'spatial.solve',
      operation,
      snapshot: {
        scene: 'local-i4-test',
        incarnation: 'inc-1',
        revision: 1,
      },
    })
  }
  expect(fixture.cube.position.toArray()).toEqual([0, 5, 0])
  expect(fixture.neighbor.position.toArray()).toEqual([1, 5, 0])
  expect(fixture.child.position.toArray()).toEqual([0, 2, 0])
  expect(fixture.revision).toBe(1)
})
