import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {AnimationMixer, LoopOnce, Matrix4, SkinnedMesh} from 'three'
import type {Object3D} from 'three'
import {WebIO} from '@gltf-transform/core'
import {
  ALL_EXTENSIONS,
  KHRDracoMeshCompression,
} from '@gltf-transform/extensions'
import draco3dgltf from 'draco3dgltf'
import {GLTFLoader} from 'three-stdlib'
import {clone as cloneSkeleton} from 'three/examples/jsm/utils/SkeletonUtils.js'
import {animationClipForModel} from '../../assetLibrary/animationClipForModel'
import {
  configureSharedModeling,
  createHeadlessSession,
  createSharedAuthority,
  createSharedEditBus,
  describeSpatialScene,
  dispatchSpatialProposal,
  sharedTargets,
} from '../../collaboration/protocol'
import type {
  SharedActor,
  SharedReceipt,
  SharedRequest,
  SharedResult,
  SharedTransport,
} from '../../collaboration/shared'
import {domainFixture} from '../../collaboration/domainFixture'
import type {TransactionBus} from '../../collaboration/editBus'
import type {SpatialCommandResult} from '../dto'
import {createHeadlessSpatialSession} from '../headless'
import type {
  HeadlessSpatialBus,
  HeadlessSpatialSession,
  HeadlessSpatialSessionOptions,
} from '../headless'
import {createNodeSpatialPool} from '../node'

const scene = 'stage'
const kernel = readFileSync(resolve(__dirname, '../../modeling/kernel.wasm'))
configureSharedModeling(
  new WebAssembly.Instance(new WebAssembly.Module(kernel)),
)

type Authority = ReturnType<typeof createSharedAuthority>

function fixtureState(keep: readonly string[]) {
  const value = domainFixture()
  const objects = value.sheetsById.Scene.staticOverrides.byObject
  const entries = JSON.parse(String(objects.Placements.list)) as {
    key: string
  }[]
  objects.Placements.list = JSON.stringify(
    entries.filter((entry) => keep.includes(entry.key)),
  )
  for (const key of ['Actor', 'Film'])
    if (!keep.includes(key)) delete objects[key]
  return value
}

function staticState() {
  return fixtureState(['Box', 'Lamp', 'Panel', 'PanelCopy', 'Wall'])
}

function animationState() {
  return fixtureState(['Box', 'Lamp', 'Actor'])
}

function actor(id: string): SharedActor {
  return {scene, id, session: id, type: 'human'}
}

function transportFor(
  authority: Authority,
  identity: SharedActor,
): SharedTransport {
  return {
    async send(request: SharedRequest) {
      return authority.handle(identity, structuredClone(request))
    },
  }
}

async function connect(
  authority: Authority,
  id: string,
  transport?: SharedTransport,
) {
  const client = createHeadlessSession({
    transport: transport ?? transportFor(authority, actor(id)),
    pollMs: 60000,
  })
  const joined = await client.join()
  expect(joined).toMatchObject({ok: true})
  return {client, bus: createSharedEditBus(client)}
}

function spatialSession(
  bus: HeadlessSpatialBus | TransactionBus,
  options: Partial<HeadlessSpatialSessionOptions<HeadlessSpatialBus>> = {},
) {
  return createHeadlessSpatialSession({
    bus: {
      snapshot: () => bus.snapshot(),
      ...(bus.spatial
        ? {
            spatial: (edits, cursor, mode, guard) =>
              bus.spatial!(edits, cursor, mode, guard),
          }
        : {}),
      ...(bus.cancel ? {cancel: () => bus.cancel!()} : {}),
    },
    describe: describeSpatialScene,
    dispatch: (target, proposal, mode) =>
      dispatchSpatialProposal(
        target as unknown as TransactionBus,
        proposal,
        mode,
      ),
    ...options,
  })
}

async function solveBox(
  session: HeadlessSpatialSession,
  expectedRevision?: number,
) {
  const solved = await session.solve({
    operation: 'dropToGround',
    input: {
      objectId: 'box',
      supportId: 'lamp',
      world: new Matrix4().makeTranslation(2, 5, 0).toArray(),
    },
    ...(expectedRevision === undefined ? {} : {expectedRevision}),
    budget: {timeoutMs: 10000, maxTriangles: 1000000},
  })
  expect(solved.status).toBe('placed')
  expect(solved.proposal?.transforms.map((item) => item.uid)).toEqual(['box'])
  return solved
}

