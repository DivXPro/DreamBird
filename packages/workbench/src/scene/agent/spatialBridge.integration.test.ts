import {createHash} from 'node:crypto'
import {once} from 'node:events'
import {readFileSync} from 'node:fs'
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http'
import type {AddressInfo} from 'node:net'
import {join} from 'node:path'
import {
  Bone,
  BoxGeometry,
  type BufferGeometry,
  Float32BufferAttribute,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
} from 'three'
import {createSharedAuthority} from '../collaboration/authority'
import {createSharedClient, sharedHttp} from '../collaboration/client'
import {sharedTargets} from '../collaboration/domain'
import {domainFixture} from '../collaboration/domainFixture'
import {configureSharedModeling} from '../collaboration/domainModeling'
import {geometryMime} from '../collaboration/geometryTransport'
import type {SharedActor, SharedRequest} from '../collaboration/shared'
import type {
  SpatialApplyRequest,
  SpatialCommandResult,
  SpatialProposalDto,
  SpatialQueryRequest,
} from '../spatial/dto'
import {editBridgeRegistry} from './editBridge'
import type {RemoteSpatialBridgeOptions} from './remoteSpatialBridge'
import {
  SPATIAL_BRIDGE_COMMAND_NAMES,
  SPATIAL_BRIDGE_LIFECYCLE_COMMAND_NAMES,
} from './spatialBridgeProtocol'

const SCENE = 'bridge-spatial'
const NOW = 10_000_000
const TTL = 300_000

configureSharedModeling(
  new WebAssembly.Instance(
    new WebAssembly.Module(
      readFileSync(join(__dirname, '../modeling/kernel.wasm')),
    ),
  ),
)

function actorFor(token: string, operations?: readonly string[]): SharedActor {
  const base: SharedActor = {
    id: token,
    session: token + '-session',
    scene: SCENE,
    type: operations ? 'agent' : 'human',
  }
  return operations
    ? {
        ...base,
        delegation: {
          from: 'owner',
          expires: NOW + TTL,
          operations: [...operations],
          resources: ['*'],
          maxEdits: 8,
        },
      }
    : base
}

function createHttpAuthorityHost(state: ReturnType<typeof domainFixture>) {
  const actors: Record<string, SharedActor> = {
    owner: actorFor('owner'),
    'agent-a': actorFor('agent-a', ['position', 'rotate', 'scale']),
    'agent-b': actorFor('agent-b', ['position', 'rotate', 'scale']),
    limited: actorFor('limited', ['rotate']),
  }
  let authority = createSharedAuthority({
    scene: SCENE,
    state,
    now: () => NOW,
    ttl: TTL,
  })
  let dropCommitReply = false
  const server = createServer((req, res) => {
    void handleAuthorityRequest(req, res).catch((error: unknown) => {
      if (res.headersSent) {
        res.destroy()
        return
      }
      res.statusCode = 500
      res.setHeader('Content-Type', 'application/json')
      res.end(
        JSON.stringify({
          ok: false,
          code: 'INVALID',
          message: error instanceof Error ? error.message : 'HTTP failure',
        }),
      )
    })
  })

  async function readBody(req: IncomingMessage): Promise<{
    protocol?: number
    request?: SharedRequest
    geometry?: unknown
  }> {
    const chunks: Uint8Array[] = []
    for await (const chunk of req) chunks.push(Uint8Array.from(chunk))
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  }

  async function handleAuthorityRequest(
    req: IncomingMessage,
    res: ServerResponse,
  ) {
    if (req.method !== 'POST') {
      res.statusCode = 405
      res.end()
      return
    }
    const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '')
    const frame = await readBody(req)
    if (frame.protocol !== 4 || !frame.request) {
      res.statusCode = 400
      res.end()
      return
    }
    const actor = actors[token]
    const clientKey = req.headers['x-scene-client']
    if (!actor || typeof clientKey !== 'string') {
      res.statusCode = 403
      res.end()
      return
    }
    const session = createHash('sha256')
      .update(JSON.stringify([actor.session, clientKey]))
      .digest('hex')
    const scoped = {...actor, session}
    const result =
      frame.request.kind === 'snapshot'
        ? authority.snapshotReply(scoped, frame.request.since, frame.geometry)
        : authority.handle(scoped, frame.request)
    if (frame.request.kind === 'commit' && dropCommitReply) {
      dropCommitReply = false
      res.destroy()
      return
    }
    if (result instanceof Uint8Array) {
      res.statusCode = 200
      res.setHeader('Content-Type', geometryMime)
      res.end(result)
      return
    }
    res.statusCode = 200
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(result))
  }

  return {
    authority: () => authority,
    replaceAuthority(nextState: ReturnType<typeof domainFixture>) {
      authority = createSharedAuthority({
        scene: SCENE,
        state: nextState,
        now: () => NOW,
        ttl: TTL,
      })
    },
    dropNextCommitReply() {
      dropCommitReply = true
    },
    async start() {
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      const {port} = server.address() as AddressInfo
      return `http://127.0.0.1:${port}/collaboration`
    },
    async close() {
      await new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      })
    },
  }
}

