import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer} from 'node:http'
import type {AddressInfo} from 'node:net'
import {createExampleHost, exampleScene} from './sharedHost'

async function main() {
  const {createHeadlessSession, createAgentEditApi, sharedHttp} = await import(
    '@dreamerbird/workbench/collaboration'
  )
  const host = createExampleHost({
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
    const observed = await Promise.all(
      agents.map(async (agent) => {
        assert.ok((await agent.join()).ok)
        const view = await agent.observe()
        assert.ok(view.ok)
        return view
      }),
    )
    const receipts = await Promise.all(
      agents.map(async (agent, index) => {
        const target = observed[index].targets[index + 2]
        assert.ok(target.operations.includes('position'))
        const command = {
          uid: target.uid,
          base: observed[index].revision,
          source: 'target | position(' + (index + 5) + ',1,0)',
        }
        const result = await createAgentEditApi(agent).pipe(
          command,
          command.base,
        )
        assert.ok(result.ok && result.receipt, JSON.stringify(result))
        return result.receipt
      }),
    )
    for (const agent of agents) {
      const view = await agent.observe()
      assert.ok(view.ok)
      assert.equal(view.revision, 2)
      assert.deepEqual(
        view.targets.slice(2).map((item) => item.position),
        [
          [5, 1, 0],
          [6, 1, 0],
        ],
      )
    }
    console.table(
      receipts.map(({actor, revision, base, writes}) => ({
        agent: actor.id,
        base,
        revision,
        resources: writes.join(', '),
      })),
    )
  } finally {
    await Promise.all(agents.map((agent) => agent.close()))
    host.close()
    server.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