function submittedPayload(result: SpatialCommandResult) {
  if (
    !result.result ||
    typeof result.result !== 'object' ||
    Array.isArray(result.result)
  )
    throw new Error('Expected spatial apply payload')
  return result.result as unknown as {
    receipt?: SharedReceipt
    reversible?: boolean
    scope?: unknown
  }
}

function objectPositions(value: unknown) {
  return Object.fromEntries(
    sharedTargets(value)
      .filter((target) => 'position' in target)
      .map((target) => [target.uid, target.position]),
  ) as Record<string, [number, number, number]>
}

function findSkinned(root: Object3D) {
  let result: SkinnedMesh | undefined
  root.traverse((node) => {
    if (!result && node instanceof SkinnedMesh) result = node
  })
  if (!result) throw new Error('Expected a skinned mesh')
  return result
}

function snapshotOf(client: ReturnType<typeof createHeadlessSession>) {
  const value = client.snapshot()
  if (!value) throw new Error('Expected joined shared snapshot')
  return value
}

async function loadAsset(file: string) {
  const io = new WebIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'draco3d.decoder': await draco3dgltf.createDecoderModule(),
    })
  const document = await io.readBinary(new Uint8Array(readFileSync(file)))
  for (const extension of document.getRoot().listExtensionsUsed())
    if (extension.extensionName === KHRDracoMeshCompression.EXTENSION_NAME)
      extension.dispose()
  const bytes = await io.writeBinary(document)
  return new GLTFLoader().parseAsync(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    '',
  )
}

test('真实共享场景与 Node Worker 池：无副作用查询求解、预检、单事务提交及撤销', async () => {
  const pool = createNodeSpatialPool(1, 4)
  const authority = createSharedAuthority({
    scene,
    state: staticState(),
    now: Date.now,
    ttl: 30000,
  })
  const {client, bus} = await connect(authority, 'alice')
  const session = spatialSession(bus, {pool})
  try {
    const beforeClient = structuredClone(snapshotOf(client))
    const beforeRecord = JSON.stringify(authority.record())
    const beforePositions = objectPositions(beforeClient.state)

    const bounds = await session.query({
      operation: 'getCombinedBounds',
      input: {objectIds: ['box']},
      expectedRevision: 0,
    })
    expect(bounds).toMatchObject({
      status: 'ok',
      revision: 0,
      snapshot: {scene, revision: 0},
    })
    expect(pool.stats().started).toBeGreaterThanOrEqual(1)
    expect(pool.stats().completed).toBeGreaterThanOrEqual(1)

    const hit = await session.query({
      operation: 'raycast',
      input: {
        ray: {
          origin: {x: 0, y: 2, z: 0},
          direction: {x: 0, y: -1, z: 0},
        },
        options: {ancestor: 'box'},
      },
    })
    expect(hit.result).toMatchObject({
      objectId: expect.stringContaining('box'),
      distance: 1,
    })

    expect(JSON.stringify(authority.record())).toBe(beforeRecord)
    expect(snapshotOf(client)).toEqual(beforeClient)

    const solved = await solveBox(session, 0)
    expect(JSON.stringify(authority.record())).toBe(beforeRecord)
    expect(snapshotOf(client)).toEqual(beforeClient)

    const preview = await session.apply({
      proposal: solved.proposal!,
      expectedRevision: solved.revision,
      mode: 'preflight',
    })
    expect(preview).toMatchObject({status: 'previewed', revision: 0})
    expect(client.view().lease).toBeUndefined()
    expect(snapshotOf(client)).toEqual(beforeClient)
    expect(JSON.stringify(authority.record())).toBe(beforeRecord)

    const auditBefore = authority.record().audit.length
    const submitted = await session.apply({
      proposal: solved.proposal!,
      expectedRevision: solved.revision,
      mode: 'submit',
    })
    expect(submitted).toMatchObject({status: 'committed', revision: 1})
    const receipt = submittedPayload(submitted).receipt
    expect(receipt).toMatchObject({revision: 1, base: 0, result: 'COMMITTED'})
    expect(receipt?.operations.every((op) => op === 'position')).toBe(true)
    expect(submittedPayload(submitted).reversible).toBe(true)

    const record = authority.record()
    expect(record.revision).toBe(1)
    expect(record.audit).toHaveLength(auditBefore + 1)
    const afterPositions = objectPositions(snapshotOf(client).state)
    expect(afterPositions.box).not.toEqual(beforePositions.box)
    for (const uid of Object.keys(beforePositions))
      if (uid !== 'box')
        expect(afterPositions[uid]).toEqual(beforePositions[uid])

    const undone = await client.undo()
    expect(undone).toMatchObject({ok: true})
    expect(authority.record().revision).toBe(2)
    expect(objectPositions(snapshotOf(client).state)).toEqual(beforePositions)

    await session.dispose()
    expect(session.disposed).toBe(true)
    expect(pool.stats().disposed).toBe(false)
  } finally {
    await session.dispose()
    await pool.dispose()
    await client.close()
  }
  expect(pool.stats()).toMatchObject({
    workers: 0,
    running: 0,
    queued: 0,
    stopping: 0,
  })
}, 30000)