function connect(url: string, token: string) {
  return createSharedClient({
    transport: sharedHttp(url, token, `bridge-test-${token}`, 10_000),
    pollMs: 60_000,
  })
}

function call<T>(
  registry: ReturnType<typeof editBridgeRegistry>,
  requestId: string,
  name: string,
  args: unknown,
): Promise<T> {
  return registry.execute(name, args, {
    requestId,
    signal: new AbortController().signal,
  }) as Promise<T>
}

function positionOf(state: unknown, uid: string): number[] | undefined {
  return sharedTargets(state).find((target) => target.uid === uid)?.position
}

function skinnedGeometry(): BufferGeometry {
  const geometry = new BoxGeometry(1, 1, 1)
  const position = geometry.getAttribute('position')
  geometry.setAttribute(
    'skinIndex',
    new Uint16BufferAttribute(new Uint16Array(position.count * 4), 4),
  )
  const weights = new Float32Array(position.count * 4)
  for (let i = 0; i < position.count; i++) weights[i * 4] = 1
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4))
  return geometry
}

function createSpatialOptions(): {
  options: RemoteSpatialBridgeOptions
  state: {time: number; poseX: number; lampRevision: string}
} {
  const state = {time: 0, poseX: 0, lampRevision: 'lamp-v1'}
  const actorGeometry = skinnedGeometry()
  const actorMaterial = new MeshBasicMaterial({color: '#4488cc'})
  const filmGeometry = new BoxGeometry(0.5, 1, 0.5)
  const filmMaterial = new MeshBasicMaterial({color: '#cc8844'})
  const lampGeometry = new BoxGeometry(2, 0.25, 2)
  const lampMaterial = new MeshBasicMaterial({color: '#777777'})
  return {
    state,
    options: {
      readTime: () => state.time,
      resolveAsset(item, sampleTime) {
        if (item.uid === 'actor') {
          const actor = new SkinnedMesh(actorGeometry, actorMaterial)
          const bone = new Bone()
          bone.name = 'Root'
          actor.add(bone)
          bone.position.set(state.poseX, 0, 0)
          actor.updateMatrixWorld(true)
          actor.bind(new Skeleton([bone], [new Matrix4()]), new Matrix4())
          return {
            content: actor,
            revision: 'actor-v1',
            local: new Matrix4().makeTranslation(6, 0, 0),
          }
        }
        if (item.uid === 'film')
          return {
            content: new Mesh(filmGeometry, filmMaterial),
            revision: 'film-v1',
            local: new Matrix4().makeTranslation(8, sampleTime * 0.25, 0),
          }
        if (item.uid === 'lamp')
          return {
            content: new Mesh(lampGeometry, lampMaterial),
            revision: state.lampRevision,
          }
        return undefined
      },
    },
  }
}

function solveRequest(expectedRevision: number): SpatialQueryRequest {
  return {
    operation: 'dropToGround',
    input: {
      objectId: 'box',
      supportId: 'lamp',
      world: new Matrix4().makeTranslation(2, 5, 0).toArray(),
    },
    expectedRevision,
  }
}

