import {animationClipForModel} from '@dreamerbird/workbench/scene/assetLibrary/animationClipForModel'
import {
  AnimationMixer,
  BoxGeometry,
  Color,
  Group,
  DataTexture,
  DoubleSide,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  Ray,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three'
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js'
import {DRACOLoader} from 'three/examples/jsm/loaders/DRACOLoader.js'
import {
  captureSharedSpatialSnapshot,
  dependencies,
  assertFresh,
  createLayoutSolver,
  buildSpatialIndex,
  createSpatialSnapshot,
  sampleAnimationSnapshot,
  createSpatialIndex,
  createSpatialQuery,
  createCameraAnalyzer,
  createCollisionDetector,
  createPlacementSolver,
  createMemoryTracker,
} from '@dreamerbird/workbench/scene/spatial/index'
import {createWebGLAllocationTracker} from './webglMemory.mjs'
function assert(ok, message) {
  if (!ok) throw new Error(message)
}
function drainGlErrors(gl) {
  for (let i = 0; i < 8; i++) if (gl.getError() === gl.NO_ERROR) break
}
function errorName(gl, error) {
  for (const name of [
    'NO_ERROR',
    'INVALID_ENUM',
    'INVALID_VALUE',
    'INVALID_OPERATION',
    'OUT_OF_MEMORY',
    'INVALID_FRAMEBUFFER_OPERATION',
    'CONTEXT_LOST_WEBGL',
  ])
    if (gl[name] === error) return name
  return String(error)
}
function sampleSizes(gl) {
  const maxSamples = Number(gl.getParameter(gl.MAX_SAMPLES))
  let supported = []
  try {
    const values =
      typeof gl.getInternalformatParameter === 'function'
        ? gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA8, gl.SAMPLES)
        : null
    if (values)
      supported = Array.from(values, Number).filter(
        (value) => Number.isInteger(value) && value > 0,
      )
  } catch {
    supported = []
  }
  const preferred = supported.includes(4)
    ? 4
    : supported.length
      ? Math.min(...supported)
      : Math.max(1, Math.min(4, Number.isFinite(maxSamples) ? maxSamples : 1))
  return {maxSamples, supported, samples: preferred}
}
function probeMultisample(gl, tracker) {
  const {maxSamples, supported, samples} = sampleSizes(gl)
  const width = 512,
    height = 512,
    expectedBytes = width * height * samples * 4
  const methods = {
    renderbufferStorageMultisample:
      typeof gl.renderbufferStorageMultisample === 'function',
    texStorage2DMultisample: typeof gl.texStorage2DMultisample === 'function',
    texStorage3DMultisample: typeof gl.texStorage3DMultisample === 'function',
  }
  let multisampledRenderToTexture = false
  try {
    multisampledRenderToTexture = Boolean(
      gl.getExtension('WEBGL_multisampled_render_to_texture'),
    )
  } catch {
    multisampledRenderToTexture = false
  }
  let renderbuffer
  if (methods.renderbufferStorageMultisample) {
    drainGlErrors(gl)
    const before = tracker.stats()
    const buffer = gl.createRenderbuffer()
    let error, allocated
    try {
      gl.bindRenderbuffer(gl.RENDERBUFFER, buffer)
      gl.renderbufferStorageMultisample(
        gl.RENDERBUFFER,
        samples,
        gl.RGBA8,
        width,
        height,
      )
      error = gl.getError()
      gl.finish()
      allocated = tracker.stats()
    } finally {
      gl.bindRenderbuffer(gl.RENDERBUFFER, null)
      gl.deleteRenderbuffer(buffer)
    }
    gl.finish()
    const released = tracker.stats()
    const delta = allocated.currentBytes - before.currentBytes
    if (error === gl.NO_ERROR) {
      assert(
        delta === expectedBytes,
        'multisample renderbuffer bytes ' + delta + ' != ' + expectedBytes,
      )
      assert(
        released.currentBytes === before.currentBytes,
        'multisample renderbuffer release ' +
          released.currentBytes +
          ' != ' +
          before.currentBytes,
      )
    }
    renderbuffer = {
      status: error === gl.NO_ERROR ? 'executed' : 'error',
      method: 'webgl2-renderbufferStorageMultisample',
      format: 'RGBA8',
      width,
      height,
      samples,
      maxSamples,
      supportedSamples: supported,
      error: errorName(gl, error),
      expectedBytes,
      deltaBytes: delta,
      releasedBytes: allocated.currentBytes - released.currentBytes,
      currentBytes: {
        before: before.currentBytes,
        allocated: allocated.currentBytes,
        released: released.currentBytes,
      },
      peakBytes: allocated.peakBytes,
    }
  } else {
    renderbuffer = {
      status: 'unavailable',
      code: 'CAPABILITY_UNAVAILABLE',
      method: 'webgl2-renderbufferStorageMultisample',
      message: 'WebGL2 上下文缺少 renderbufferStorageMultisample',
    }
  }
  function textureProbe(name, target, depth, bytes) {
    if (typeof gl[name] !== 'function' || !target)
      return {
        status: 'unavailable',
        code: 'CAPABILITY_UNAVAILABLE',
        method: name,
        reason:
          typeof gl[name] !== 'function' ? 'method-missing' : 'target-missing',
      }
    drainGlErrors(gl)
    const before = tracker.stats()
    const texture = gl.createTexture()
    let error, allocated
    try {
      gl.bindTexture(target, texture)
      if (depth === 1)
        gl.texStorage2DMultisample(
          target,
          samples,
          gl.RGBA8,
          width,
          height,
          true,
        )
      else
        gl.texStorage3DMultisample(
          target,
          samples,
          gl.RGBA8,
          width,
          height,
          depth,
          true,
        )
      error = gl.getError()
      gl.finish()
      allocated = tracker.stats()
    } finally {
      gl.bindTexture(target, null)
      gl.deleteTexture(texture)
    }
    gl.finish()
    const released = tracker.stats()
    const delta = allocated.currentBytes - before.currentBytes
    if (error === gl.NO_ERROR) {
      assert(delta === bytes, name + ' bytes ' + delta + ' != ' + bytes)
      assert(
        released.currentBytes === before.currentBytes,
        name + ' release mismatch',
      )
    }
    return {
      status: error === gl.NO_ERROR ? 'executed' : 'error',
      method: name,
      format: 'RGBA8',
      width,
      height,
      depth,
      samples,
      error: errorName(gl, error),
      expectedBytes: bytes,
      deltaBytes: delta,
      releasedBytes: allocated.currentBytes - released.currentBytes,
      currentBytes: {
        before: before.currentBytes,
        allocated: allocated.currentBytes,
        released: released.currentBytes,
      },
    }
  }
  return {
    methods,
    extensions: {
      WEBGL_multisampled_render_to_texture: multisampledRenderToTexture,
    },
    samples: {requested: samples, max: maxSamples, supported},
    renderbufferStorageMultisample: renderbuffer,
    texStorage2DMultisample: textureProbe(
      'texStorage2DMultisample',
      gl.TEXTURE_2D_MULTISAMPLE,
      1,
      expectedBytes,
    ),
    texStorage3DMultisample: textureProbe(
      'texStorage3DMultisample',
      gl.TEXTURE_2D_MULTISAMPLE_ARRAY,
      8,
      expectedBytes * 8,
    ),
  }
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function probeDriverMemory(gl, tracker) {
  if (typeof window.__db01DriverSample !== 'function')
    return {
      status: 'unavailable',
      code: 'CAPABILITY_UNAVAILABLE',
      reason: 'driver-sampler-not-exposed',
    }
  const size = 8192,
    bytesRequested = size * size * 4
  const maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE))
  if (!(maxTextureSize >= size))
    return {
      status: 'unavailable',
      code: 'CAPABILITY_UNAVAILABLE',
      reason: 'max-texture-size',
      required: size,
      maxTextureSize,
    }
  drainGlErrors(gl)
  const before = tracker.stats()
  const driverBefore = await window.__db01DriverSample('baseline')
  const texture = gl.createTexture()
  let error, allocated, driverAllocated
  try {
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, size, size)
    error = gl.getError()
    gl.finish()
    allocated = tracker.stats()
    await wait(350)
    driverAllocated = await window.__db01DriverSample('allocated')
  } finally {
    gl.bindTexture(gl.TEXTURE_2D, null)
    gl.deleteTexture(texture)
  }
  gl.finish()
  const released = tracker.stats()
  await wait(350)
  const driverReleased = await window.__db01DriverSample('released')
  const delta = allocated.currentBytes - before.currentBytes
  if (error === gl.NO_ERROR) {
    assert(delta === bytesRequested, 'driver probe bytes ' + delta)
    assert(
      released.currentBytes === before.currentBytes,
      'driver probe release ' +
        released.currentBytes +
        ' != ' +
        before.currentBytes,
    )
  }
  return {
    status: error === gl.NO_ERROR ? 'executed' : 'error',
    method: 'webgl2-texStorage2D-rgba8',
    width: size,
    height: size,
    bytesRequested,
    error: errorName(gl, error),
    maxTextureSize,
    client: {
      beforeBytes: before.currentBytes,
      allocatedBytes: allocated.currentBytes,
      peakBytes: allocated.peakBytes,
      releasedBytes: released.currentBytes,
      deltaBytes: delta,
      releasedDeltaBytes: allocated.currentBytes - released.currentBytes,
    },
    driver: {
      baseline: driverBefore,
      allocated: driverAllocated,
      released: driverReleased,
    },
  }
}
function plane(id, x, z, w = 2, h = 2) {
  const mesh = new Mesh(
    new PlaneGeometry(w, h),
    new MeshBasicMaterial({side: DoubleSide}),
  )
  mesh.userData.spatialId = id
  mesh.position.set(x, 0, z)
  return mesh
}
const makeIndex = (objects) =>
  createSpatialIndex(createSpatialSnapshot(objects))
