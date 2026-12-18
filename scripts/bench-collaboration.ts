import {largeMeshScene} from '../examples/playground/devEnv/gridFixture'
import {packGeometry} from '../packages/workbench/src/scene/collaboration/geometryAssets'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {cpus, release} from 'node:os'
import {readFileSync} from 'node:fs'
import {
  createExampleHost,
  exampleScene,
} from '../examples/playground/devEnv/sharedHost'
import {createPlaygroundScene} from '../examples/playground/src/playgroundScene'
import {domainFixture} from '../packages/workbench/src/scene/collaboration/domainFixture'
import {decode} from '../packages/workbench/src/scene/modeling/document'
import {createLocalEditBus} from '../packages/workbench/src/scene/collaboration/editBus'
import {configureSharedModeling} from '../packages/workbench/src/scene/collaboration/domain'
import {
  applySharedEdits,
  createHeadlessSession,
  createRemoteScene,
  createSharedAuthority,
  moveStaticTarget,
  sharedHttp,
  sharedTargets,
  staticTargets,
  submitRemotePosition,
  type SharedActor,
  type SharedSnapshot,
  type SharedTransport,
  type SharedRequest,
  type SharedResult,
} from '../packages/workbench/src/scene/collaboration/protocol'

const rounds = 20
const warmup = 3
async function meshEdits(size: number) {
  const wasm = readFileSync('packages/workbench/src/scene/modeling/kernel.wasm')
  configureSharedModeling(
    new WebAssembly.Instance(new WebAssembly.Module(wasm)),
  )
  const state = largeMeshScene(size)
  const document = decode(
    String(
      state.sheetsById.Scene.staticOverrides.byObject.Box.modelingDocument,
    ),
  )!
  const face = document.editable!.faces[0].id
  const source =
    'target | meshEdit(' +
    JSON.stringify(JSON.stringify([{op: 'extrude', face, delta: [0, 0, 1]}])) +
    ')'
  const edits = [{uid: 'box', source}]
  const {record, summary} = measurements()
  for (let i = 0; i < warmup + rounds; i++) {
    const bus = createLocalEditBus({
      scene: 'playground',
      state,
      actorId: 'alice',
    })
    const before = bus.record()
    let start = performance.now()
    success(await bus.begin(edits, 0))
    success(await bus.cancel())
    record('meshCancel', performance.now() - start)
    assert.deepEqual(bus.record(), before)
    start = performance.now()
    success(await bus.submit(edits, 0))
    record('meshCommit', performance.now() - start)
    const saved = bus.record()
    const changed = saved.state as typeof state
    const mesh = decode(
      String(
        changed.sheetsById.Scene.staticOverrides.byObject.Box.modelingDocument,
      ),
    )!.editable!
    assert.equal(mesh.generation, 1)
    assert.ok(mesh.faces.length > document.editable!.faces.length)
    start = performance.now()
    const reopened = createLocalEditBus({
      scene: 'playground',
      state,
      actorId: 'alice',
      restore: saved,
    })
    record('meshReopen', performance.now() - start)
    assert.deepEqual(reopened.snapshot().state, bus.snapshot().state)
    assert.equal(reopened.snapshot().revision, 1)
  }
  return summary()
}

async function largeMeshLimit() {
  const state = largeMeshScene(71)
  const encoded = String(
    state.sheetsById.Scene.staticOverrides.byObject.Box.modelingDocument,
  )
  const start = performance.now()
  const document = decode(encoded)
  const decodeMs = performance.now() - start
  assert.equal(document?.editable?.faces.length, 71 * 71)
  const chunks = new Map<string, Uint8Array>()
  const compact = packGeometry(state, (id, data) => chunks.set(id, data))
  return {
    triangles: 71 * 71 * 2,
    documentBytes: Buffer.byteLength(encoded),
    decodeMs,
    manifestBytes: Buffer.byteLength(JSON.stringify(compact)),
    binaryBytes: Array.from(chunks.values()).reduce((n, b) => n + b.length, 0),
    accepted: true,
  }
}
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value))
const edit = (uid: string, x: number) => ({
  uid,
  source: 'target | position(' + x + ', 0, 0)',
})
const actor: SharedActor = {
  scene: 'playground',
  type: 'human',
  session: 'alice-session',
  id: 'alice',
}

function success(result: SharedResult) {
  if (!result.ok) throw new Error(result.code + ' ' + result.message)
  return result
}

