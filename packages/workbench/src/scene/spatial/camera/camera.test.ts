import {
  Bone,
  BoxGeometry,
  BufferAttribute,
  DataTexture,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  RGBAFormat,
  RepeatWrapping,
  Scene,
  Skeleton,
  SkinnedMesh,
  Vector2,
  Vector3,
} from 'three'
import {createSpatialSnapshot} from '../snapshot'
import {createSpatialIndex} from '../spatialIndex'
import {scopedBudget} from '../types'
import {createCameraAnalyzer} from './index'

function plane(
  id: string,
  width: number,
  height: number,
  z: number,
  material = new MeshBasicMaterial(),
) {
  const object = new Mesh(new PlaneGeometry(width, height), material)
  object.position.z = z
  object.userData.spatialId = id
  return object
}

function analyzer(scene: Scene) {
  return createCameraAnalyzer(createSpatialIndex(createSpatialSnapshot(scene)))
}

test('projects with parent transforms and clips near, far and screen edges without changing camera', () => {
  const scene = new Scene()
  const near = plane('near', 1, 1, -0.9)
  const far = plane('far', 1, 1, -20)
  const crossing = new Mesh(new BoxGeometry(2, 2, 1), new MeshBasicMaterial())
  crossing.userData.spatialId = 'crossing'
  crossing.position.set(3.5, 0, -1.3)
  scene.add(near, far, crossing)
  const parent = new Group()
  const camera = new PerspectiveCamera(90, 1, 1, 10)
  parent.position.x = 2
  camera.position.x = 0.5
  parent.add(camera)
  const before = camera.matrixWorld.clone()
  const view = analyzer(scene)
  const point = new Vector3(2.5, 0, -3)
  const projected = view.projectPoint(camera, point)
  expect(projected.screen!.toArray()).toEqual([0.5, 0.5])
  expect(
    view.unprojectPoint(camera, projected.ndc!).distanceTo(point),
  ).toBeLessThan(1e-10)
  expect(view.screenRay(camera, new Vector2()).origin.toArray()).toEqual([
    2.5, 0, 0,
  ])
  expect(view.getScreenBounds(camera, ['near']).cropped.near).toBe(true)
  expect(view.getScreenBounds(camera, ['far']).cropped.far).toBe(true)
  const screen = view.getScreenBounds(camera, ['crossing'])
  expect(screen.cropped).toMatchObject({near: true, right: true})
  expect(screen.bounds?.right).toBe(1)
  expect(view.isInFrustum(camera, 'crossing')).toBe(true)
  expect(view.isInFrustum(camera, 'far')).toBe(false)
  expect(camera.matrixWorld.equals(before)).toBe(true)
})

test('computes coverage and occlusion from the same pixel grid with an independent reference', () => {
  const scene = new Scene()
  const target = plane('subject', 2, 2, -4)
  const block = plane('block', 1, 2, -3)
  block.position.x = -0.5
  const hidden = plane('hidden', 4, 4, -2)
  hidden.visible = false
  const transparent = plane(
    'transparent',
    4,
    4,
    -2,
    new MeshBasicMaterial({transparent: true, opacity: 0.6}),
  )
  scene.add(target, block, hidden, transparent, plane('behind', 2, 2, 1))
  const view = analyzer(scene)
  const camera = new OrthographicCamera(-2, 2, 2, -2, 0.5, 10)
  const result = view.analyzeVisibility(camera, ['subject', 'behind'], {
    width: 32,
    height: 32,
  })
  expect(result).toMatchObject({method: 'cpu', width: 32, height: 32})
  expect(result.subjects[0]).toMatchObject({
    objectId: 'subject',
    visiblePixels: 128,
    referencePixels: 256,
    occlusion: 0.5,
    coverage: 0.125,
    screenBounds: {left: 0.25, right: 0.75, top: 0.25, bottom: 0.75},
    visibleScreenBounds: {left: 0.5, right: 0.75},
    occluders: [{objectId: 'block', pixels: 128, fraction: 0.5}],
  })
  expect(result.subjects[1]).toMatchObject({
    visiblePixels: 0,
    referencePixels: 0,
    occlusion: null,
  })
  const offAxis = view.screenRay(camera, new Vector2(0.5, -0.5))
  expect(offAxis.origin.distanceTo(new Vector3(1, -1, -0.5))).toBeLessThan(
    1e-10,
  )
  expect(offAxis.direction.toArray()).toEqual([0, 0, -1])
})