test('capture 拒绝 describe 返回的 scene、incarnation 与 revision 不一致游标', async () => {
  const authority = createSharedAuthority({
    scene,
    state: staticState(),
    now: Date.now,
    ttl: 30000,
  })
  const {client, bus} = await connect(authority, 'alice')
  let mismatch: 'scene' | 'incarnation' | 'revision' | undefined
  const session = spatialSession(bus, {
    describe(snapshot) {
      const description = describeSpatialScene(snapshot)
      if (!mismatch) return description
      return {
        ...description,
        cursor: {
          ...description.cursor,
          [mismatch]:
            mismatch === 'revision'
              ? description.cursor.revision + 1
              : 'other-' + mismatch,
        },
      }
    },
  })
  try {
    expect(session.capture().cursor.revision).toBe(0)
    for (const field of ['scene', 'incarnation', 'revision'] as const) {
      mismatch = field
      await expect(
        session.query({
          operation: 'getWorldBounds',
          input: {objectId: 'box'},
        }),
      ).rejects.toMatchObject({code: 'STALE_SNAPSHOT'})
    }
  } finally {
    await session.dispose()
    await client.close()
  }
})

test('场景 revision、incarnation 与 spatialRevision 变化拒绝旧提案并可在刷新后提交', async () => {
  let spatialVersion = 'spatial-v1'
  const versioned = createSharedAuthority({
    scene,
    state: staticState(),
    now: Date.now,
    ttl: 30000,
    spatialRevision: () => spatialVersion,
  })
  const versionedAlice = await connect(versioned, 'alice')
  const versionedBob = await connect(versioned, 'bob')
  const versionSession = spatialSession(versionedAlice.bus, {
    spatialRevision: () => spatialVersion,
  })
  try {
    const initial = await solveBox(versionSession, 0)
    expect(initial.snapshot.spatialRevision).toBe('spatial-v1')

    spatialVersion = 'spatial-v2'
    await expect(
      versionSession.apply({
        proposal: initial.proposal!,
        expectedRevision: initial.revision,
        mode: 'preflight',
      }),
    ).rejects.toMatchObject({code: 'STALE_SNAPSHOT'})
    expect(versioned.record().revision).toBe(0)

    const freshSpatial = await solveBox(versionSession, 0)
    expect(freshSpatial.snapshot.spatialRevision).toBe('spatial-v2')
    const moved = await versionedBob.client.pipe({
      uid: 'wall',
      base: 0,
      source: 'target | position(10,0,0)',
    })
    expect(moved).toMatchObject({ok: true, receipt: {revision: 1}})

    await expect(
      versionSession.apply({
        proposal: freshSpatial.proposal!,
        expectedRevision: freshSpatial.revision,
        mode: 'submit',
      }),
    ).rejects.toMatchObject({code: 'STALE_SNAPSHOT'})
    expect(versioned.record().revision).toBe(1)

    await versionedAlice.client.refresh()
    expect(snapshotOf(versionedAlice.client).revision).toBe(1)
    const refreshed = await solveBox(versionSession, 1)
    const submitted = await versionSession.apply({
      proposal: refreshed.proposal!,
      expectedRevision: refreshed.revision,
      mode: 'submit',
    })
    expect(submitted).toMatchObject({status: 'committed', revision: 2})

    const replacement = createSharedAuthority({
      scene,
      state: staticState(),
      now: Date.now,
      ttl: 30000,
    })
    const other = await connect(replacement, 'carol')
    const otherSession = spatialSession(other.bus)
    try {
      const replacementProposal = await solveBox(otherSession, 0)
      await expect(
        versionSession.apply({
          proposal: replacementProposal.proposal!,
          expectedRevision: 2,
          mode: 'preflight',
        }),
      ).rejects.toMatchObject({code: 'STALE_SNAPSHOT'})
      expect(versioned.record().revision).toBe(2)
    } finally {
      await otherSession.dispose()
      await other.client.close()
    }
  } finally {
    await versionSession.dispose()
    await versionedAlice.client.close()
    await versionedBob.client.close()
  }
})