function measurements() {
  const series = new Map<string, number[]>()
  function record(metric: string, value: number) {
    const samples = series.get(metric) ?? []
    samples.push(value)
    series.set(metric, samples)
  }
  function timed<T>(metric: string, task: () => T) {
    const start = performance.now()
    const value = task()
    record(metric, performance.now() - start)
    return value
  }
  function summary() {
    return Object.fromEntries(
      Array.from(series, ([key, all]) => {
        const samples = all.slice(warmup).sort((a, b) => a - b)
        assert.equal(samples.length, rounds)
        const median = (samples[9] + samples[10]) / 2
        return [
          key,
          [median, samples[Math.ceil(0.95 * rounds) - 1]].map((n) =>
            Number(n.toFixed(3)),
          ),
        ]
      }),
    )
  }
  return {record, timed, summary}
}

async function local(state: unknown, uid: string) {
  const offline = {scene: actor.scene, state, actorId: actor.id}
  const bus = createLocalEditBus(offline)
  const {timed, record, summary} = measurements()
  const options = {scene: actor.scene, state, now: Date.now, ttl: 30000}
  const authority = createSharedAuthority(options)
  const {incarnation} = authority.record()
  const send = (request: SharedRequest) =>
    success(authority.handle(actor, request))
  let p3 = state
  for (let i = 0; i < rounds + warmup; i++) {
    const change = edit(uid, i + 1)
    let start = performance.now()
    success(await bus.begin([change], i))
    success(await bus.cancel())
    record('localCancel', performance.now() - start)
    start = performance.now()
    success(await bus.submit([change], i))
    record('localSubmit', performance.now() - start)
    const restore = bus.record()
    const reopened = timed('localReopen', () =>
      createLocalEditBus({...offline, restore}),
    )
    assert.equal(reopened.snapshot().revision, i + 1)
    timed('p3Targets', () => staticTargets(p3))
    p3 = timed('p3Move', () => moveStaticTarget(p3, uid, [i + 1, 0, 0]))
    timed('p4Targets', () => sharedTargets(state))
    timed('p4Analyze', () => applySharedEdits(state, [change]))
    const {id, fence} = timed('acquire', () =>
      send({
        kind: 'acquire',
        incarnation,
        base: i,
        intent: {kind: 'edit', edits: [change]},
      }),
    ).lease!
    timed('commit', () =>
      send({kind: 'commit', id, fence, requestId: String(i)}),
    )
    const snapshot = send({kind: 'snapshot'}).snapshot!
    assert.equal(snapshot.revision, i + 1)
    assert.deepEqual(reopened.snapshot().state, snapshot.state)
    record(
      'p3Bytes',
      bytes({scene: {revision: i + 1, state: p3}, collaboration: true}),
    )
    record('p4Bytes', bytes({ok: true, snapshot}))
    record('versionsBytes', bytes(snapshot.versions))
    record('notificationBytes', Buffer.byteLength(String(i + 1)))
    const stored = authority.record()
    record('storedBytes', bytes(stored))
    timed('restore', () => createSharedAuthority({...options, restore: stored}))
  }
  return summary()
}

type BenchSession = ReturnType<typeof createHeadlessSession>

function reached(client: BenchSession, revision: number) {
  if ((client.view().snapshot?.revision ?? -1) >= revision)
    return Promise.resolve(performance.now())
  return new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => {
      stop()
      reject(new Error('Notification timeout'))
    }, 10000)
    const stop = client.subscribe(({snapshot}) => {
      if ((snapshot?.revision ?? -1) < revision) return
      clearTimeout(timer)
      stop()
      resolve(performance.now())
    })
  })
}

function cursor({scene, incarnation, revision}: SharedSnapshot) {
  return {scene, incarnation, revision}
}