test('evaluates alpha tested textures and side policy on the isolated and combined masks', () => {
  const scene = new Scene()
  const map = new DataTexture(
    new Uint8Array([255, 255, 255, 0, 255, 255, 255, 255]),
    2,
    1,
    RGBAFormat,
  )
  const blocker = plane(
    'cutout',
    2,
    2,
    -3,
    new MeshBasicMaterial({
      map,
      transparent: true,
      alphaTest: 0.5,
      side: DoubleSide,
    }),
  )
  blocker.rotateY(Math.PI)
  const frontOnly = plane('reverse', 2, 2, -2)
  frontOnly.rotateY(Math.PI)
  scene.add(plane('subject', 2, 2, -4), blocker, frontOnly)
  const view = analyzer(scene)
  const camera = new OrthographicCamera(-2, 2, 2, -2, 0.5, 10)
  const {subjects} = view.analyzeOcclusion(
    camera,
    ['subject', 'cutout', 'reverse'],
    {width: 32, height: 32},
  )
  expect(
    subjects.map(({visiblePixels, referencePixels}) => [
      visiblePixels,
      referencePixels,
    ]),
  ).toEqual([
    [128, 256],
    [128, 128],
    [0, 0],
  ])
  expect(subjects[0].occluders[0].objectId).toBe('cutout')
})

function character() {
  const shape = new BoxGeometry(1, 2, 0.3)
  const count = shape.getAttribute('position').count
  shape.setAttribute(
    'skinIndex',
    new BufferAttribute(new Uint16Array(count * 4), 4),
  )
  const weights = new Float32Array(count * 4)
  for (let i = 0; i < count; i++) weights[4 * i] = 1
  shape.setAttribute('skinWeight', new BufferAttribute(weights, 4))
  const mesh = new SkinnedMesh(shape, new MeshBasicMaterial())
  mesh.userData.spatialId = 'actor'
  mesh.position.z = -3
  const bones = [
    ['Hips', 0, 0, 0],
    ['Head', 0, 0.7, 0],
    ['HeadTopEnd', 0, 1, 0],
    ['LeftEye', -0.15, 0.75, 0.15],
    ['RightEye', 0.15, 0.75, 0.15],
    ['LeftShoulder', -0.35, 0.45, 0],
    ['RightShoulder', 0.35, 0.45, 0],
    ['LeftFoot', -0.2, -0.96, 0],
    ['RightFoot', 0.2, -0.96, 0],
  ] as const
  const skeleton = bones.map(([name, x, y, z]) => {
    const bone = new Bone()
    bone.name = name
    bone.position.set(x, y, z)
    mesh.add(bone)
    return bone
  })
  mesh.updateMatrixWorld(true)
  mesh.bind(new Skeleton(skeleton))
  return mesh
}