function applyRequest(
  proposal: SpatialProposalDto,
  expectedRevision: number,
  mode: 'preflight' | 'begin' | 'submit' = 'submit',
): SpatialApplyRequest {
  return {proposal, expectedRevision, mode}
}

function proposalFrom(result: SpatialCommandResult): SpatialProposalDto {
  expect(result.status).toBe('placed')
  expect(result.proposal).toBeDefined()
  return result.proposal!
}

test('空间桥接协议冻结六个 JSON 命令,新增模块不直接依赖 Three.js', () => {
  expect(SPATIAL_BRIDGE_COMMAND_NAMES).toEqual([
    'spatial.query',
    'spatial.solve',
    'spatial.apply',
    'spatial.commit',
    'spatial.cancel',
    'spatial.recover',
  ])
  expect(Object.isFrozen(SPATIAL_BRIDGE_COMMAND_NAMES)).toBe(true)
  expect(SPATIAL_BRIDGE_LIFECYCLE_COMMAND_NAMES).toEqual([
    'spatial.commit',
    'spatial.cancel',
    'spatial.recover',
  ])
  for (const file of ['spatialBridgeProtocol.ts', 'remoteSpatialBridge.ts']) {
    const source = readFileSync(join(__dirname, file), 'utf8')
    expect(source).not.toMatch(/from\s+['"]three(?:\/[^'"]*)?['"]/)
  }
})

