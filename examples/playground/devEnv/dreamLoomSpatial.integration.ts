import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer} from 'node:http'
import type {AddressInfo} from 'node:net'
import {readFileSync} from 'node:fs'
import {Matrix4} from 'three'
import {configureSharedModeling} from '../../../packages/workbench/src/scene/collaboration/protocol'
import {sharedTargets} from '../../../packages/workbench/src/scene/collaboration/domain'
import {
  createSharedClient,
  sharedHttp,
} from '../../../packages/workbench/src/scene/collaboration/client'
import {editBridgeRegistry} from '../../../packages/workbench/src/scene/agent/editBridge'
import type {
  SpatialApplyRequest,
  SpatialCommandResult,
  SpatialProposalDto,
  SpatialQueryRequest,
} from '../../../packages/workbench/src/scene/spatial/dto'
import {createExampleHost, exampleScene} from './sharedHost'

configureSharedModeling(
  new WebAssembly.Instance(
    new WebAssembly.Module(
      readFileSync('packages/workbench/src/scene/modeling/kernel.wasm'),
    ),
  ),
)

async function expectCode(run: () => Promise<unknown>, code: string) {
  let caught: unknown
  try {
    await run()
  } catch (error) {
    caught = error
  }
  assert.equal((caught as {code?: string} | undefined)?.code, code)
}

function proposalOf(result: SpatialCommandResult): SpatialProposalDto {
  assert.equal(result.status, 'placed')
  assert.ok(result.proposal)
  return result.proposal
}

function submittedReceiptWrites(result: SpatialCommandResult): string[] {
  assert.equal(result.status, 'committed')
  const payload = result.result as {
    receipt?: {writes?: unknown}
  }
  assert.ok(Array.isArray(payload.receipt?.writes))
  return payload.receipt.writes
}

function solveRequest(expectedRevision: number): SpatialQueryRequest {
  return {
    operation: 'dropToGround',
    input: {
      objectId: 'box-a',
      supportId: 'box-b',
      world: new Matrix4().makeTranslation(-0.75, 5, 0).toArray(),
    },
    expectedRevision,
    budget: {timeoutMs: 10000},
  }
}

function applyRequest(
  proposal: SpatialProposalDto,
  expectedRevision: number,
  mode: 'preflight' | 'begin' | 'submit',
): SpatialApplyRequest {
  return {proposal, expectedRevision, mode}
}

function positionOf(state: unknown, uid: string) {
  return sharedTargets(state).find((target) => target.uid === uid)?.position
}