test('reads posed landmarks and ranks multi-subject camera framing without updating the original camera', () => {
  const scene = new Scene()
  const actor = character()
  const other = plane('other', 0.5, 0.5, -3)
  other.position.x = 1
  const blocker = plane('block', 0.4, 0.4, -2)
  blocker.position.y = 0.75
  scene.add(actor, other, blocker)
  const view = analyzer(scene)
  const camera = new OrthographicCamera(-2, 2, 0.9, -1.2, 0.1, 20)
  const composition = view.analyzeCharacterFraming(camera, ['actor', 'other'])
  expect(composition.subjects[0]).toMatchObject({
    objectId: 'actor',
    headCropped: true,
    feetCropped: false,
    faceOccluder: 'block',
    faceVisible: false,
    forwardSource: 'inferred',
  })
  expect(composition.subjects[0].landmarks.leftShoulder?.source).toBe('bone')
  expect(composition.subjects[1].missing).toContain('head')
  expect(composition.insideSafeFrame).toBe(false)
  expect(composition.ruleOfThirds?.distance).toBeGreaterThanOrEqual(0)
  const fit = view.fitCameraToObjects(camera, ['actor', 'other'], {
    safeMargin: 0.1,
    frameFill: 0.75,
  })
  expect(fit.fits).toBe(true)
  expect(fit.frameFill).toBeLessThanOrEqual(0.75)
  expect(camera.zoom).toBe(1)
  const perspective = new PerspectiveCamera(50, 16 / 9, 0.1, 50)
  const fitted = view.suggestCameraTransform(perspective, ['actor', 'other'], {
    directions: [new Vector3(0, 0, 1), new Vector3(1, 0, 1)],
    focalLengthRange: [20, 45],
    width: 24,
    height: 24,
  })
  expect(fitted.best?.fits).toBe(true)
  expect(fitted.best?.focalLength).toBeGreaterThanOrEqual(20)
  expect(fitted.best?.focalLength).toBeLessThanOrEqual(45)
  expect(perspective.position.toArray()).toEqual([0, 0, 0])
  const obstructed = perspective.clone()
  obstructed.position.set(0, 0.75, -2)
  const ranked = view.evaluateCameraCandidates(
    [obstructed, perspective],
    ['actor'],
    {
      cameraRadius: 0.1,
      width: 12,
      height: 12,
    },
  )
  expect(ranked.map(({candidateIndex}) => candidateIndex)).toEqual([1, 0])
  expect(ranked[1].collision?.objectId).toBe('block')
})

test('samples occlusion, crop and camera obstacle intervals with progress and cancellation', async () => {
  const scene = new Scene()
  const subject = plane('subject', 2, 2, -4)
  const block = plane(
    'block',
    2,
    2,
    -3.98,
    new MeshBasicMaterial({side: DoubleSide}),
  )
  const obstacle = plane('obstacle', 1, 1, -0.15)
  scene.add(subject, block, obstacle)
  const camera = new OrthographicCamera(-2, 2, 2, -2, 0.2, 10)
  const index = createSpatialIndex(createSpatialSnapshot(scene))
  const progress: number[] = []
  const view = createCameraAnalyzer(index)
  const options = {
    start: 0,
    end: 3,
    step: 1,
    subjectIds: ['subject'],
    width: 16,
    height: 16,
    onProgress: ({completed}: {completed: number}) => progress.push(completed),
    sample(time: number) {
      block.visible = time < 2
      subject.position.x = time === 3 ? 4 : time === 2 ? 1.5 : 0
      obstacle.visible = time === 1
      return {
        camera,
        index: createSpatialIndex(createSpatialSnapshot(scene, {time})),
      }
    },
  }
  const report = await view.analyzeCameraTimeline(options)
  expect(progress).toEqual([1, 2, 3, 4])
  expect(report.intervals).toEqual(
    expect.arrayContaining([
      {objectId: 'subject', kind: 'occluded', start: 0, end: 1, samples: 2},
      {objectId: 'subject', kind: 'cropped', start: 2, end: 3, samples: 2},
      {objectId: 'subject', kind: 'out-of-frame', start: 3, end: 3, samples: 1},
      {objectId: 'obstacle', kind: 'obstacle', start: 1, end: 1, samples: 1},
    ]),
  )
  expect(report.subjects).toEqual([
    {objectId: 'subject', maximumOcclusion: 1, minimumCoverage: 0},
  ])
  const abort = new AbortController()
  abort.abort()
  await expect(
    view.analyzeCameraTimeline({...options, signal: abort.signal}),
  ).rejects.toMatchObject({code: 'ABORTED'})
  await expect(
    view.analyzeCameraTimeline({...options, maxSamples: 2}),
  ).rejects.toMatchObject({code: 'BUDGET_EXCEEDED'})
})