test('真实 HTTP 双代理完成授权、预检、单次撤销、过期复核及 begin 生命周期', async () => {
  const host = createHttpAuthorityHost(domainFixture())
  const url = await host.start()
  const clients = {
    owner: connect(url, 'owner'),
    a: connect(url, 'agent-a'),
    b: connect(url, 'agent-b'),
    limited: connect(url, 'limited'),
  }
  try {
    for (const [token, client] of Object.entries(clients)) {
      const joined = await client.join()
      if (!joined.ok)
        throw new Error(`${token} join failed: ${JSON.stringify(joined)}`)
      expect(joined.ok).toBe(true)
    }

    const {options, state: evaluator} = createSpatialOptions()
    const registryA = editBridgeRegistry(clients.a, {spatial: options})
    const registryB = editBridgeRegistry(clients.b, {
      spatial: options,
    })
    const ownerRegistry = editBridgeRegistry(clients.owner)
    const limitedRegistry = editBridgeRegistry(clients.limited, {
      spatial: options,
    })
    const disabledRegistry = editBridgeRegistry(clients.a, {spatial: false})

    const described = registryA
      .describe()
      .commands.filter((command) => command.name.startsWith('spatial.'))
    expect(described.map((command) => command.name).sort()).toEqual(
      [...SPATIAL_BRIDGE_COMMAND_NAMES].sort(),
    )
    expect(
      described.find((command) => command.name === 'spatial.apply'),
    ).toMatchObject({
      kind: 'mutation',
      stateDomain: 'transport',
      undoable: 'single-step',
      completion: 'committed',
      inputSchema: {
        required: ['proposal', 'expectedRevision'],
        properties: {mode: {enum: ['preflight', 'begin', 'submit']}},
      },
      outputSchema: {properties: {revision: {type: 'integer'}}},
    })
    for (const name of SPATIAL_BRIDGE_LIFECYCLE_COMMAND_NAMES)
      expect(described.find((command) => command.name === name)).toMatchObject({
        kind: 'mutation',
        stateDomain: 'transport',
        completion: 'committed',
        inputSchema: {type: 'object', additionalProperties: false},
        outputSchema: {
          properties: {
            command: {enum: [...SPATIAL_BRIDGE_LIFECYCLE_COMMAND_NAMES]},
            cursor: {required: ['scene', 'incarnation', 'revision']},
          },
        },
      })

    await expect(
      call(ownerRegistry, 'owner-query', 'spatial.query', {
        operation: 'getWorldBounds',
        input: {objectId: 'box'},
      }),
    ).rejects.toMatchObject({code: 'FORBIDDEN'})
    await expect(
      call(disabledRegistry, 'disabled-query', 'spatial.query', {
        operation: 'getWorldBounds',
        input: {objectId: 'box'},
      }),
    ).rejects.toMatchObject({code: 'CAPABILITY_UNAVAILABLE'})

    const bounds = await call<SpatialCommandResult>(
      registryA,
      'bounds',
      'spatial.query',
      {
        operation: 'getWorldBounds',
        input: {objectId: 'box'},
        expectedRevision: 0,
      },
    )
    expect(bounds).toMatchObject({
      command: 'spatial.query',
      operation: 'getWorldBounds',
      status: 'ok',
      revision: 0,
      snapshot: {scene: SCENE, revision: 0},
      result: {aabb: {min: expect.any(Object), max: expect.any(Object)}},
    })

    const solved0 = await call<SpatialCommandResult>(
      registryA,
      'solve-0',
      'spatial.solve',
      solveRequest(0),
    )
    const proposal0 = proposalFrom(solved0)
    expect(proposal0.transforms).toEqual([
      {uid: 'box', props: expect.any(Object)},
    ])
    expect(host.authority().record().revision).toBe(0)
    expect(host.authority().record().audit).toHaveLength(0)

    await expect(
      call(
        limitedRegistry,
        'limited-preflight',
        'spatial.apply',
        applyRequest(proposal0, 0, 'preflight'),
      ),
    ).rejects.toMatchObject({code: 'FORBIDDEN'})

    const preview = await call<SpatialCommandResult>(
      registryA,
      'preflight-0',
      'spatial.apply',
      applyRequest(proposal0, 0, 'preflight'),
    )
    expect(preview).toMatchObject({
      command: 'spatial.apply',
      status: 'previewed',
      revision: 0,
    })
    expect(host.authority().record().revision).toBe(0)
    expect(host.authority().record().audit).toHaveLength(0)
    expect(clients.a.view().lease).toBeUndefined()

    const submitted0 = await call<SpatialCommandResult>(
      registryA,
      'submit-0',
      'spatial.apply',
      applyRequest(proposal0, 0, 'submit'),
    )
    expect(submitted0).toMatchObject({
      command: 'spatial.apply',
      status: 'committed',
      revision: 1,
      result: {receipt: {revision: 1, writes: ['transform:box']}},
    })
    expect(host.authority().record().audit).toHaveLength(1)

    const undone = await call<{revision: number}>(
      registryA,
      'undo-1',
      'history.undo',
      {expectedRevision: 1},
    )
    expect(undone.revision).toBe(2)
    expect(positionOf(clients.a.view().snapshot!.state, 'box')).toEqual([
      0, 0, 0,
    ])

    expect(await clients.b.refresh()).toMatchObject({ok: true})
    const proposal2 = proposalFrom(
      await call<SpatialCommandResult>(
        registryA,
        'solve-2',
        'spatial.solve',
        solveRequest(2),
      ),
    )
    const wallEdit = await call<{revision: number}>(
      registryB,
      'wall-edit',
      'objects.update',
      {
        expectedRevision: 2,
        objectId: 'model:Wall',
        props: {position: {x: 0, y: 1, z: 0}},
      },
    )
    expect(wallEdit.revision).toBe(3)
    const auditBeforeStale = host.authority().record().audit.length
    await expect(
      call(
        registryA,
        'stale-revision',
        'spatial.apply',
        applyRequest(proposal2, 2, 'submit'),
      ),
    ).rejects.toMatchObject({code: 'REVISION_CONFLICT'})
    expect(host.authority().record().audit).toHaveLength(auditBeforeStale)
    expect(clients.a.view().lease).toBeUndefined()
    expect(await clients.a.refresh()).toMatchObject({ok: true})

    const proposal3 = proposalFrom(
      await call<SpatialCommandResult>(
        registryA,
        'solve-3',
        'spatial.solve',
        solveRequest(3),
      ),
    )
    evaluator.time = 0.25
    await expect(
      call(
        registryA,
        'stale-time',
        'spatial.apply',
        applyRequest(proposal3, 3, 'submit'),
      ),
    ).rejects.toMatchObject({code: 'REVISION_CONFLICT'})
    evaluator.time = 0

    evaluator.poseX = 0.5
    await expect(
      call(
        registryA,
        'stale-pose',
        'spatial.apply',
        applyRequest(proposal3, 3, 'submit'),
      ),
    ).rejects.toMatchObject({code: 'REVISION_CONFLICT'})
    evaluator.poseX = 0

    evaluator.lampRevision = 'lamp-v2'
    await expect(
      call(
        registryA,
        'stale-resource',
        'spatial.apply',
        applyRequest(proposal3, 3, 'submit'),
      ),
    ).rejects.toMatchObject({code: 'REVISION_CONFLICT'})
    evaluator.lampRevision = 'lamp-v1'

    await expect(
      call(registryA, 'stale-incarnation', 'spatial.apply', {
        ...applyRequest(proposal3, 3, 'submit'),
        proposal: {
          ...proposal3,
          cursor: {...proposal3.cursor, incarnation: 'replaced'},
        },
      }),
    ).rejects.toMatchObject({code: 'REVISION_CONFLICT'})

    const recomputed = proposalFrom(
      await call<SpatialCommandResult>(
        registryA,
        'solve-recomputed',
        'spatial.solve',
        solveRequest(3),
      ),
    )
    const otherPositions = sharedTargets(clients.a.view().snapshot!.state)
      .filter((target) => target.uid !== 'box')
      .map(({uid, position}) => ({uid, position}))
    const submitted3 = await call<SpatialCommandResult>(
      registryA,
      'submit-recomputed',
      'spatial.apply',
      applyRequest(recomputed, 3, 'submit'),
    )
    expect(submitted3).toMatchObject({
      status: 'committed',
      revision: 4,
      result: {receipt: {revision: 4, writes: ['transform:box']}},
    })
    expect(positionOf(clients.a.view().snapshot!.state, 'wall')).toEqual([
      0, 1, 0,
    ])
    expect(positionOf(clients.a.view().snapshot!.state, 'box')).not.toEqual([
      0, 0, 0,
    ])
    expect(
      sharedTargets(clients.a.view().snapshot!.state)
        .filter((target) => target.uid !== 'box')
        .map(({uid, position}) => ({uid, position})),
    ).toEqual(otherPositions)

    await call(registryA, 'undo-4', 'history.undo', {expectedRevision: 4})
    const solved5 = proposalFrom(
      await call<SpatialCommandResult>(
        registryA,
        'solve-5',
        'spatial.solve',
        solveRequest(5),
      ),
    )
    await expect(
      call(registryA, 'invalid-commit', 'spatial.commit', {
        expectedRevision: 5,
      }),
    ).rejects.toMatchObject({code: 'INVALID_ARGUMENT'})
    const begun = await call<SpatialCommandResult>(
      registryA,
      'begin-5',
      'spatial.apply',
      applyRequest(solved5, 5, 'begin'),
    )
    expect(begun).toMatchObject({status: 'begun', revision: 5})
    expect(clients.a.view().lease).toBeDefined()
    const cancelled = await call<{
      status: string
      revision: number
      command: string
      result: {cancelled: boolean}
    }>(registryA, 'cancel-5', 'spatial.cancel', {})
    expect(cancelled).toMatchObject({
      command: 'spatial.cancel',
      status: 'cancelled',
      revision: 5,
      result: {cancelled: true},
    })
    expect(clients.a.view().lease).toBeUndefined()
    expect(host.authority().record().revision).toBe(5)

    await call(
      registryA,
      'begin-5-again',
      'spatial.apply',
      applyRequest(solved5, 5, 'begin'),
    )
    const committed = await call<{
      command: string
      status: string
      revision: number
      result: {receipt: {revision: number}}
    }>(registryA, 'commit-5', 'spatial.commit', undefined)
    expect(committed).toMatchObject({
      command: 'spatial.commit',
      status: 'committed',
      revision: 6,
      result: {receipt: {revision: 6}},
    })
    expect(clients.a.view().lease).toBeUndefined()

    const recovered = await call<{
      command: string
      status: string
      revision: number
      result: {recovered: boolean}
    }>(registryA, 'recover-6', 'spatial.recover', {})
    expect(recovered).toMatchObject({
      command: 'spatial.recover',
      status: 'recovered',
      revision: 6,
      result: {recovered: true},
    })
    expect(host.authority().record().revision).toBe(6)
  } finally {
    await Promise.all(Object.values(clients).map((client) => client.close()))
    await host.close()
  }
})

