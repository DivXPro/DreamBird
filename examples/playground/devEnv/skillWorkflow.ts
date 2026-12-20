import {nodeEditCatalog} from './nodeEditCatalog'
import assert from 'node:assert/strict'
import {readFile, mkdtemp, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import type * as SDK from '@dreamerbird/workbench/collaboration'
import {createRequire} from 'node:module'
import {
  configureSharedIK,
  configureSharedModeling as configureHost,
} from '../../../packages/workbench/src/scene/collaboration/protocol'
import {domainFixture} from '../../../packages/workbench/src/scene/collaboration/domainFixture'
import {readScene} from '../../../packages/workbench/src/scene/collaboration/domainScene'
import {once} from 'node:events'
import {createServer} from 'node:http'
import type {AddressInfo} from 'node:net'
import {jointScene} from '../src/editScene'
import {createExampleHost, exampleScene} from './sharedHost'
import {boxDocument} from '../../../packages/workbench/src/scene/modeling/document'

export type BrowserTestFixture = 'room' | 'boxes' | 'joint' | 'reconnect'
export type BrowserTestControl = 'expire' | 'revoke'

async function main() {
  const {
    configureSharedModeling,
    createHeadlessSession,
    sharedHttp,
  }: typeof SDK = require('../../../packages/workbench/dist/collaboration.mjs')
  const ownRequire = createRequire(__filename)
  const wasm = new WebAssembly.Module(
    await readFile(
      ownRequire.resolve('@dreamerbird/workbench/collaboration/kernel.wasm'),
    ),
  )
  configureSharedModeling(new WebAssembly.Instance(wasm))
  configureHost(new WebAssembly.Instance(wasm))

  const host = await startExampleHost({
    state: domainFixture(),
    now: Date.now,
    ttl: 6000,
  })
  const agent = createHeadlessSession({
    transport: sharedHttp(host.url, 'agent-a'),
  })
  const partner = createHeadlessSession({
    transport: sharedHttp(host.url, 'agent-b'),
  })

  function confirmed<T extends {ok: boolean}>(result: T): T & {ok: true} {
    assert.ok(result.ok, JSON.stringify(result))
    return result as T & {ok: true}
  }

  function target(
    view: {targets: ReturnType<typeof agent.targets>},
    uid: string,
    operation: string,
  ) {
    const item = view.targets.find((entry) => entry.uid === uid)
    assert.ok(
      item && item.operations.includes(operation),
      JSON.stringify({uid, operation}),
    )
    return item
  }

  try {
    confirmed(await agent.join())
    confirmed(await partner.join())
    const initial = confirmed(await agent.observe())
    const teammate = confirmed(await partner.observe())
    const boundary = await agent.undo()
    assert.ok(!boundary.ok && boundary.code === 'BOUNDARY')
    const box = target(initial, 'box', 'position')
    const lamp = target(teammate, 'lamp', 'position')
    const move = {uid: box.uid, source: 'target | position(3,1,0)'}
    const light = {uid: lamp.uid, source: 'target | position(4,2,0)'}

    const reservation = confirmed(await agent.begin([move], initial.revision))
    assert.ok(reservation.lease)
    const status = confirmed(await partner.inspect())
    assert.deepEqual(status.status?.leases.map(({targets}) => targets), [
      [box.uid],
    ])
    const locked = await partner.pipe({...move, base: teammate.revision})
    assert.match(JSON.stringify(locked), /"code":"LOCKED"/)
    confirmed(await agent.cancel())
    assert.deepEqual(confirmed(await partner.inspect()).status?.leases, [])

    const moves = await Promise.all([
      agent.pipe({...move, base: initial.revision}),
      partner.pipe({...light, base: teammate.revision}),
    ])
    for (const result of moves) assert.ok(confirmed(result).receipt)
    const stale = await partner.pipe({...move, base: teammate.revision})
    assert.ok(!stale.ok && stale.code === 'CONFLICT')
    const current = confirmed(await partner.observe())
    assert.deepEqual(target(current, 'box', 'position').position, [3, 1, 0])
    const retry = confirmed(
      await partner.pipe({
        ...move,
        source: 'target | position(3,2,0)',
        base: current.revision,
      }),
    )
    const undone = confirmed(await partner.undo())
    assert.ok(retry.receipt)
    assert.equal(undone.receipt?.linked, retry.receipt.requestId)
    const restored = confirmed(await agent.observe())
    assert.deepEqual(target(restored, 'box', 'position').position, [3, 1, 0])
    assert.deepEqual(target(restored, 'lamp', 'position').position, [4, 2, 0])

    const filmTracks = () =>
      readScene(agent.snapshot()?.state).objects.Film.animationTracks
    const originalTracks = filmTracks()
    const operations = [
      {
        uid: 'panel',
        operation: 'meshEdit',
        source:
          'target | meshEdit(' +
          JSON.stringify(
            JSON.stringify([{op: 'extrude', face: 9, delta: [0, 0, 1]}]),
          ) +
          ')',
        resource: 'mesh:panels',
      },
      {
        uid: 'actor',
        operation: 'fk',
        source: 'target | fk("Head", [0, 0, 0.6, 0.8])',
        resource: 'pose:actor',
      },
      {
        uid: 'film',
        operation: 'move_strip',
        source: 'target | move_strip("slide", "main", start=2)',
        resource: 'clip:["film","slide"]',
      },
    ]
    for (const {uid, operation, source, resource} of operations) {
      const seen = confirmed(await agent.observe())
      assert.equal(target(seen, uid, operation).uid, uid)
      const edit = {uid, source}
      assert.ok(agent.analyze([edit]).writes.includes(resource))
      const plan = confirmed(await agent.preflight([edit], seen.revision))
      assert.ok(plan.scope?.writes.includes(resource))
      const change = confirmed(await agent.pipe({...edit, base: seen.revision}))
      assert.ok(change.receipt)
      assert.ok(change.receipt.writes.includes(resource))
      if (operation === 'move_strip') {
        assert.equal(change.receipt.reversible, true)
        assert.notEqual(filmTracks(), originalTracks)
        const undo = confirmed(await agent.undo())
        assert.equal(undo.receipt?.linked, change.receipt.requestId)
        assert.deepEqual(filmTracks(), originalTracks)
      }
    }
    const done = confirmed(await agent.observe())
    assert.equal(done.revision, 8)
    console.log(
      JSON.stringify({
        ok: true,
        revision: done.revision,
        operations: operations.map(({operation}) => operation),
        conflicts: [locked, stale, boundary],
      }),
    )
  } finally {
    await Promise.all([agent.close(), partner.close()])
    await host.close()
  }
}
async function startExampleHost(options: {
  file?: string
  state: unknown
  now: () => number
  ttl: number
}) {
  configureSharedIK(
    (await import('@dreamerbird/threeik/fullbody')).FullbodySolver,
  )
  const host = createExampleHost({...(await nodeEditCatalog()), ...options})
  const server = createServer(host.handle)
  server.on('upgrade', (req, socket, head) =>
    host.sockets.handleUpgrade(req, socket, head, (client) =>
      host.sockets.emit('connection', client),
    ),
  )
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const {port} = server.address() as AddressInfo
  return {
    ...host,
    url: 'http://127.0.0.1:' + port + '/collaboration',
    async close() {
      host.close()
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      )
    },
  }
}