test('实时动画时间、真实骨骼姿势与外部资产 revision 控制 GLB 提案', async () => {
  const modelGltf = await loadAsset(
    resolve(__dirname, '../../../../assets/models/Y Bot.glb'),
  )
  const clipGltf = await loadAsset(
    resolve(
      __dirname,
      '../../../../assets/animations/Mixamo Walk In Place.glb',
    ),
  )
  const clip = animationClipForModel(clipGltf, modelGltf.scene)
  expect(clip).toBeDefined()
  const duration = clip!.duration
  expect(duration).toBeGreaterThan(0.5)
  const modelMesh = findSkinned(modelGltf.scene)
  const originalVertices = new Float32Array(
    modelMesh.geometry.attributes.position.array as Float32Array,
  )
  modelGltf.scene.updateMatrixWorld(true)
  const hips = modelGltf.scene.getObjectByName('mixamorigHips')
  expect(hips).toBeDefined()
  const originalHips = hips!.matrixWorld.clone()

  function posedAt(time: number) {
    const model = cloneSkeleton(modelGltf.scene)
    const mixer = new AnimationMixer(model)
    const action = mixer.clipAction(clip!)
    action.setLoop(LoopOnce, 1)
    action.clampWhenFinished = true
    action.play()
    mixer.setTime(time)
    model.updateMatrixWorld(true)
    return model
  }

  const authority = createSharedAuthority({
    scene,
    state: animationState(),
    now: Date.now,
    ttl: 30000,
  })
  const {client, bus} = await connect(authority, 'alice')
  let playhead = 0
  let assetRevision = 'asset-v1'
  const resolverCallTimes: number[] = []
  const initialRecord = JSON.stringify(authority.record())
  const initialSnapshot = structuredClone(snapshotOf(client))
  const session = spatialSession(bus, {
    readTime: () => playhead,
    resolve(item, time) {
      if (item.uid !== 'actor') return undefined
      resolverCallTimes.push(time)
      return {
        content: posedAt(time),
        revision: assetRevision,
        local: new Matrix4(),
      }
    },
  })
  try {
    const start = session.capture()
    const middle = session.capture({time: duration / 2})
    expect(start.cursor).toMatchObject({scene, revision: 0})
    expect(start.snapshot.time).toBe(0)
    expect(middle.snapshot.time).toBe(duration / 2)
    const startActor = start.snapshot.objects.filter((object) =>
      object.id.startsWith('["actor",'),
    )
    const middleActor = middle.snapshot.objects.filter((object) =>
      object.id.startsWith('["actor",'),
    )
    expect(startActor.length).toBeGreaterThan(0)
    expect(startActor.some((object) => object.bones.size > 0)).toBe(true)
    let displacement = 0
    for (const object of startActor) {
      const other = middleActor.find((item) => item.id === object.id)
      if (!other) continue
      for (const [name, position] of object.bones) {
        const compared = other.bones.get(name)
        if (compared)
          displacement = Math.max(displacement, position.distanceTo(compared))
      }
    }
    expect(displacement).toBeGreaterThan(1e-3)
    expect(
      modelMesh.geometry.attributes.position.array as Float32Array,
    ).toEqual(originalVertices)
    modelGltf.scene.updateMatrixWorld(true)
    expect(hips!.matrixWorld.equals(originalHips)).toBe(true)
    expect(JSON.stringify(authority.record())).toBe(initialRecord)
    expect(snapshotOf(client)).toEqual(initialSnapshot)

    playhead = 0
    const first = await solveBox(session, 0)
    expect(first.proposal?.dependencies.time).toBe(0)
    expect(resolverCallTimes.every(Number.isFinite)).toBe(true)
    expect(JSON.stringify(authority.record())).toBe(initialRecord)
    expect(snapshotOf(client)).toEqual(initialSnapshot)
    const beforeReject = JSON.stringify(authority.record())

    playhead = duration / 2
    await expect(
      session.apply({
        proposal: first.proposal!,
        expectedRevision: first.revision,
        mode: 'submit',
      }),
    ).rejects.toMatchObject({code: 'STALE_SNAPSHOT'})
    expect(JSON.stringify(authority.record())).toBe(beforeReject)

    playhead = 0
    const begun = await session.apply({
      proposal: first.proposal!,
      expectedRevision: first.revision,
      mode: 'begin',
    })
    expect(begun.status).toBe('begun')
    expect(client.view().lease).toBeDefined()
    playhead = duration / 2
    const conflicted = await client.commit()
    expect(conflicted).toMatchObject({ok: false, code: 'CONFLICT'})
    expect(client.view().lease).toBeUndefined()
    expect(authority.record().revision).toBe(0)

    const atMiddle = await solveBox(session, 0)
    expect(atMiddle.proposal?.dependencies.time).toBe(duration / 2)
    assetRevision = 'asset-v2'
    await expect(
      session.apply({
        proposal: atMiddle.proposal!,
        expectedRevision: atMiddle.revision,
        mode: 'preflight',
      }),
    ).rejects.toMatchObject({code: 'STALE_SNAPSHOT'})
    expect(authority.record().revision).toBe(0)

    const currentAsset = await solveBox(session, 0)
    const submitted = await session.apply({
      proposal: currentAsset.proposal!,
      expectedRevision: currentAsset.revision,
      mode: 'submit',
    })
    expect(submitted).toMatchObject({status: 'committed', revision: 1})
    expect(submitted.snapshot).toMatchObject({revision: 1})
    expect(authority.record().revision).toBe(1)
  } finally {
    await session.dispose()
    await client.close()
  }
}, 30000)