test('权威实例替换后旧提案因 incarnation 改变被拒绝', async () => {
  const host = createHttpAuthorityHost(domainFixture())
  const url = await host.start()
  const clientA = connect(url, 'agent-a')
  let replacement: ReturnType<typeof connect> | undefined
  try {
    expect(await clientA.join()).toMatchObject({ok: true})
    const {options} = createSpatialOptions()
    const registryA = editBridgeRegistry(clientA, {spatial: options})
    const proposal = proposalFrom(
      await call<SpatialCommandResult>(
        registryA,
        'solve-before-replace',
        'spatial.solve',
        solveRequest(0),
      ),
    )
    const previousIncarnation = proposal.cursor.incarnation
    host.replaceAuthority(domainFixture())
    expect(host.authority().record().incarnation).not.toBe(previousIncarnation)
    replacement = connect(url, 'agent-b')
    expect(await replacement.join()).toMatchObject({ok: true})
    const replacementRegistry = editBridgeRegistry(replacement, {
      spatial: options,
    })
    await expect(
      call(
        replacementRegistry,
        'stale-incarnation-actual',
        'spatial.apply',
        applyRequest(proposal, proposal.cursor.revision, 'submit'),
      ),
    ).rejects.toMatchObject({code: 'REVISION_CONFLICT'})
    expect(host.authority().record().audit).toHaveLength(0)
  } finally {
    await Promise.all([
      clientA.close(),
      ...(replacement ? [replacement.close()] : []),
    ])
    await host.close()
  }
})