test('uses the zero-to-one reverse depth range for screen bounds and CPU rays', () => {
  const scene = new Scene()
  scene.add(plane('subject', 2, 2, -3), plane('past-far', 2, 2, -11))
  const camera = new OrthographicCamera(-2, 2, 2, -2, 1, 10)
  Object.assign(camera, {_reversedDepth: true})
  camera.updateProjectionMatrix()
  const view = analyzer(scene)
  expect(view.projectPoint(camera, new Vector3(0, 0, -11)).inFrustum).toBe(
    false,
  )
  expect(view.getScreenBounds(camera, ['past-far'])).toMatchObject({
    inFrustum: false,
    cropped: {far: true},
  })
  expect(
    view.analyzeVisibility(camera, ['subject'], {width: 16, height: 16})
      .subjects[0],
  ).toMatchObject({
    visiblePixels: 64,
    referencePixels: 64,
  })
})

test('wraps an exact texture seam with the same nearest texel as WebGL', () => {
  const scene = new Scene()
  const map = new DataTexture(
    new Uint8Array([255, 255, 255, 255, 255, 255, 255, 0]),
    2,
    1,
    RGBAFormat,
  )
  map.wrapS = RepeatWrapping
  const subject = plane(
    'subject',
    2,
    2,
    -3,
    new MeshBasicMaterial({map, alphaTest: 0.5}),
  )
  const uv = subject.geometry.getAttribute('uv')
  for (let i = 0; i < uv.count; i++) uv.setX(i, 1)
  scene.add(subject)
  const camera = new OrthographicCamera(-2, 2, 2, -2, 0, 10)
  expect(
    analyzer(scene).analyzeVisibility(camera, ['subject'], {
      width: 16,
      height: 16,
    }).subjects[0].visiblePixels,
  ).toBe(64)
})

test('reports individual position and depth around the group without transparent face occluders', () => {
  const scene = new Scene()
  const actorA = character()
  const actorB = character()
  actorA.userData.spatialId = 'left'
  actorB.userData.spatialId = 'right'
  actorA.position.x = -0.7
  actorB.position.set(0.7, 0, -4)
  const transparent = plane(
    'transparent',
    9,
    4,
    -2,
    new MeshBasicMaterial({transparent: true, opacity: 0.4}),
  )
  const backface = plane('backface', 9, 4, -2.25)
  backface.rotation.y = Math.PI
  scene.add(actorA, actorB, transparent, backface)
  const camera = new OrthographicCamera(-3, 3, 2, -2, 0.1, 10)
  const view = analyzer(scene)
  const result = view.analyzeComposition(camera, ['left', 'right'])
  const [left, right] = result.subjects
  expect(left.faceVisible).toBe(true)
  expect(right.faceVisible).toBe(true)
  expect(left.relativeToGroup.screenOffset!.x).toBeLessThan(0)
  expect(right.relativeToGroup.screenOffset!.x).toBeGreaterThan(0)
  expect(left.relativeToGroup.depthOffset).toBe(-0.5)
  expect(right.relativeToGroup.depthOffset).toBe(0.5)

  const parent = new Group()
  parent.add(camera)
  camera.scale.set(-1, 1, 1)
  const fit = view.fitCameraToObjects(camera, ['left', 'right'])
  expect(fit.camera.scale.toArray()).toEqual([1, 1, 1])
  expect(camera.scale.toArray()).toEqual([-1, 1, 1])
  const candidate = view.evaluateCameraCandidates([camera], ['left', 'right'], {
    width: 16,
    height: 16,
  })[0]
  expect(candidate.cameraVersion).toMatchObject({
    id: camera.uuid,
    reversedDepth: false,
  })
  expect(candidate.dependencies.objects.map((object) => object.id)).toEqual([
    'backface',
    'left',
    'right',
    'transparent',
  ])
  const world = candidate.cameraVersion.world.slice()
  parent.position.x = 2
  expect(
    view.fitCameraToObjects(camera, ['left', 'right']).cameraVersion.world,
  ).not.toEqual(world)
  expect(candidate.cameraVersion.world).toEqual(world)
})