async function network(state: unknown, uid: string, targets: string[]) {
  const {record, summary} = measurements()
  const host = createExampleHost({state, now: Date.now, ttl: 30000})
  let legacy = {state, revision: 0}
  const notifications: string[] = []
  const server = createServer(async (req, res) => {
    if (req.url === '/collaboration') return host.handle(req, res)
    if (req.method === 'GET' && req.url === '/p3')
      return res.end(JSON.stringify({scene: legacy, collaboration: true}))
    if (req.method !== 'POST' || req.url !== '/p3/moves')
      return res.writeHead(404).end()
    let data = ''
    for await (const chunk of req) data += chunk
    if (req.headers['if-match'] !== JSON.stringify(String(legacy.revision)))
      return res.writeHead(412).end()
    const move = JSON.parse(data)
    legacy = {
      state: moveStaticTarget(legacy.state, move.uid, move.position),
      revision: legacy.revision + 1,
    }
    res.end(JSON.stringify({revision: legacy.revision}))
  })
  server.on('upgrade', (req, socket, head) => {
    host.sockets.handleUpgrade(req, socket, head, (ws) => {
      ws.send = new Proxy(ws.send, {
        apply(send, socket, args: unknown[]) {
          if (typeof args[0] === 'string') notifications.push(args[0])
          return Reflect.apply(send, socket, args)
        },
      })
      host.sockets.emit('connection', ws)
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address !== 'string')
  const url = 'http://127.0.0.1:' + address.port
  const traffic: {
    name: string
    request: SharedRequest
    result: SharedResult
  }[] = []
  const transport = (token: string) => sharedHttp(url + '/collaboration', token)
  function open(token: string, name = token, mode?: 'full' | 'manual') {
    const http = transport(token)
    const send: SharedTransport['send'] = async (request, signal) => {
      const command =
        mode === 'full' && request.kind === 'snapshot'
          ? ({kind: 'snapshot'} as const)
          : request
      const result = await http.send(command, signal)
      traffic.push({
        name,
        request: command,
        result,
      })
      return result
    }
    return createHeadlessSession({
      transport: {send, subscribe: mode ? undefined : http.subscribe},
      pollMs: 60000,
    })
  }
  const legacyClient = () =>
    createRemoteScene({
      url: url + '/p3',
      initial: legacy,
      pollMs: 0,
      isBusy: () => false,
      apply: () => {},
      onChange: () => {},
    })
  const writer = legacyClient()
  const reader = legacyClient()
  const clients = ['alice', 'bob', 'agent-a', 'agent-b'].map((token) =>
    open(token),
  )
  const [a, b] = clients
  const manual = open('bob', 'manual', 'manual')
  const full = open('bob', 'full', 'full')
  const sessions = [...clients, manual, full]
  function latestRequest() {
    const entry = traffic.at(-1)!
    assert.equal(entry.request.kind, 'snapshot')
    return entry
  }
  try {
    for (const client of sessions) success(await client.join())
    for (let i = 0; i < rounds + warmup; i++) {
      let start = performance.now()
      const extra = open('agent-b')
      success(await extra.join())
      record('join', performance.now() - start)
      success(await extra.close())
      start = performance.now()
      await submitRemotePosition(writer, {...edit(uid, i + 1), baseRevision: i})
      record('p3Submit', performance.now() - start)
      assert.equal(writer.status().revision, i + 1)
      const beforeRefresh = performance.now()
      await reader.refresh()
      record('p3Refresh', performance.now() - beforeRefresh)
      record('p3Visible', performance.now() - start)
      assert.equal(reader.status().revision, i + 1)
      assert.equal(
        reader.status().targets.find((target) => target.uid === uid)
          ?.position[0],
        i + 1,
      )

      traffic.length = 0
      notifications.length = 0
      const observed = clients.map((client) => reached(client, i + 1))
      start = performance.now()
      success(await a.pipe({...edit(uid, i + 1), base: i}))
      record('p4Submit', performance.now() - start)
      record('p4Visible', (await observed[1]) - start)
      await Promise.all(observed)
      assert.equal(
        b.targets().find((target) => target.uid === uid)?.position[0],
        i + 1,
      )
      const automatic = traffic.filter(
        ({request}) => request.kind === 'snapshot',
      )
      record(
        'writerSnapshotRequests',
        automatic.filter(({name}) => name === 'alice').length,
      )
      record(
        'readerSnapshotRequests',
        automatic.filter(({name}) => name !== 'alice').length,
      )
      record(
        'fourClientBytesPerCommit',
        traffic.reduce(
          (sum, {request, result}) =>
            sum + bytes({protocol: 4, request}) + bytes(result),
          notifications.reduce(
            (sum, payload) => sum + Buffer.byteLength(payload),
            0,
          ),
        ),
      )
      const authoritative = success(
        host.authority.handle(actor, {kind: 'snapshot'}),
      ).snapshot!
      for (const client of clients)
        assert.deepEqual(client.view().snapshot, authoritative)

      assert.equal(manual.view().snapshot?.revision, i)
      start = performance.now()
      success(await manual.refresh())
      record('deltaRefresh', performance.now() - start)
      const incremental = latestRequest()
      const incrementalResult = success(incremental.result)
      assert.equal(incrementalResult.delta?.base, i)
      assert.equal(incrementalResult.delta?.revision, i + 1)
      record('deltaBytes', bytes(incremental.result))
      record(
        'sinceRequestBytes',
        bytes({protocol: 4, request: incremental.request}),
      )

      start = performance.now()
      success(await manual.refresh())
      record('p4Refresh', performance.now() - start)
      const same = success(latestRequest().result)
      assert.equal(same.delta?.base, i + 1)
      assert.equal(same.delta?.revision, i + 1)
      record('sameRevisionBytes', bytes(same))

      start = performance.now()
      success(await full.refresh())
      record('fullRefresh', performance.now() - start)
      const complete = success(latestRequest().result)
      assert.equal(complete.snapshot?.revision, i + 1)
      record('fullBytes', bytes(complete))

      traffic.length = 0
      assert((await b.observe()).ok)
      record(
        'observeSnapshotRequests',
        traffic.filter(({request}) => request.kind === 'snapshot').length,
      )
    }
    for (let i = 0; i < rounds + warmup; i++) {
      const base = rounds + warmup + i * 4
      const observed = clients.map((client) => reached(client, base + 4))
      const start = performance.now()
      const results = await Promise.all(
        clients.map((client, j) =>
          client.pipe({...edit(targets[j], 100 + i + j), base}),
        ),
      )
      for (const result of results) success(result)
      record('fourPerSecond', 4000 / (performance.now() - start))
      await Promise.all(observed)
      const final = success(host.authority.handle(actor, {kind: 'snapshot'}))
        .snapshot!
      assert.equal(final.revision, base + 4)
      const values = sharedTargets(final.state)
      targets.forEach((key, j) =>
        assert.equal(
          values.find((target) => target.uid === key)?.position[0],
          100 + i + j,
        ),
      )
      for (const client of clients)
        assert.deepEqual(client.view().snapshot, final)
      const catchUp = performance.now()
      success(await manual.refresh())
      record('multiRevisionRefresh', performance.now() - catchUp)
      const result = success(latestRequest().result)
      assert.equal(result.delta?.base, base)
      assert.equal(result.delta?.revision, base + 4)
      record('multiRevisionBytes', bytes(result))
      assert.deepEqual(manual.view().snapshot, final)
    }

    await Promise.all(sessions.map((client) => client.close()))
    const initial = success(host.authority.handle(actor, {kind: 'snapshot'}))
      .snapshot!
    const fallback = transport('bob')
    const offlineReaders = Array.from({length: rounds + warmup}, () =>
      open('bob', 'fallback', 'manual'),
    )
    try {
      for (const client of offlineReaders) success(await client.join())
      for (let step = 1; step <= 129; step++) {
        const lease = success(
          host.authority.handle(actor, {
            kind: 'acquire',
            intent: {kind: 'edit', edits: [edit(uid, 300 + step)]},
            incarnation: initial.incarnation,
            base: initial.revision + step - 1,
          }),
        ).lease!
        success(
          host.authority.handle(actor, {
            kind: 'commit',
            id: lease.id,
            fence: lease.fence,
            requestId: 'evict-' + step,
          }),
        )
      }
      const authoritative = success(
        await fallback.send({kind: 'snapshot'}),
      ).snapshot
      for (const client of offlineReaders) {
        const start = performance.now()
        success(await client.refresh())
        record('fallbackRefresh', performance.now() - start)
        const entry = latestRequest()
        assert.deepEqual(entry.request, {
          kind: 'snapshot',
          since: cursor(initial),
        })
        const result = success(entry.result)
        assert.deepEqual(result.snapshot, authoritative)
        assert.deepEqual(client.view().snapshot, authoritative)
        record('fallbackBytes', bytes(result))
      }
    } finally {
      await Promise.all(offlineReaders.map((client) => client.close()))
    }
    return summary()
  } finally {
    writer.close()
    reader.close()
    await Promise.all(sessions.map((client) => client.close()))
    const status = success(host.authority.handle(actor, {kind: 'inspect'}))
      .status!
    assert.deepEqual([status.leases, status.peers], [[], []])
    host.close()
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

function pressure() {
  assert(global.gc, 'Run with --expose-gc')
  const {record, summary} = measurements()
  const state = exampleScene(512)
  const authority = createSharedAuthority({
    scene: actor.scene,
    now: Date.now,
    state,
    ttl: 30000,
  })
  const {incarnation} = authority.record()
  const targets = staticTargets(state)
  for (let i = 0; i < rounds + warmup; i++) {
    const clients = Array.from({length: 100}, (_, j) => ({
      ...actor,
      id: 'peer' + j,
      session: 'session-' + i + '-' + j,
    }))
    for (const [j, client] of clients.entries()) {
      const uid = targets[j].uid
      success(
        authority.handle(client, {
          kind: 'presence',
          selection: [uid],
          action: 'position',
        }),
      )
      success(
        authority.handle(client, {
          kind: 'acquire',
          incarnation,
          base: 0,
          intent: {kind: 'edit', edits: [edit(uid, i + 1)]},
        }),
      )
    }
    global.gc()
    record('activeHeapMiB', process.memoryUsage().heapUsed / 1048576)
    const start = performance.now()
    for (const client of clients)
      success(authority.handle(client, {kind: 'leave'}))
    record('release100', performance.now() - start)
    const status = success(authority.handle(actor, {kind: 'inspect'})).status!
    assert.deepEqual([status.peers, status.leases], [[], []])
    global.gc()
    record('afterHeapMiB', process.memoryUsage().heapUsed / 1048576)
  }
  return summary()
}

function lifecycle() {
  assert(global.gc, 'Run with --expose-gc')
  const state = exampleScene()
  const targets = sharedTargets(state)
  let now = 0
  const authority = createSharedAuthority({
    scene: actor.scene,
    now: () => now,
    state,
    ttl: 6000,
  })
  const {incarnation} = authority.record()
  const heapMiB: number[] = []
  let sessions = 0
  for (let hour = 0; hour < 24; hour++) {
    for (let round = 0; round < 360; round++) {
      for (const [i, {uid}] of targets.entries()) {
        const peer = {...actor, session: 'session-' + ++sessions}
        const presence: SharedRequest = {
          kind: 'presence',
          selection: [uid],
          action: 'position',
        }
        success(authority.handle(peer, presence))
        success(
          authority.handle(peer, {
            kind: 'acquire',
            incarnation,
            base: 0,
            intent: {kind: 'edit', edits: [edit(uid, round + 1)]},
          }),
        )
        if (i % 2 === 0) {
          success(authority.handle(peer, {kind: 'leave'}))
          const late = authority.handle(peer, presence)
          assert.ok(!late.ok && late.code === 'EXPIRED')
        }
      }
      now += 10000
      const status = success(authority.handle(actor, {kind: 'inspect'})).status!
      assert.deepEqual(
        [status.peers, status.leases, status.revision],
        [[], [], 0],
      )
    }
    global.gc()
    heapMiB.push(Number((process.memoryUsage().heapUsed / 1048576).toFixed(3)))
  }
  assert.equal(authority.record().audit.length, 0)
  return {simulatedHours: now / 3600000, sessions, heapMiB}
}

async function main() {
  if (process.argv.includes('--lifecycle')) {
    console.log(JSON.stringify(lifecycle()))
    return
  }
  console.log(
    JSON.stringify({
      node: process.version,
      os: process.platform,
      release: release(),
      cpu: cpus()[0].model,
      rounds,
      warmup,
    }),
  )
  for (const size of [18, 40, 71])
    console.log(
      JSON.stringify({
        name: 'meshEdit',
        triangles: 2 * size * size,
        ...(await meshEdits(size)),
      }),
    )
  console.log(JSON.stringify({name: 'meshLimit', ...(await largeMeshLimit())}))
  for (const [name, state] of Object.entries({
    simple: exampleScene(),
    playground: createPlaygroundScene(),
    dependencies: domainFixture(),
    largeMesh: largeMeshScene(),
    large: exampleScene(512),
  })) {
    const targets = sharedTargets(state)
      .filter((target) => target.operations.includes('position'))
      .map((target) => target.uid)
    const uid = staticTargets(state).find((target) =>
      targets.includes(target.uid),
    )?.uid
    assert(uid && targets.length >= 4)
    console.log(
      JSON.stringify({
        name,
        uid,
        targets: targets.length,
        ...(await local(state, uid)),
        ...(await network(state, uid, targets.slice(0, 4))),
      }),
    )
  }
  console.log(JSON.stringify(pressure()))
  console.log(JSON.stringify({peakRssKiB: process.resourceUsage().maxRSS}))
}
void main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
