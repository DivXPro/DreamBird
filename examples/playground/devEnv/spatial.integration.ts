import {readFileSync} from 'node:fs'
import {Matrix4} from 'three'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer} from 'node:http'
import type {AddressInfo} from 'node:net'
import {createExampleHost, exampleScene} from './sharedHost'

async function main() {
  const {
    createHeadlessSession,
    configureSharedModeling,
    describeSpatialScene,
    dispatchSpatialProposal,
    sharedHttp,
  } = await import('@dreamerbird/workbench/collaboration')

  const {
    captureSharedSpatialSnapshot,
    createSpatialProposal,
    createPlacementSolver,
  } = await import('@dreamerbird/workbench/spatial')
  const {createNodeSpatialPool} = await import(
    '@dreamerbird/workbench/spatial/node'
  )
  const pool = createNodeSpatialPool(1)
  configureSharedModeling(
    new WebAssembly.Instance(
      new WebAssembly.Module(
        readFileSync('packages/workbench/src/scene/modeling/kernel.wasm'),
      ),
    ),
  )
  let stamp = 'assets-1',
    time = 0
  const host = createExampleHost({
    spatialRevision: () => stamp,
    state: exampleScene(),
    now: Date.now,
    ttl: 6000,
  })
  const server = createServer(host.handle)
  server.on('upgrade', (req, socket, head) =>
    host.sockets.handleUpgrade(req, socket, head, (client) =>
      host.sockets.emit('connection', client),
    ),
  )
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const {port} = server.address() as AddressInfo
  const url = 'http://127.0.0.1:' + port + '/collaboration'
  const agents = ['agent-a', 'agent-b'].map((token) =>
    createHeadlessSession({transport: sharedHttp(url, token)}),
  )
  try {
    const [a, b] = agents
    for (const joined of await Promise.all(agents.map((agent) => agent.join())))
      assert.ok(joined.ok, JSON.stringify(joined))
    async function solve() {
      const input = captureSharedSpatialSnapshot(
        describeSpatialScene(a.snapshot()!),
        {spatialRevision: stamp, readTime: () => time},
      )
      const index = await pool.buildIndex(input.snapshot)
      try {
        const placed = createPlacementSolver(index).dropToGround('box-a', {
          supportId: 'box-b',
          world: new Matrix4().makeTranslation(-0.75, 5, 0),
        })
        assert.equal(placed.status, 'placed')
        return createSpatialProposal(input, placed)
      } finally {
        index.dispose()
      }
    }
    const old = await solve()
    assert.ok((await dispatchSpatialProposal(a, old, 'begin')).ok)
    stamp = 'assets-2'
    const replaced = await a.commit()
    assert.ok(!replaced.ok && replaced.code === 'CONFLICT')
    assert.equal(host.authority.record().revision, 0)
    const animated = await solve()
    assert.ok((await dispatchSpatialProposal(a, animated, 'begin')).ok)
    time = 0.35
    const moved = await a.commit()
    assert.ok(!moved.ok && moved.code === 'CONFLICT')
    assert.equal(host.authority.record().revision, 0)
    const plan = await solve()
    for (const mode of ['preflight', 'begin'] as const) {
      const result = await dispatchSpatialProposal(a, plan, mode)
      assert.ok(result.ok, JSON.stringify(result))
    }
    const change = await b.pipe({
      uid: 'box-d',
      base: 0,
      source: 'target | position(10,0,0)',
    })
    assert.ok(change.ok, JSON.stringify(change))
    const stale = await a.commit()
    assert.ok(!stale.ok && stale.code === 'CONFLICT', JSON.stringify(stale))
    await a.observe()
    const receipt = await dispatchSpatialProposal(a, await solve(), 'submit')
    assert.ok(
      receipt.ok && receipt.receipt?.revision === 2,
      JSON.stringify(receipt),
    )
    const view = await b.observe()
    assert.ok(view.ok)
    assert.deepEqual(
      view.targets.find((t) => t.uid === 'box-a')?.position,
      [-0.75, 1.5, 0],
    )
    console.log(
      'HTTP spatial',
      stale.code,
      receipt.receipt.revision,
      receipt.receipt.writes,
    )
  } finally {
    await pool.dispose()
    await Promise.all(agents.map((agent) => agent.close()))
    host.close()
    server.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