test('提交成功后并发编辑使快照领先时返回当前 revision 且不丢失并行修改', async () => {
  const subscribers = new Map<string, (revision: number) => void>()
  const authority = createSharedAuthority({
    scene,
    state: staticState(),
    now: Date.now,
    ttl: 30000,
    notify(receipt) {
      for (const notify of subscribers.values()) notify(receipt.revision)
    },
  })
  let bob: Awaited<ReturnType<typeof connect>> | undefined
  let concurrent: SharedResult | undefined
  const aliceActor = actor('alice')
  const aliceTransport: SharedTransport = {
    async send(request) {
      const result = authority.handle(aliceActor, structuredClone(request))
      if (
        request.kind === 'commit' &&
        result.ok &&
        result.receipt &&
        !concurrent
      ) {
        concurrent = await bob!.client.pipe({
          uid: 'wall',
          base: result.receipt.revision,
          source: 'target | position(10,0,0)',
        })
      }
      return result
    },
    subscribe(notify) {
      subscribers.set('alice', notify)
      return () => subscribers.delete('alice')
    },
  }
  bob = await connect(authority, 'bob', {
    async send(request) {
      return authority.handle(actor('bob'), structuredClone(request))
    },
    subscribe(notify) {
      subscribers.set('bob', notify)
      return () => subscribers.delete('bob')
    },
  })
  const alice = await connect(authority, 'alice', aliceTransport)
  const session = spatialSession(alice.bus)
  try {
    const solved = await solveBox(session, 0)
    const submitted = await session.apply({
      proposal: solved.proposal!,
      expectedRevision: 0,
      mode: 'submit',
    })
    expect(concurrent).toMatchObject({
      ok: true,
      receipt: {revision: 2},
    })
    expect(submitted.status).toBe('committed')
    expect(submitted.revision).toBe(2)
    expect(submitted.snapshot.revision).toBe(2)
    expect(submittedPayload(submitted).receipt).toMatchObject({revision: 1})
    expect(snapshotOf(alice.client).revision).toBe(2)
    expect(authority.record().revision).toBe(2)

    await new Promise((done) => setTimeout(done, 20))
    expect(snapshotOf(alice.client).revision).toBe(2)
    const positions = objectPositions(snapshotOf(alice.client).state)
    expect(positions.box).not.toEqual([0, 0, 0])
    expect(positions.wall).toEqual([10, 0, 0])

    expect(await alice.client.undo()).toMatchObject({ok: true})
    const rewound = objectPositions(snapshotOf(alice.client).state)
    expect(rewound.box).toEqual([0, 0, 0])
    expect(rewound.wall).toEqual([10, 0, 0])
    expect(authority.record().revision).toBe(3)
  } finally {
    await session.dispose()
    await alice.client.close()
    await bob!.client.close()
  }
}, 30000)