test('spatial.recover 在提交响应丢失后查询并完成同一待提交请求', async () => {
  const host = createHttpAuthorityHost(domainFixture())
  const url = await host.start()
  const client = connect(url, 'agent-a')
  try {
    expect(await client.join()).toMatchObject({ok: true})
    const {options} = createSpatialOptions()
    const registry = editBridgeRegistry(client, {spatial: options})
    const proposal = proposalFrom(
      await call<SpatialCommandResult>(
        registry,
        'solve-before-lost-reply',
        'spatial.solve',
        solveRequest(0),
      ),
    )
    host.dropNextCommitReply()
    await expect(
      call(
        registry,
        'submit-lost-reply',
        'spatial.apply',
        applyRequest(proposal, 0, 'submit'),
      ),
    ).rejects.toMatchObject({
      code: 'INVALID_STATE',
      details: {spatialCode: 'INVALID_STATE'},
    })
    expect(client.view().pending).toBeDefined()
    expect(client.view().lease).toBeDefined()
    expect(host.authority().record().revision).toBe(1)
    expect(host.authority().record().audit).toHaveLength(1)

    const recovered = await call<{
      command: string
      status: string
      revision: number
      cursor: {scene: string; revision: number}
      result: {recovered: boolean; receipt: {revision: number}}
    }>(registry, 'recover-lost-reply', 'spatial.recover', undefined)
    expect(recovered).toMatchObject({
      command: 'spatial.recover',
      status: 'recovered',
      revision: 1,
      cursor: {scene: SCENE, revision: 1},
      result: {recovered: true, receipt: {revision: 1}},
    })
    expect(client.view().pending).toBeUndefined()
    expect(client.view().lease).toBeUndefined()
    expect(host.authority().record().revision).toBe(1)
    expect(host.authority().record().audit).toHaveLength(1)
    expect(positionOf(client.view().snapshot!.state, 'box')).not.toEqual([
      0, 0, 0,
    ])
  } finally {
    await client.close()
    await host.close()
  }
})