async function workerTest() {
  const snap = () => createSpatialSnapshot(plane('subject', 0, 0))
  const worker = () => new Worker('/worker.js', {type: 'module'})
  const started = performance.now()
  const index = await buildSpatialIndex(snap(), {worker})
  const init = performance.now() - started
  const hit = createSpatialQuery(index).raycast(
    new Ray(new Vector3(0, 0, 2), new Vector3(0, 0, -1)),
  )
  assert(hit.distance === 2, 'worker ray')
  for (const indexed of [true, false]) {
    const geometry = indexed
      ? new PlaneGeometry(2, 2)
      : new PlaneGeometry(2, 2).toNonIndexed()
    geometry.setDrawRange(3, 3)
    const part = await buildSpatialIndex(createSpatialSnapshot(geometry), {
      worker,
    })
    const cast = (x) =>
      createSpatialQuery(part).raycast(
        new Ray(new Vector3(x, 0, 2), new Vector3(0, 0, -1)),
      )
    assert(
      cast(0.5)?.faceIndex === 1 && cast(-0.5) === null,
      'worker drawRange and original index',
    )
    part.dispose()
  }
  index.dispose()
  const controller = new AbortController()
  let abort
  const pending = buildSpatialIndex(
    createSpatialSnapshot(new PlaneGeometry(10, 10, 500, 500)),
    {
      worker: () => {
        const running = worker()
        setTimeout(() => {
          abort = performance.now()
          controller.abort()
        }, 0)
        return running
      },
      signal: controller.signal,
    },
  )
  const code = await pending.then(
    () => null,
    (e) => e.code,
  )
  assert(abort !== undefined && code === 'ABORTED', 'worker cancellation')
  const cancel = performance.now() - abort
  const timeout = await buildSpatialIndex(snap(), {worker, timeoutMs: 1}).then(
    () => null,
    (e) => e.code,
  )
  assert(timeout === 'BUDGET_EXCEEDED', 'worker timeout')
  const repeat = await Promise.all(
    Array.from({length: 4}, () => buildSpatialIndex(snap(), {worker})),
  )
  repeat.forEach((item) => item.dispose())
  return {init, cancel, timeout, afterCancel: repeat.length}
}
async function workflows(
  loader,
  person,
  index,
  chair,
  pairAnalyzer,
  pairFit,
  second,
  options,
  center,
  size,
) {
  const pairPixels = [person, second].map((model) =>
    pairAnalyzer.analyzeGroupVisibility(
      pairFit.camera,
      model.scene.uuid,
      options,
    ),
  )
  assert(
    pairPixels.every(
      (p) => p.visiblePixels > 100 && p.visiblePixels <= p.referencePixels,
    ),
    'dialogue pixels',
  )
  const wall = new Mesh(new BoxGeometry(0.2, 4, 5))
  wall.position.copy(center)
  wall.position.x += size.x + 1
  const room = makeIndex([person.scene, wall, chair.scene])
  const detector = createCollisionDetector(room)
  const start = room.nodes.find((n) => n.id === person.scene.uuid).world
  const move = (dx) => new Matrix4().makeTranslation(dx, 0, 0).multiply(start)
  const impact = detector.validateTransform(
    person.scene.uuid,
    move(size.x + 1),
    {include: [wall.uuid]},
  )
  assert(
    impact.some((h) => ['INTERSECTING', 'CONTAINED'].includes(h.state)),
    'wall impact ' + JSON.stringify(impact),
  )
  const clearance = detector.validateTransform(
    person.scene.uuid,
    move(-size.x - 1),
    {clearance: 0.1},
  )
  assert(!clearance.length, 'room clearance ' + JSON.stringify(clearance))
  const seatIndex = makeIndex(chair.scene)
  const query = createSpatialQuery(seatIndex)
  const bounds = query.getCombinedBounds(seatIndex.objects.map((o) => o.id))
  const origin = bounds.getCenter(new Vector3())
  origin.y = bounds.max.y + 1
  const hit = query.raycast(new Ray(origin, new Vector3(0, -1, 0)))
  assert(
    hit && Math.abs(hit.normal.y) > 0.9,
    'seat normal ' + JSON.stringify(hit),
  )
  const seat = hit.point.clone()
  const ratio = (seat.y - bounds.min.y) / (bounds.max.y - bounds.min.y)
  assert(ratio > 0.2 && ratio < 0.8, 'seat height ' + ratio)
  const hip = index.objects
    .flatMap((o) => [...o.bones])
    .find(([name]) => /hips$/i.test(name))?.[1]
  assert(hip, 'hips')
  const hipTarget = seat.clone()
  hipTarget.y += Math.fround(0.1)
  const shift = hipTarget.clone().sub(hip)
  const pelvis = new Mesh(new BoxGeometry(0.2, 0.2, 0.2))
  pelvis.position.copy(hip)
  const support = new Mesh(new BoxGeometry(0.4, 0.04, 0.4))
  support.position.copy(seat)
  support.position.y -= Math.fround(0.02)
  const seatCheck = makeIndex([pelvis, support])
  const check = createCollisionDetector(seatCheck)
  const target = new Matrix4().makeTranslation(
    ...hip.clone().add(shift).toArray(),
  )
  assert(!check.validateTransform(pelvis.uuid, target).length, 'pelvis contact')
  const seated = new Mesh(pelvis.geometry)
  seated.position.setFromMatrixPosition(target)
  const contactIndex = makeIndex([seated, support])
  const contact = createCollisionDetector(contactIndex).checkCollision(
    seated.uuid,
    support.uuid,
  )
  assert(contact.state === 'TOUCHING', 'seat gap ' + JSON.stringify(contact))
  contactIndex.dispose()
  target.elements[13] -= 0.05
  assert(
    check.validateTransform(pelvis.uuid, target)[0]?.state === 'INTERSECTING',
    'seat penetration',
  )
  const props = await Promise.all(
    ['M_Fu_R_Table_28', 'A_R_Books_08', 'A_R_Books_13'].map((name) =>
      loader.loadAsync('/models/MangaKa Props - ' + name + '.glb'),
    ),
  )
  const transforms = []
  const [table, ...books] = props.map(({scene}, i) => {
    const idx = makeIndex(scene)
    const box = createSpatialQuery(idx).getCombinedBounds(
      idx.objects.map((o) => o.id),
    )
    const dimensions = box.getSize(new Vector3())
    idx.dispose()
    const scale = (i ? 0.24 : 2) / Math.max(dimensions.x, dimensions.z)
    transforms.push({scale, center: box.getCenter(new Vector3())})
    dimensions.multiplyScalar(scale)
    const proxy = new Mesh(new BoxGeometry(...dimensions.toArray()))
    proxy.position.set(i * 4, i ? 1 : -proxy.geometry.parameters.height / 2, 0)
    proxy.uuid = scene.uuid
    return proxy
  })
  const roots = [table, ...books]
  const layoutIndex = makeIndex(roots)
  const region = layoutIndex.get(table.uuid).bounds.clone()
  region.min.y = region.max.y
  region.max.y += 2
  const plan = createLayoutSolver(layoutIndex).solveLayout(
    books.map((o) => o.uuid),
    {region, supportId: table.uuid, clearance: 0.03, step: 0.1},
  )
  assert(
    plan.status === 'COMPLETE' && plan.plans.length === 2,
    'book layout ' + plan.status,
  )
  const [a, b] = plan.plans
  assert(
    !a.bounds.intersectsBox(b.bounds) &&
      plan.plans.every((p) => Math.abs(p.bounds.min.y - region.min.y) < 1e-6),
    'book bounds',
  )
  const placedBooks = props.slice(1).map(({scene}, i) => {
    const {scale, center} = transforms[i + 1]
    const item = plan.plans.find((p) => p.objectId === scene.uuid)
    const group = new Group()
    group.add(scene.clone(true))
    group.scale.setScalar(scale)
    group.position
      .setFromMatrixPosition(item.world)
      .addScaledVector(center, -scale)
    return group
  })
  const actual = makeIndex(placedBooks)
  const sets = placedBooks.map((group) =>
    actual.objects.filter((o) => o.ancestors.includes(group.uuid)),
  )
  assert(
    sets.every((set) => set.length),
    'book meshes',
  )
  let minGap = Infinity
  for (const left of sets[0])
    for (const right of sets[1]) {
      const pair = createCollisionDetector(actual).checkCollision(
        left.id,
        right.id,
      )
      assert(
        pair.state === 'SEPARATED' && pair.distance >= 0.03 - 1e-6,
        'book separation ' + JSON.stringify(pair),
      )
      minGap = Math.min(minGap, pair.distance)
    }
  actual.dispose()
  assertFresh(plan.dependencies, createSpatialSnapshot(roots))
  const preflight = createCollisionDetector(layoutIndex)
  for (const p of plan.plans)
    assert(
      !preflight.validateTransform(p.objectId, p.world).length,
      'plan preflight',
    )
  assert(
    preflight.validateTransform(
      a.objectId,
      b.world.clone().setPosition(books[1].position),
    ).length,
    'reject collision',
  )
  table.position.x += 0.01
  let stale
  try {
    const placedBooks = props.slice(1).map(({scene}, i) => {
      const {scale, center} = transforms[i + 1]
      const item = plan.plans.find((p) => p.objectId === scene.uuid)
      const group = new Group()
      group.add(scene.clone(true))
      group.scale.setScalar(scale)
      group.position
        .setFromMatrixPosition(item.world)
        .addScaledVector(center, -scale)
      return group
    })
    const actual = makeIndex(placedBooks)
    const sets = placedBooks.map((group) =>
      actual.objects.filter((o) => o.ancestors.includes(group.uuid)),
    )
    assert(
      sets.every((set) => set.length),
      'book meshes',
    )
    let minGap = Infinity
    for (const left of sets[0])
      for (const right of sets[1]) {
        const pair = createCollisionDetector(actual).checkCollision(
          left.id,
          right.id,
        )
        assert(
          pair.state === 'SEPARATED' && pair.distance >= 0.03 - 1e-6,
          'book separation ' + JSON.stringify(pair),
        )
        minGap = Math.min(minGap, pair.distance)
      }
    actual.dispose()
    assertFresh(plan.dependencies, createSpatialSnapshot(roots))
  } catch (e) {
    stale = e.code
  }
  assert(
    stale === 'STALE_SNAPSHOT' && books[0].position.x === 4,
    'reject stale plan',
  )
  for (const idx of [room, seatIndex, seatCheck, layoutIndex]) idx.dispose()
  return {
    wall: impact.map((h) => h.state),
    clearance: 0.1,
    seatRatio: ratio,
    hipShift: shift.toArray(),
    seatContact: contact.state,
    minGap,
    books: plan.plans.length,
    dialogue: pairPixels.map((p) => [p.referencePixels, p.visiblePixels]),
    stale,
  }
}
async function assets(renderer) {
  const draco = new DRACOLoader().setDecoderPath('/draco/')
  const loader = new GLTFLoader().setDRACOLoader(draco)
  try {
    const [person, second, walk, chair, building] = await Promise.all(
      [
        'models/X Bot',
        'models/Y Bot',
        'animations/Mixamo Basic Locomotion - Walking',
        'models/MangaKa Props - M_Fu_R_Chair_21',
        'models/MangaKa Props - PF_MedieHouses_House_01',
      ].map((path) => loader.loadAsync('/' + path + '.glb')),
    )
    const mixer = new AnimationMixer(person.scene)
    const clip = animationClipForModel(walk, person.scene)
    const isolated = sampleAnimationSnapshot(person.scene, clip, 0.35)
    assert(mixer.time === 0, 'isolated animation')
    mixer.clipAction(clip).play()
    const sample = (time) => {
      mixer.setTime(time)
      const index = createSpatialIndex(
        createSpatialSnapshot(person.scene, {time}),
      )
      const query = createSpatialQuery(index)
      return {
        index,
        box: query.getCombinedBounds(index.objects.map((o) => o.id)),
      }
    }
    const first = sample(0),
      secondPose = sample(0.35)
    assert(!first.box.equals(secondPose.box), 'animation pose')
    const {index, box} = secondPose
    const originalParent = person.scene.parent
    const captured = captureSharedSpatialSnapshot(
      {
        cursor: {scene: 'asset', incarnation: 'a', revision: 3},
        items: [
          {
            uid: 'actor',
            dynamic: true,
            operations: [],
            resource: 'X Bot',
            geometryRevision: '1',
            materialRevision: '1',
            position: [0, 0, 0],
            visible: true,
          },
        ],
      },
      {
        time: 0.35,
        resolve: () => ({
          local: new Matrix4(),
          revision: 'walk',
          content: person.scene,
        }),
      },
    )
    const poseDependencies = dependencies(captured.snapshot)
    assertFresh(poseDependencies, captured.read())
    mixer.setTime(0.65)
    let stalePose
    try {
      assertFresh(poseDependencies, captured.read())
    } catch (error) {
      stalePose = error.code
    }
    assert(
      stalePose === 'STALE_SNAPSHOT',
      'shared animated pose must expire at unchanged sample label',
    )
    mixer.setTime(0.35)
    assertFresh(poseDependencies, captured.read())
    const sharedIndex = createSpatialIndex(captured.snapshot)
    try {
      const bounds = createSpatialQuery(sharedIndex).getCombinedBounds([
        'actor',
      ])
      assert(
        bounds.equals(box) &&
          person.scene.parent === originalParent &&
          mixer.time === 0.35,
        'shared pose identity',
      )
    } finally {
      sharedIndex.dispose()
    }
    assert(
      isolated.objects.every((o) => o.bounds.equals(index.get(o.id).bounds)),
      'isolated pose matches mixer',
    )
    assert(box.max.y < 3 && box.min.y > -0.5, 'animation units ' + box.max.y)
    const center = box.getCenter(new Vector3()),
      size = box.getSize(new Vector3())
    const ids = index.objects.map((o) => o.id)
    const analyzer = createCameraAnalyzer(index)
    const camera = new PerspectiveCamera(45, 1.5, 0.01, 1000)
    camera.position.set(100, 0, 1)
    const fit = analyzer.fitCameraToObjects(camera, ids, {
      direction: new Vector3(0, 0, 1),
    })
    assert(!analyzer.isInFrustum(camera, ids[0]) && fit.fits, 'fit character')
    const options = {renderer, width: 384, height: 256}
    const collective = analyzer.analyzeGroupVisibility(
      fit.camera,
      person.scene.uuid,
      options,
    )
    assert(
      collective.referencePixels > 0 &&
        collective.visiblePixels === collective.referencePixels &&
        collective.occluders.length === 0,
      'isolated character pixels',
    )
    const before = analyzer.analyzeVisibility(fit.camera, ids, options)
    const main = before.subjects.sort(
      (a, b) => b.visiblePixels - a.visiblePixels,
    )[0]
    const framing = analyzer.analyzeCharacterFraming(fit.camera, ids)
    const {head, leftFoot} = framing.subjects[0].landmarks
    assert(
      head &&
        leftFoot &&
        head.screen.y < leftFoot.screen.y &&
        main.visiblePixels > 100,
      'head feet pixels',
    )
    const chairBox = createSpatialQuery(makeIndex(chair.scene))
    const chairBounds = chairBox.getCombinedBounds(
      makeIndex(chair.scene).objects.map((o) => o.id),
    )
    const scale =
      (size.y * 0.9) / Math.max(0.0001, chairBounds.getSize(new Vector3()).y)
    chair.scene.scale.multiplyScalar(scale)
    chair.scene.position.add(
      center
        .clone()
        .sub(chairBounds.getCenter(new Vector3()).multiplyScalar(scale)),
    )
    chair.scene.position.z += size.z * 0.6
    const combined = makeIndex([person.scene, chair.scene])
    const after = createCameraAnalyzer(combined)
      .analyzeVisibility(fit.camera, ids, options)
      .subjects.find((o) => o.objectId === main.objectId)
    assert(
      after.visiblePixels < main.visiblePixels &&
        after.occluders.some((o) => !ids.includes(o.objectId)),
      'chair occlusion',
    )
    const blocked = createCameraAnalyzer(combined).analyzeGroupVisibility(
      fit.camera,
      [person.scene.uuid, ...ids],
      options,
    )
    assert(
      blocked.referencePixels === collective.referencePixels &&
        blocked.visiblePixels < collective.visiblePixels &&
        blocked.occluders.length > 0 &&
        blocked.occluders.every((h) => !ids.includes(h.objectId)),
      'group external occluders',
    )
    second.scene.position.x += size.x * 1.4
    const pair = makeIndex([person.scene, second.scene])
    const pairAnalyzer = createCameraAnalyzer(pair),
      pairIds = pair.objects.map((o) => o.id)
    const pairFit = pairAnalyzer.fitCameraToObjects(camera, pairIds, {
      direction: new Vector3(1, 0, 3),
    })
    const pairFrame = pairAnalyzer.analyzeComposition(pairFit.camera, pairIds)
    assert(
      pairFit.fits && pairFrame.subjects.length > ids.length,
      'multi subject',
    )
    const floor = new Mesh(new BoxGeometry(size.x * 3, 0.25, size.z * 3))
    floor.position.set(center.x, box.min.y - 0.125, center.z)
    const env = makeIndex([person.scene, floor])
    const bottom = index.objects
      .slice()
      .sort((a, b) => a.bounds.min.y - b.bounds.min.y)[0]
    const contact = createCollisionDetector(env).checkCollision(
      bottom.id,
      floor.uuid,
    )
    assert(contact.state === 'TOUCHING', 'ground ' + JSON.stringify(contact))
    const lifted = new Matrix4()
      .makeTranslation(0, 1, 0)
      .multiply(env.nodes.find((n) => n.id === person.scene.uuid).world)
    const placed = createPlacementSolver(env).dropToGround(person.scene.uuid, {
      world: lifted,
      supportId: floor.uuid,
      requireStable: false,
      maxTriangles: 50000000,
    })
    assert(
      placed.status === 'placed' &&
        Math.abs(placed.world.elements[13] - lifted.elements[13] + 1) < 1e-5,
      'group grounding ' +
        placed.status +
        ' ' +
        placed.world.elements[13] +
        ' ' +
        JSON.stringify(placed.collisions.slice(0, 2)),
    )
    floor.position.y += size.y * 0.15
    const crossing = createCollisionDetector(
      makeIndex([person.scene, floor]),
    ).checkCollision(bottom.id, floor.uuid)
    assert(crossing.state === 'INTERSECTING', 'environment ' + crossing.state)
    const house = makeIndex(building.scene)
    const samples = [first, secondPose].map(({index, box}) => {
      const c = box.getCenter(new Vector3())
      const query = createSpatialQuery(index)
      const nearest = query.nearestObject(c)
      assert(Number.isFinite(nearest.distance), 'posed query')
      return {
        time: index.time,
        bounds: [box.min.toArray(), box.max.toArray()],
        distance: nearest.distance,
      }
    })
    assert(mixer.time === 0.35 && camera.position.x === 100, 'source changed')
    return {
      workflows: await workflows(
        loader,
        person,
        index,
        chair,
        pairAnalyzer,
        pairFit,
        second,
        options,
        center,
        size,
      ),
      samples,
      head: head.screen.toArray(),
      foot: leftFoot.screen.toArray(),
      before: main.visiblePixels,
      after: after.visiblePixels,
      ground: contact.state,
      crossing: crossing.state,
      characters: pairFrame.subjects.length,
      houseMeshes: house.objects.length,
      group: {
        members: collective.objectIds.length,
        reference: collective.referencePixels,
        visible: blocked.visiblePixels,
        occluders: blocked.occluders.length,
        drop: lifted.elements[13] - placed.world.elements[13],
      },
    }
  } finally {
    draco.dispose()
  }
}
window.runDB01 = async (options = {}) => {
  const memory = createMemoryTracker()

  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2', {antialias: false})
  assert(gl, 'WebGL2 unavailable')
  const webgl = createWebGLAllocationTracker(gl)
  const multisample = probeMultisample(gl, webgl)
  const renderer = new WebGLRenderer({canvas, context: gl, antialias: false})
  document.body.append(canvas)
  const extension = gl.getExtension('WEBGL_debug_renderer_info')
  const gpu = extension
    ? gl.getParameter(extension.UNMASKED_RENDERER_WEBGL)
    : gl.getParameter(gl.RENDERER)
  const original = new WebGLRenderTarget(8, 8)
  renderer.setRenderTarget(original)
  renderer.setClearColor(0x123456, 0.25)
  const camera = new OrthographicCamera(-2, 2, 2, -2, 0.1, 10)
  camera.position.z = 4
  const target = plane('target', 0, 0)
  const read = (
    items,
    cam = camera,
    width = 128,
    height = 128,
    ids = ['target'],
  ) =>
    createCameraAnalyzer(makeIndex(items)).analyzeVisibility(cam, ids, {
      renderer,
      width,
      height,
    }).subjects
  let outcome
  const memorySampler = setInterval(() => memory.sample(), 10)
  try {
    const clear = read([target])[0],
      cover = read([target, plane('full', 0, 1)])[0]
    const half = read([target, plane('half', -0.5, 1, 1)])[0]
    const multi = read([
      target,
      plane('left', -0.75, 1, 0.5),
      plane('right', 0.75, 1, 0.5),
    ])[0]
    assert(
      clear.visiblePixels === 4096 &&
        cover.visiblePixels === 0 &&
        cover.occlusion === 1 &&
        half.visiblePixels === 2048 &&
        half.occlusion === 0.5 &&
        multi.occluders.length === 2 &&
        multi.occlusion === 0.5,
      'known pixels ' + JSON.stringify({clear, cover, half, multi}),
    )
    const glass = plane('glass', 0, 1)
    glass.material.transparent = true
    glass.material.opacity = 0.5
    assert(read([target, glass])[0].visiblePixels === 4096, 'transparent')
    glass.material.alphaTest = 0.6
    assert(read([target, glass])[0].visiblePixels === 4096, 'alpha test')
    glass.material.opacity = 1
    glass.material.map = new DataTexture(
      new Uint8Array([255, 255, 255, 0, 255, 255, 255, 255]),
      2,
      1,
    )
    glass.material.map.needsUpdate = true
    glass.material.map.matrix.elements[6] = 0.25
    const matrix = glass.material.map.matrix.clone()
    const sort = renderer.sortObjects
    assert(read([target, glass])[0].visiblePixels === 2048, 'texture cutout')
    assert(
      renderer.sortObjects === sort && matrix.equals(glass.material.map.matrix),
      'sort and texture state',
    )
    for (const z of [3.95, 5, -7]) {
      const result = read([plane('target', 0, z)])[0]
      assert(
        result.referencePixels === 0 && result.occlusion === null,
        'clip ' + z,
      )
    }
    const cropped = read([plane('target', 2, 0)])[0]
    assert(
      cropped.cropped.right &&
        cropped.visiblePixels === 2048 &&
        cropped.occlusion === 0,
      'cropped',
    )
    const inst = new InstancedMesh(
      new PlaneGeometry(1, 1),
      new MeshBasicMaterial(),
      2,
    )
    inst.userData.spatialId = 'i'
    inst.setMatrixAt(0, new Matrix4().makeTranslation(-1, 0, 0))
    inst.setMatrixAt(1, new Matrix4().makeTranslation(1, 0, 0))
    const parts = read([inst], camera, 256, 128, ['i#0', 'i#1'])
    assert(
      parts.every((p) => p.visiblePixels === 2048),
      'instances',
    )
    const perspective = new PerspectiveCamera(60, 16 / 9, 0.1, 10)
    perspective.position.z = 3
    assert(
      read([target], perspective, 320, 180)[0].visiblePixels > 0,
      'perspective',
    )
    const analyzer = createCameraAnalyzer(makeIndex([target]))
    const views = analyzer.evaluateCameraCandidates(
      [camera, perspective],
      ['target'],
      {renderer, width: 128, height: 128},
    )
    assert(views.length === 2, 'views')
    assert(
      renderer.getRenderTarget() === original &&
        renderer.getClearColor(new Color()).getHex() === 0x123456 &&
        renderer.getClearAlpha() === 0.25,
      'render state',
    )
    const cpu = createCameraAnalyzer(
      makeIndex([target, plane('partial', -0.5, 1, 1)]),
    ).analyzeVisibility(camera, ['target'], {width: 128, height: 128})
      .subjects[0]
    assert(
      cpu.visiblePixels === half.visiblePixels &&
        cpu.referencePixels === half.referencePixels,
      'CPU GPU mismatch',
    )
    const actor = new Group()
    actor.userData.spatialId = 'actor'
    actor.add(plane('a', -0.5, 0), plane('b', 0.5, 0.1))
    const groupAnalyzer = createCameraAnalyzer(
      makeIndex([
        actor,
        plane('left', -1.25, 1, 0.5),
        plane('right', 1.25, 1, 0.5),
      ]),
    )
    const group = groupAnalyzer.analyzeGroupVisibility(camera, 'actor', {
      renderer,
      width: 32,
      height: 32,
    })
    const cpuGroup = groupAnalyzer.analyzeGroupVisibility(camera, 'actor', {
      width: 32,
      height: 32,
    })
    for (const report of [group, cpuGroup])
      assert(
        report.visiblePixels === 256 &&
          report.referencePixels === 384 &&
          report.occluders.length === 2 &&
          report.occluders.every((h) => h.pixels === 64),
        'union mask ' + JSON.stringify(report),
      )
    const worker = await workerTest()
    memory.sample()
    console.info('pixel and worker checks passed')
    const models = await assets(renderer)
    memory.sample()
    const timings = []
    for (const [width, height] of [
      [512, 512],
      [1280, 720],
      [1920, 1080],
    ]) {
      const ms = []
      for (let i = 0; i < 6; i++) {
        const start = performance.now()
        const sample = analyzer.analyzeVisibility(camera, ['target'], {
          renderer,
          width,
          height,
        }).subjects[0]
        ms.push(performance.now() - start)
        assert(sample.visiblePixels === (width * height) / 4, 'area')
      }
      timings.push({width, height, ms})
      memory.sample()
    }
    const driverProbe = options.driverProbe
      ? await probeDriverMemory(gl, webgl)
      : undefined
    outcome = {
      gpu,
      multisample,
      driverProbe,
      clear: clear.visiblePixels,
      half: half.visiblePixels,
      full: cover.visiblePixels,
      multiple: multi.occluders.length,
      worker,
      models,
      timings,
      memory: memory.snapshot(),
      webgl: webgl.stats(),
      rendererInfo: {
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
      },
    }
    return outcome
  } finally {
    clearInterval(memorySampler)
    renderer.setRenderTarget(null)
    original.dispose()
    renderer.dispose()
    memory.sample()
    if (outcome) {
      outcome.memoryAfterDispose = memory.snapshot()
      outcome.webglAfterDispose = webgl.stats()
    }
  }
}