test('取消与 dispose：AbortSignal、Worker 建树取消、活动任务清理及外部资源所有权', async () => {
  const backing = createNodeSpatialPool(1, 4)
  const authority = createSharedAuthority({
    scene,
    state: staticState(),
    now: Date.now,
    ttl: 30000,
  })
  const {client, bus} = await connect(authority, 'alice')
  let onIndexReady: (() => void) | undefined
  let lastIndex: Awaited<ReturnType<typeof backing.buildIndex>> | undefined
  let hold: Promise<void> | undefined
  let releaseHold: (() => void) | undefined
  let enteredHold: (() => void) | undefined
  let entered = Promise.resolve()
  const pool = {
    async buildIndex(
      snapshot: Parameters<typeof backing.buildIndex>[0],
      options?: Parameters<typeof backing.buildIndex>[1],
    ) {
      if (hold) {
        enteredHold?.()
        await hold
      }
      const index = await backing.buildIndex(snapshot, options)
      lastIndex = index
      onIndexReady?.()
      return index
    },
  }
  let disposedCleanup = 0
  const session = spatialSession(bus, {
    pool,
    onDispose: async () => {
      await Promise.resolve()
      disposedCleanup++
    },
  })
  try {
    const preAborted = new AbortController()
    preAborted.abort()
    await expect(
      session.query(
        {operation: 'getWorldBounds', input: {objectId: 'box'}},
        {signal: preAborted.signal},
      ),
    ).rejects.toMatchObject({code: 'ABORTED'})

    const afterBuild = new AbortController()
    onIndexReady = () => afterBuild.abort()
    await expect(
      session.query(
        {operation: 'getWorldBounds', input: {objectId: 'box'}},
        {signal: afterBuild.signal},
      ),
    ).rejects.toMatchObject({code: 'ABORTED'})
    expect(backing.stats().completed).toBeGreaterThanOrEqual(1)
    expect(() => lastIndex!.objects).toThrow(
      expect.objectContaining({code: 'DISPOSED'}),
    )

    const duringCapture = new AbortController()
    const resolverAbort = spatialSession(bus, {
      resolve(item) {
        if (item.uid === 'box') duringCapture.abort()
        return undefined
      },
    })
    try {
      await expect(
        resolverAbort.query(
          {operation: 'getWorldBounds', input: {objectId: 'box'}},
          {signal: duringCapture.signal},
        ),
      ).rejects.toMatchObject({code: 'ABORTED'})
    } finally {
      await resolverAbort.dispose()
    }

    onIndexReady = undefined
    hold = new Promise<void>((done) => {
      releaseHold = done
    })
    entered = new Promise<void>((done) => {
      enteredHold = done
    })
    const active = session.query({
      operation: 'getWorldBounds',
      input: {objectId: 'box'},
    })
    await entered
    const disposing = session.dispose()
    expect(session.disposed).toBe(true)
    expect(disposedCleanup).toBe(0)
    releaseHold!()
    await expect(active).rejects.toMatchObject({code: 'DISPOSED'})
    await disposing
    expect(disposedCleanup).toBe(1)
    expect(backing.stats().disposed).toBe(false)

    await session.dispose()
    expect(disposedCleanup).toBe(1)
    await expect(
      session.query({operation: 'getWorldBounds', input: {objectId: 'box'}}),
    ).rejects.toMatchObject({code: 'DISPOSED'})
    await expect(
      session.solve({operation: 'dropToGround', input: {objectId: 'box'}}),
    ).rejects.toMatchObject({code: 'DISPOSED'})
    await expect(session.apply({})).rejects.toMatchObject({
      code: 'DISPOSED',
    })
    expect(() => session.capture()).toThrow(
      expect.objectContaining({code: 'DISPOSED'}),
    )
  } finally {
    releaseHold?.()
    await session.dispose()
    await backing.dispose()
    await client.close()
  }
  expect(backing.stats()).toMatchObject({workers: 0, disposed: true})
}, 30000)
