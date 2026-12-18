import {test} from 'node:test'
import {readScene} from '../../../packages/workbench/src/scene/collaboration/domainScene'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import type {AddressInfo} from 'node:net'
import {WebSocket} from 'ws'
import {createExampleHost, exampleScene} from './sharedHost'
import {
  createSharedClient,
  sharedHttp,
} from '../../../packages/workbench/src/scene/collaboration/client'
import {createAgentBridgeClient} from '../../../packages/workbench/src/scene/agent/bridgeClient'
import {AgentCommandRegistry} from '../../../packages/workbench/src/scene/agent/registry'
import {AgentJobManager} from '../../../packages/workbench/src/scene/agent/jobs'
import {createWorkbenchBridge} from '../../../packages/workbench-bridge/dist/bridge.js'

void test(
  'HTTP bridge executes delegated edits through the authority',
  {timeout: 30000},
  async () => {
    const host = createExampleHost({
      state: exampleScene(),
      now: () => 1000,
      ttl: 5000,
    })
    const server = createServer((req, res) => void host.handle(req, res))
    server.on('upgrade', (req, socket, head) =>
      host.sockets.handleUpgrade(req, socket, head, (ws) =>
        host.sockets.emit('connection', ws, req),
      ),
    )
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const client = createSharedClient({
      transport: sharedHttp(
        `http://127.0.0.1:${
          (server.address() as AddressInfo).port
        }/collaboration`,
        'agent-a',
      ),
      pollMs: 60000,
    })
    const bridge = await createWorkbenchBridge({
      port: 0,
      token: 'integration-token',
    })
    const previous = globalThis.WebSocket
    globalThis.WebSocket = WebSocket as unknown as typeof globalThis.WebSocket
    const agent = createAgentBridgeClient({
      registry: new AgentCommandRegistry(),
      runtime: {jobs: new AgentJobManager()} as any,
      config: {
        url: bridge.origin.replace('http:', 'ws:'),
        httpUrl: bridge.origin,
        token: 'integration-token',
        editClient: client,
      },
    })
    const headers = {
      authorization: 'Bearer integration-token',
      'content-type': 'application/json',
    }
    const command = async (requestId: string, name: string, args: unknown) => {
      const response = await fetch(bridge.origin + '/v1/commands', {
        method: 'POST',
        headers,
        body: JSON.stringify({requestId, name, args}),
      })
      return response.json() as Promise<any>
    }
    try {
      assert.ok((await client.join()).ok)
      for (let i = 0; i < 100; i++) {
        const response = await fetch(bridge.origin + '/v1/health', {headers})
        const body = (await response.json()) as any
        if (body.result?.scene === 'connected') break
        await new Promise((resolve) => setTimeout(resolve, 20))
        if (i === 99) throw new Error('bridge did not connect')
      }
      const args = {
        base: 0,
        incarnation: client.view().snapshot!.incarnation,
        commands: [{uid: 'box-a', operation: 'position', args: [4, 3, 2]}],
      }
      const before = host.authority.record()
      const plan = await command('preflight', 'edits.preflight', args)
      assert.equal(plan.ok, true, JSON.stringify(plan))
      assert.deepEqual(plan.result.scope.writes, ['transform:box-a'])
      assert.deepEqual(host.authority.record(), before)
      const submitted = await command('submit', 'edits.submit', args)
      assert.equal(submitted.ok, true, JSON.stringify(submitted))
      assert.equal(submitted.result.receipt.revision, 1)
      const retry = await command('submit', 'edits.submit', args)
      assert.deepEqual(retry, submitted)
      assert.equal(host.authority.record().audit.length, 1)
      const script = {
        base: 1,
        incarnation: args.incarnation,
        bindings: {part: 'box-a'},
        script: 'part | position(1, 2, 3)',
      }
      const patch = {
        base: 1,
        incarnation: args.incarnation,
        uid: 'box-a',
        props: {position: {x: 1, y: 2, z: 3}},
      }
      const scriptPlan = await command(
        'script-plan',
        'edits.preflightScript',
        script,
      )
      const patchPlan = await command(
        'patch-plan',
        'edits.preflightPatch',
        patch,
      )
      assert.equal(scriptPlan.ok, true, JSON.stringify(scriptPlan))
      assert.deepEqual(patchPlan.result.scope, scriptPlan.result.scope)
      const rejected = await command('unknown-axis', 'edits.submitPatch', {
        ...patch,
        props: {position: {x: 1, w: 2}},
      })
      assert.equal(rejected.ok, false)
      assert.equal(host.authority.record().audit.length, 1)
      const scripted = await command('script', 'edits.submitScript', script)
      assert.equal(scripted.result.receipt.revision, 2)
      assert.deepEqual(
        scripted.result.receipt.actor,
        submitted.result.receipt.actor,
      )
      assert.deepEqual(
        await command('script', 'edits.submitScript', script),
        scripted,
      )
      const legacy = {
        objectId: 'model:Box A',
        expectedRevision: 2,
        props: {position: {x: 0, y: 1, z: 2}},
      }
      const updated = await command('legacy', 'objects.update', legacy)
      assert.equal(updated.ok, true, JSON.stringify(updated))
      assert.equal(updated.result.revision, 3)
      const stale = await command('stale', 'objects.update', legacy)
      assert.equal(stale.error.code, 'REVISION_CONFLICT')
      const undo = await command('undo', 'history.undo', {expectedRevision: 3})
      assert.equal(undo.result.revision, 4)
      const redo = await command('redo', 'history.redo', {expectedRevision: 4})
      assert.equal(redo.result.revision, 5)
      const partial = {...patch, base: 5, props: {position: {x: 8}}}
      const receipt = await command('partial', 'edits.submitPatch', partial)
      assert.equal(receipt.ok, true, JSON.stringify(receipt))
      assert.equal(receipt.result.receipt.revision, 6)
      assert.deepEqual(
        await command('partial', 'edits.submitPatch', partial),
        receipt,
      )
      const state = readScene(client.view().snapshot!.state)
      assert.deepEqual(state.objects['Box A'].position, {x: 8, y: 1, z: 2})
      host.revoke('agent-a')
      const denied = await command('revoked', 'edits.submit', {
        ...args,
        base: 6,
      })
      assert.equal(denied.ok, false)
      const revokedScript = await command(
        'revoked-script',
        'edits.submitScript',
        {...script, base: 6},
      )
      assert.equal(revokedScript.ok, false)
      assert.equal(host.authority.record().audit.length, 6)
    } finally {
      agent.close()
      await client.close()
      await bridge.close()
      host.close()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      globalThis.WebSocket = previous
    }
  },
)