function roomScene() {
  const state = exampleScene(0)
  const objects = state.sheetsById.Scene.staticOverrides.byObject
  const entries: {
    key: string
    position: {x: number; y: number; z: number}
    procedural: {schema: number; uid: string}
  }[] = []
  function block(
    key: string,
    [x, y, z]: [number, number, number],
    [sx, sy, sz]: [number, number, number],
    color: string,
  ) {
    const position = {x, y, z}
    entries.push({
      key,
      position,
      procedural: {schema: 1, uid: key.toLowerCase()},
    })
    objects[key] = {
      position,
      scale: {x: sx, y: sy, z: sz},
      modelingDocument: boxDocument,
      materialOverrides: {body_tbs0x9: {color, roughness: 0.8}},
    }
  }
  const wall = '#425468'
  block('Floor', [0, -0.2, 0], [8.4, 0.2, 6.4], '#9a9a9a')
  block('West', [-4, 0, 0], [0.24, 3, 6], wall)
  block('East', [4, 0, 0], [0.24, 3, 6], wall)
  block('Back', [0, 0, -3], [8.24, 3, 0.24], wall)
  block('Door Left', [-2.375, 0, 3], [3.25, 3, 0.24], wall)
  block('Door Right', [2.375, 0, 3], [3.25, 3, 0.24], wall)
  block('Lintel', [0, 2.3, 3], [1.5, 0.7, 0.24], wall)
  block('Seat', [2, 0, 0], [0.8, 0.8, 0.8], '#fb3225')
  block('Table', [-1.5, 0, 0.6], [1.6, 1, 0.8], '#36a67b')
  block('Divider', [-1, 0, -1], [5, 2.3, 0.24], '#6993b1')
  objects.Placements = {list: JSON.stringify(entries)}
  return state
}

async function browserTestHost(fixture: string) {
  const kernel = createRequire(__filename).resolve(
    '@dreamerbird/workbench/collaboration/kernel.wasm',
  )
  configureHost(
    new WebAssembly.Instance(new WebAssembly.Module(await readFile(kernel))),
  )
  const started = Date.now()
  let offset = 0
  const directory = await mkdtemp(join(tmpdir(), 'shared-browser-'))
  const host = await startExampleHost({
    state:
      fixture === 'room'
        ? roomScene()
        : fixture === 'joint'
          ? jointScene()
          : exampleScene(),
    file: join(directory, 'record'),
    // This case exercises recovery inside a lease. Screenshot time is not
    // simulated network time. The takeover case uses a real expiring lease.
    now: () => (fixture === 'reconnect' ? started : Date.now()) + offset,
    ttl: 6000,
  })
  process.on('message', (command) => {
    if (command === 'expire') offset += 6001
    if (command === 'revoke') host.revoke('alice')
    process.send?.('done')
  })
  process.once('disconnect', async () => {
    await host.close()
    await rm(directory, {recursive: true, force: true})
  })
  process.send?.(host.url)
}

void (process.send ? browserTestHost(process.argv[2]) : main()).catch(
  (error) => {
    console.error(error)
    process.exitCode = 1
  },
)