test('samples tiny ranges at both ends and signals cancellation of an in-flight sample', async () => {
  const scene = new Scene()
  scene.add(plane('subject', 1, 1, -2))
  const index = createSpatialIndex(createSpatialSnapshot(scene))
  const camera = new OrthographicCamera(-2, 2, 2, -2, 0, 10)
  const view = createCameraAnalyzer(index)
  const times: number[] = []
  const options = {
    start: 0,
    end: 1e-18,
    step: 1,
    width: 4,
    height: 4,
    subjectIds: ['subject'],
    sample(time: number) {
      times.push(time)
      return {index, camera}
    },
  }
  await view.analyzeCameraTimeline(options)
  expect(times).toEqual([0, 1e-18])
  const cancellation = new AbortController()
  await expect(
    view.analyzeCameraTimeline({
      ...options,
      signal: cancellation.signal,
      onProgress: ({completed, total}) => {
        if (completed === total) cancellation.abort()
      },
    }),
  ).rejects.toMatchObject({code: 'ABORTED'})
  let inFlight: AbortSignal | undefined
  await expect(
    view.analyzeCameraTimeline({
      ...options,
      timeoutMs: 20,
      sample(_time, signal) {
        inFlight = signal
        return new Promise(() => {})
      },
    }),
  ).rejects.toMatchObject({code: 'BUDGET_EXCEEDED'})
  expect(inFlight?.aborted).toBe(true)
})

test('ranks safe multi-subject framing ahead of higher pixel occupancy', () => {
  const scene = new Scene()
  const left = plane('left', 1, 1, -3)
  const right = plane('right', 1, 1, -3)
  left.position.x = -0.75
  right.position.x = 0.75
  scene.add(left, right)
  const tight = new OrthographicCamera(-1.4, 1.4, 1.4, -1.4, 0, 10)
  const wide = new OrthographicCamera(-2, 2, 2, -2, 0, 10)
  const ranked = analyzer(scene).evaluateCameraCandidates(
    [tight, wide],
    ['left', 'right'],
    {
      width: 32,
      height: 32,
      safeMargin: 0.1,
      frameFill: 0.75,
    },
  )
  expect(
    ranked.map(({candidateIndex, insideSafeFrame}) => [
      candidateIndex,
      insideSafeFrame,
    ]),
  ).toEqual([
    [1, true],
    [0, false],
  ])
  expect(ranked[1].minimumCoverage).toBeGreaterThan(ranked[0].minimumCoverage)
})

test('unifies overlapping group silhouettes and credits only external frontmost occluders', () => {
  const scene = new Scene()
  const actor = new Group()
  actor.userData.spatialId = 'character'
  const nested = new Group()
  nested.userData.spatialId = 'nested'
  const left = plane('left', 2, 2, -4)
  const right = plane('right', 2, 2, -3)
  const hidden = plane('hidden-mesh', 2, 2, -1)
  left.position.x = -0.5
  right.position.x = 0.5
  hidden.visible = false
  hidden.position.x = 5
  actor.add(left, nested)
  nested.add(right, hidden)
  const blockerLeft = plane('block-left', 0.5, 2, -2)
  const blockerRight = plane('block-right', 0.5, 2, -2)
  const coveredBlocker = plane('covered-blocker', 0.5, 2, -2.5)
  blockerLeft.position.x = -1.25
  blockerRight.position.x = 1.25
  coveredBlocker.position.x = -1.25
  scene.add(actor, blockerLeft, blockerRight, coveredBlocker)
  const view = analyzer(scene)
  const camera = new OrthographicCamera(-2, 2, 2, -2, 0, 10)
  const options = {width: 32, height: 32}
  const single = view.analyzeVisibility(camera, ['left', 'right'], options)
  expect(single.subjects.map(({referencePixels}) => referencePixels)).toEqual([
    256, 256,
  ])
  expect(single.subjects[0].occluders).toContainEqual({
    objectId: 'right',
    pixels: 128,
    fraction: 0.5,
  })
  const group = view.analyzeGroupVisibility(camera, 'character', options)
  expect(group).toMatchObject({
    method: 'cpu',
    width: 32,
    height: 32,
    requestedIds: ['character'],
    objectIds: ['hidden-mesh', 'left', 'right'],
    visiblePixels: 256,
    referencePixels: 384,
    coverage: 0.25,
    referenceCoverage: 0.375,
    screenBounds: {left: 0.125, right: 0.875, top: 0.25, bottom: 0.75},
    visibleScreenBounds: {left: 0.25, right: 0.75, top: 0.25, bottom: 0.75},
    cropped: {left: false, right: false, top: false, bottom: false},
  })
  expect(group.occlusion).toBeCloseTo(1 / 3)
  expect(group.occluders).toEqual([
    {objectId: 'block-left', pixels: 64, fraction: 1 / 6},
    {objectId: 'block-right', pixels: 64, fraction: 1 / 6},
  ])
  expect(
    view.analyzeGroupVisibility(
      camera,
      ['character', 'right', 'nested', 'character'],
      options,
    ),
  ).toEqual({...group, requestedIds: ['character', 'right', 'nested']})
  expect(
    view.analyzeGroupVisibility(camera, ['left', 'right'], options),
  ).toMatchObject({
    referencePixels: 384,
    visiblePixels: 256,
  })
})