async function main() {
  let playbackTime = 0
  let assetRevision = 'stage-assets-v1'
  const host = createExampleHost({
    state: exampleScene(),
    spatialRevision: () => assetRevision,
    now: Date.now,
    ttl: 60000,
  })
  const server = createServer(host.handle)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url =
    'http://127.0.0.1:' +
    (server.address() as AddressInfo).port +
    '/collaboration'
  const connect = (token: string) =>
    createSharedClient({
      transport: sharedHttp(
        url,
        token,
        `dreamloom-${token}`.padEnd(32, '0'),
        10_000,
      ),
      pollMs: 60000,
    })
  const clients = {
    agentA: connect('agent-a'),
    agentB: connect('agent-b'),
    owner: connect('alice'),
  }
  try {
    for (const [name, client] of Object.entries(clients))
      assert.equal((await client.join()).ok, true, `${name} 加入协作场景`)

    const spatial = {
      readTime: () => playbackTime,
      spatialRevision: () => assetRevision,
    }
    const agentA = editBridgeRegistry(clients.agentA, {spatial})
    const agentB = editBridgeRegistry(clients.agentB, {spatial})
    const owner = editBridgeRegistry(clients.owner, {spatial})
    const disabled = editBridgeRegistry(clients.agentB, {spatial: false})
    let requestSeq = 0
    const run = <T>(registry: typeof agentA, name: string, args: unknown) =>
      registry.execute(name, args, {
        requestId: `${name}-${++requestSeq}`,
        signal: new AbortController().signal,
      }) as Promise<T>

    const beforeRevision = clients.owner.view().snapshot!.revision
    const originalPosition = positionOf(
      clients.owner.view().snapshot!.state,
      'box-a',
    )?.slice()
    const bounds = await run<SpatialCommandResult>(agentA, 'spatial.query', {
      operation: 'getWorldBounds',
      input: {objectId: 'box-a'},
      expectedRevision: beforeRevision,
    })
    assert.equal(bounds.status, 'ok')
    assert.equal(bounds.snapshot.spatialRevision, assetRevision)

    await expectCode(
      () =>
        run(owner, 'spatial.query', {
          operation: 'getWorldBounds',
          input: {objectId: 'box-a'},
        }),
      'FORBIDDEN',
    )
    await expectCode(
      () =>
        run(disabled, 'spatial.query', {
          operation: 'getWorldBounds',
          input: {objectId: 'box-a'},
        }),
      'CAPABILITY_UNAVAILABLE',
    )

    const initial = proposalOf(
      await run<SpatialCommandResult>(
        agentA,
        'spatial.solve',
        solveRequest(beforeRevision),
      ),
    )
    const auditBeforeConflicts = host.authority.record().audit.length

    playbackTime = 0.25
    await expectCode(
      () =>
        run(agentA, 'spatial.apply', {
          proposal: initial,
          expectedRevision: beforeRevision,
          mode: 'preflight',
        }),
      'REVISION_CONFLICT',
    )
    playbackTime = 0
    assetRevision = 'stage-assets-v2'
    await expectCode(
      () =>
        run(agentA, 'spatial.apply', {
          proposal: initial,
          expectedRevision: beforeRevision,
          mode: 'preflight',
        }),
      'REVISION_CONFLICT',
    )
    assert.equal(host.authority.record().audit.length, auditBeforeConflicts)

    const current = proposalOf(
      await run<SpatialCommandResult>(
        agentA,
        'spatial.solve',
        solveRequest(beforeRevision),
      ),
    )
    const preview = await run<SpatialCommandResult>(
      agentA,
      'spatial.apply',
      applyRequest(current, beforeRevision, 'preflight'),
    )
    assert.equal(preview.status, 'previewed')
    assert.equal(clients.agentA.view().lease, undefined)
    assert.equal(host.authority.record().audit.length, auditBeforeConflicts)

    const submitted = await run<SpatialCommandResult>(
      agentA,
      'spatial.apply',
      applyRequest(current, beforeRevision, 'submit'),
    )
    assert.equal(submitted.status, 'committed')
    assert.equal(submitted.revision, beforeRevision + 1)
    assert.deepEqual(submittedReceiptWrites(submitted), ['transform:box-a'])
    assert.equal((await clients.owner.refresh()).ok, true, '刷新提交结果')
    const moved = positionOf(clients.owner.view().snapshot!.state, 'box-a')
    assert.deepEqual(moved, [-0.75, 1.5, 0])
    assert.equal((await clients.agentB.refresh()).ok, true, '同步对端场景版本')
    const peerBounds = await run<SpatialCommandResult>(
      agentB,
      'spatial.query',
      {
        operation: 'getWorldBounds',
        input: {objectId: 'box-a'},
        expectedRevision: submitted.revision,
      },
    )
    assert.equal(peerBounds.revision, submitted.revision)

    assert.equal((await clients.agentA.undo()).ok, true, '撤销空间提交')
    assert.equal((await clients.owner.refresh()).ok, true, '刷新撤销结果')
    const afterUndo = clients.owner.view().snapshot!.revision
    assert.deepEqual(
      positionOf(clients.owner.view().snapshot!.state, 'box-a'),
      originalPosition,
    )

    const forLifecycle = proposalOf(
      await run<SpatialCommandResult>(
        agentA,
        'spatial.solve',
        solveRequest(afterUndo),
      ),
    )
    const auditBeforeLifecycle = host.authority.record().audit.length
    const begun = await run<SpatialCommandResult>(
      agentA,
      'spatial.apply',
      applyRequest(forLifecycle, afterUndo, 'begin'),
    )
    assert.equal(begun.status, 'begun')
    assert.ok(clients.agentA.view().lease)
    const cancelled = await run<SpatialCommandResult>(
      agentA,
      'spatial.cancel',
      undefined,
    )
    assert.equal(cancelled.status, 'cancelled')
    assert.equal(clients.agentA.view().lease, undefined)
    assert.equal(host.authority.record().audit.length, auditBeforeLifecycle)

    await run<SpatialCommandResult>(
      agentA,
      'spatial.apply',
      applyRequest(forLifecycle, afterUndo, 'begin'),
    )
    const committed = await run<SpatialCommandResult>(
      agentA,
      'spatial.commit',
      undefined,
    )
    assert.equal(committed.status, 'committed')
    assert.equal(committed.revision, afterUndo + 1)
    assert.equal(clients.agentA.view().lease, undefined)
    const recovered = await run<SpatialCommandResult>(
      agentA,
      'spatial.recover',
      undefined,
    )
    assert.equal(recovered.status, 'recovered')
    assert.equal(recovered.revision, committed.revision)

    console.log(
      JSON.stringify({
        scene: 'dreamloom-stage',
        beforeRevision,
        submittedRevision: submitted.revision,
        committedRevision: committed.revision,
        commandCount: agentA
          .describe()
          .commands.filter((command) => command.name.startsWith('spatial.'))
          .length,
      }),
    )
  } finally {
    await Promise.all(
      Object.values(clients).map(async (client) => {
        await client.close()
      }),
    )
    host.close()
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