test('accepts empty and unobservable groups and enforces shared operation budgets', () => {
  const scene = new Scene()
  const actor = new Group()
  actor.userData.spatialId = 'character'
  const empty = new Group()
  empty.userData.spatialId = 'empty'
  const hidden = new Group()
  hidden.userData.spatialId = 'invisible'
  hidden.visible = false
  hidden.add(plane('hidden-mesh', 2, 2, -3))
  actor.add(plane('actor-mesh', 2, 2, -3))
  scene.add(actor, empty, hidden, plane('blocker', 1, 1, -2))
  const view = analyzer(scene)
  const camera = new OrthographicCamera(-2, 2, 2, -2, 0, 10)
  const options = {width: 16, height: 16}
  for (const id of ['empty', 'invisible']) {
    expect(view.analyzeGroupVisibility(camera, id, options)).toMatchObject({
      requestedIds: [id],
      visiblePixels: 0,
      referencePixels: 0,
      occlusion: null,
      coverage: 0,
      occluders: [],
      screenBounds: null,
      visibleScreenBounds: null,
    })
  }
  expect(() =>
    view.analyzeGroupVisibility(camera, ['character', 'unknown'], options),
  ).toThrow(
    expect.objectContaining({code: 'OBJECT_NOT_FOUND', objectId: 'unknown'}),
  )
  expect(() => view.analyzeGroupVisibility(camera, [], options)).toThrow(
    expect.objectContaining({code: 'INVALID_INPUT'}),
  )
  for (const budget of [
    {maxBytes: 1},
    {maxCandidates: 1},
    {maxTriangles: 1},
    {timeoutMs: 0},
  ]) {
    expect(() =>
      view.analyzeGroupVisibility(camera, 'character', {...options, ...budget}),
    ).toThrow(expect.objectContaining({code: 'BUDGET_EXCEEDED'}))
  }
  const controller = new AbortController()
  controller.abort()
  expect(() =>
    view.analyzeGroupVisibility(camera, 'character', {
      ...options,
      signal: controller.signal,
    }),
  ).toThrow(expect.objectContaining({code: 'ABORTED'}))
  expect(() =>
    view.analyzeGroupVisibility(camera, 'character', {
      ...options,
      maxBytes: 1280,
    }),
  ).toThrow(expect.objectContaining({code: 'BUDGET_EXCEEDED'}))
  expect(
    view.analyzeGroupVisibility(camera, 'character', {
      ...options,
      maxBytes: 1280 + 4 * 68,
    }).referencePixels,
  ).toBe(64)
  const shared = scopedBudget({...options, maxBytes: 2560})
  expect(
    view.analyzeGroupVisibility(camera, 'character', {...shared})
      .referencePixels,
  ).toBe(64)
  expect(
    view.analyzeGroupVisibility(camera, 'character', {...shared})
      .referencePixels,
  ).toBe(64)
  expect(() =>
    view.analyzeGroupVisibility(camera, 'character', {...shared}),
  ).toThrow(expect.objectContaining({code: 'BUDGET_EXCEEDED'}))
})
