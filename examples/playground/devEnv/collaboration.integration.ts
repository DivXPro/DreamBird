import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {once} from 'node:events'
import {spawn} from 'node:child_process'
import type {AddressInfo} from 'node:net'
import {createExampleHost, exampleScene} from './sharedHost'
import {
  createHeadlessSession,
  sharedHttp,
  sharedTargets,
  type SharedRequest,
  type SharedResult,
} from '../../../packages/workbench/src/scene/collaboration/protocol'

function move(uid: string, x: number) {
  return {uid, source: 'target | position(' + x + ', 1, 0)'}
}

void test(
  'HTTP, WebSocket, persistence, restart, fencing, cancellation and revocation',
  {timeout: 30000},
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'shared-'))
    let time = 1000
    const open = () =>
      createExampleHost({
        file: join(dir, 'record'),
        state: exampleScene(),
        now: () => time,
        ttl: 500,
      })
    let host = open()
    const server = createServer(async (req, res) => {
      await host.handle(req, res)
    })
    server.on('upgrade', (req, socket, head) => {
      host.sockets.handleUpgrade(req, socket, head, (client) =>
        host.sockets.emit('connection', client),
      )
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const url =
      'http://127.0.0.1:' +
      (server.address() as AddressInfo).port +
      '/collaboration'
    const session = (token: string) =>
      createHeadlessSession({transport: sharedHttp(url, token), pollMs: 60000})
    const clientKey = crypto.randomUUID()
    const alice = createHeadlessSession({
        transport: sharedHttp(url, 'alice', clientKey),
        pollMs: 60000,
      }),
      bob = session('bob'),
      first = session('agent-a'),
      second = session('agent-b')
    const clients = [alice, bob, first, second]
    try {
      for (const result of await Promise.all(
        clients.map((client) => client.join()),
      ))
        assert.ok(result.ok)
      assert.deepEqual(
        first
          .targets()
          .map((t) => t.uid)
          .sort(),
        ['box-a', 'box-b', 'box-c', 'box-d', 'property:Key Light'],
      )
      assert.ok(
        first
          .targets()
          .find((t) => t.uid === 'property:Key Light')
          ?.operations.includes('property'),
      )
      const roster = await first.inspect()
      assert.ok(roster.ok && roster.status)
      assert.equal(roster.status.peers.length, 4)
      const agentGrant = host.actors.get('agent-a')!.delegation!
      agentGrant.operations = ['position']
      agentGrant.resources = ['object:box-a', 'transform:box-a']
      const scoped = await first.observe()
      assert.ok(scoped.ok)
      assert.deepEqual(
        scoped.targets.map(({uid, operations}) => ({uid, operations})),
        [{uid: 'box-a', operations: ['position']}],
      )
      const before = host.authority.record()
      const deniedPlan = await first.preflight([move('box-b', 10)], 0)
      assert.ok(!deniedPlan.ok && deniedPlan.code === 'DENIED')
      const planned = await first.preflight([move('box-a', 10)], 0)
      assert.ok(planned.ok && planned.scope)
      assert.deepEqual(planned.scope.writes, ['transform:box-a'])
      assert.deepEqual(host.authority.record(), before)
      agentGrant.operations = ['*']
      agentGrant.resources = ['*']
      const initial = await first.observe()
      assert.ok(initial.ok)
      const notified = new Promise<void>((resolve) => {
        const stop = alice.subscribe((view) => {
          if (view.snapshot?.revision === 1) {
            stop()
            resolve()
          }
        })
      })
      assert.ok((await first.pipe({...move('box-a', 11), base: 0})).ok)
      await notified
      assert.deepEqual(alice.targets()[0].position, [11, 1, 0])
      const conflict = await first.pipe({
        ...move('box-a', 22),
        base: initial.revision,
      })
      assert.ok(!conflict.ok && conflict.code === 'CONFLICT')
      assert.deepEqual(conflict.details, {
        incarnation: initial.incarnation,
        revision: 1,
        base: initial.revision,
        resources: ['transform:box-a'],
        targets: ['box-a'],
      })
      assert.equal(conflict.nextAction, 'observe')
      assert.deepEqual(first.view().error?.details, conflict.details)
      assert.ok((await second.begin([move('box-b', 12)], 0)).ok)
      const people = await bob.inspect()
      assert.ok(
        people.ok &&
          people.status?.peers.some(
            (peer) => peer.id === 'agent-b' && peer.action === 'position',
          ),
      )
      const busy = await first.pipe({...move('box-b', 13), base: 1})
      assert.ok(!busy.ok && busy.code === 'LOCKED')
      assert.equal(busy.nextAction, 'inspect')
      assert.deepEqual(busy.details?.targets, ['box-b'])
      assert.ok((await second.commit()).ok)
      assert.ok((await first.begin([move('box-a', 13)], 2)).ok)
      host.close()
      host = open()
      const restarted = await sharedHttp(url, 'bob').send({
        kind: 'snapshot',
        since: {
          scene: 'playground',
          incarnation: initial.incarnation,
          revision: 0,
        },
      })
      assert.ok(
        restarted.ok && restarted.snapshot?.revision === 2 && !restarted.delta,
      )
      const expired = await first.commit()
      assert.ok(!expired.ok && expired.code === 'EXPIRED')
      assert.equal(expired.nextAction, 'acquire')
      assert.deepEqual(expired.details, {
        revision: 2,
        incarnation: initial.incarnation,
      })
      assert.equal(host.authority.record().revision, 2)
      assert.ok((await first.begin([move('box-a', 14)], 2)).ok)
      time += 501
      assert.ok((await bob.submit([move('box-a', 15)], 2)).ok)
      assert.equal((await first.commit()).ok, false)
      assert.ok((await first.begin([move('box-b', 19)], 3)).ok)
      assert.ok((await first.cancel()).ok)
      assert.ok((await second.begin([move('box-b', 19)], 3)).ok)
      host.revoke('agent-b')
      const denied = await second.commit()
      assert.ok(!denied.ok && denied.code === 'DENIED')
      assert.equal(second.view().pending, undefined)
      assert.equal(host.authority.record().audit.length, 3)
      assert.ok((await first.begin([move('box-c', 16)], 3)).ok)
      const grant = host.actors.get('agent-a')!.delegation!
      grant.expires = time
      assert.equal((await first.commit()).ok, false)
      assert.equal(host.authority.record().revision, 3)
      const edit = move('box-d', 27)
      assert.ok((await alice.begin([edit], 3)).ok)
      const oversized = await alice.commit([
        {...edit, source: edit.source + ' '.repeat(270000)},
      ])
      assert.ok(!oversized.ok && oversized.code === 'INVALID')
      assert.equal(alice.view().pending, undefined)
      assert.equal(alice.view().lease, undefined)
      assert.ok((await alice.begin([edit], 3)).ok)
      const otherWindow = session('alice')
      await otherWindow.join()
      assert.notEqual(
        otherWindow.view().status?.self,
        alice.view().status?.self,
      )
      await otherWindow.close()
      assert.ok((await alice.renew()).ok)
      const dropped = createServer(async (req, res) => {
        const response = await fetch(url, {
          method: 'POST',
          headers: {Authorization: 'Bearer alice', 'X-Scene-Client': clientKey},
          body: await new Response(req as unknown as ReadableStream).text(),
        })
        await response.text()
        res.destroy()
      })
      dropped.listen(0, '127.0.0.1')
      await once(dropped, 'listening')
      const lease = alice.view().lease!
      const command = {
        kind: 'commit' as const,
        id: lease.id,
        fence: lease.fence,
        requestId: 'lost',
      }
      try {
        await assert.rejects(
          sharedHttp(
            'http://127.0.0.1:' + (dropped.address() as AddressInfo).port,
            'alice',
          ).send(command),
        )
      } finally {
        dropped.close()
      }
      host.close()
      host = open()
      const replay = await sharedHttp(url, 'alice', clientKey).send(command)
      assert.ok(replay.ok && replay.receipt?.revision === 4)
      assert.equal((await second.refresh()).ok, false)
      assert.equal((await first.refresh()).ok, false)
      const record = host.authority.record()
      assert.equal(record.audit.length, 4)
      assert.doesNotMatch(JSON.stringify(record.audit), /"token"|"delegation"/)
      assert.deepEqual(
        sharedTargets(record.state).map((item) => item.position[0]),
        [15, 12, 0.75, 27, 10],
      )
      const old = await fetch(url, {
        method: 'POST',
        headers: {Authorization: 'Bearer alice'},
        body: JSON.stringify({protocol: 3, request: {kind: 'snapshot'}}),
      })
      assert.equal(old.status, 400)
      host.disable()
      assert.equal((await bob.refresh()).ok, false)
      host.close()
      host = open()
      const disabled = await bob.refresh()
      assert.ok(!disabled.ok && disabled.code === 'DISABLED')
      host.close()
      host = createExampleHost({
        state: exampleScene(),
        now: () => time,
        ttl: 500,
      })
      const replaced = await bob.begin([move('box-a', 12)], 0)
      assert.ok(!replaced.ok && replaced.code === 'CONFLICT')
      const refreshed = await bob.refresh()
      assert.ok(!refreshed.ok && refreshed.code === 'DISABLED')
      assert.equal(host.authority.record().revision, 0)
    } finally {
      await Promise.all(clients.map((client) => client.close()))
      host.close()
      server.close()
      rmSync(dir, {recursive: true, force: true})
    }
  },
)

void test(
  'a missed notification and a lost HTTP response recover without duplicate commits',
  {timeout: 15000},
  async () => {
    const host = createExampleHost({
      state: exampleScene(),
      now: Date.now,
      ttl: 6000,
    })
    const server = createServer(host.handle)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const endpoint =
      'http://127.0.0.1:' +
      (server.address() as AddressInfo).port +
      '/collaboration'
    let dropped = false
    let holdSnapshot = false
    let compatibility: 'reject' | 'malformed' | undefined
    let denyWriterSnapshot = false
    const probes: boolean[] = []
    let captured!: () => void
    let release!: () => void
    const capturedSnapshot = new Promise<void>((resolve) => {
      captured = resolve
    })
    const resume = new Promise<void>((resolve) => {
      release = resolve
    })
    const proxy = createServer(async (req, res) => {
      const body = await new Response(req as unknown as ReadableStream).text()
      const {request} = JSON.parse(body) as {request: SharedRequest}
      if (
        denyWriterSnapshot &&
        req.headers.authorization === 'Bearer agent-a' &&
        request.kind === 'snapshot'
      ) {
        res.writeHead(403).end()
        return
      }
      if (
        req.headers.authorization === 'Bearer alice' &&
        request.kind === 'snapshot'
      ) {
        probes.push(!!request.since)
        if (request.since && compatibility === 'reject') {
          res.writeHead(400).end()
          return
        }
      }
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: req.headers.authorization!,
          'X-Scene-Client': String(req.headers['x-scene-client']),
        },
        body,
      })
      const data = await response.text()
      if (
        holdSnapshot &&
        req.headers.authorization === 'Bearer bob' &&
        request.kind === 'snapshot'
      ) {
        holdSnapshot = false
        captured()
        await resume
      }
      if (
        req.headers.authorization === 'Bearer agent-b' &&
        request.kind === 'snapshot'
      )
        host.revoke('agent-b')
      if (!dropped && request.kind === 'commit') {
        dropped = true
        res.destroy()
        return
      }
      if (
        req.headers.authorization === 'Bearer alice' &&
        request.kind === 'snapshot' &&
        request.since &&
        compatibility === 'malformed'
      ) {
        const result = JSON.parse(data) as SharedResult
        assert.ok(result.ok && result.delta)
        res.end(JSON.stringify({ok: true, delta: {...result.delta, base: -1}}))
        return
      }
      res.writeHead(response.status).end(data)
    })
    proxy.listen(0, '127.0.0.1')
    await once(proxy, 'listening')
    const url = 'http://127.0.0.1:' + (proxy.address() as AddressInfo).port
    const client = (actor: string) => {
      const http = sharedHttp(url, actor)
      return createHeadlessSession({
        transport: {send: (request) => http.send(request)},
        pollMs: 60000,
      })
    }
    const writer = client('agent-a')
    const reader = client('bob')
    const interrupted = client('agent-b')
    try {
      const deniedJoin = await interrupted.join()
      assert.ok(!deniedJoin.ok && deniedJoin.code === 'DENIED')
      assert.equal(interrupted.view().online, false)
      assert.ok((await writer.join()).ok)
      assert.ok((await reader.join()).ok)
      holdSnapshot = true
      const stale = reader.refresh()
      await capturedSnapshot
      const result = await writer.pipe({...move('box-c', 19), base: 0})
      assert.ok(!result.ok && result.code === 'UNKNOWN')
      const requestId = writer.view().pending
      assert.ok(requestId)
      assert.equal(host.authority.record().revision, 1)
      assert.equal(reader.view().snapshot?.revision, 0)
      assert.ok((await reader.inspect()).ok)
      assert.equal(reader.view().snapshot?.revision, 1)
      release()
      const late = await stale
      assert.ok(late.ok && late.snapshot?.revision === 1)
      assert.equal(reader.view().snapshot?.revision, 1)
      const actor = host.actors.get('agent-a')!
      host.revoke('agent-a')
      const denied = await writer.recover()
      assert.ok(!denied.ok && denied.code === 'DENIED')
      assert.equal(writer.view().pending, requestId)
      assert.equal(writer.view().lease, undefined)
      host.actors.set('agent-a', actor)
      const recovered = await writer.recover()
      assert.ok(recovered.ok && recovered.receipt?.requestId === requestId)
      assert.deepEqual(writer.view().snapshot, reader.view().snapshot)
      assert.equal(writer.view().pending, undefined)
      assert.equal(host.authority.record().audit.length, 1)
      const compatible = client('alice')
      try {
        assert.ok((await compatible.join()).ok)
        compatibility = 'malformed'
        assert.ok((await compatible.refresh()).ok)
        compatibility = 'reject'
        assert.ok((await compatible.refresh()).ok)
        assert.ok((await compatible.refresh()).ok)
        assert.deepEqual(probes, [false, true, false, true, false, false])
        assert.deepEqual(compatible.view().snapshot, reader.view().snapshot)
      } finally {
        await compatible.close()
      }
      denyWriterSnapshot = true
      const confirmed = await writer.pipe({...move('box-c', 21), base: 1})
      assert.ok(confirmed.ok && confirmed.receipt?.revision === 2)
      assert.deepEqual(writer.view().receipt, confirmed.receipt)
      assert.equal(writer.view().pending, undefined)
      assert.equal(writer.view().lease, undefined)
      assert.equal(writer.view().error?.code, 'DENIED')
      assert.equal(host.authority.record().audit.length, 2)
      denyWriterSnapshot = false
      assert.ok((await writer.recover()).ok)
      assert.equal(writer.view().snapshot?.revision, 2)
      await writer.close()
      assert.equal(writer.view().online, false)
      const closed = await writer.receipt(requestId)
      assert.ok(!closed.ok && closed.code === 'DISABLED')
    } finally {
      release()
      await Promise.all([writer.close(), reader.close(), interrupted.close()])
      proxy.close()
      server.close()
      host.close()
    }
  },
)

void test(
  'duplicate, reordered and missing WebSocket notifications preserve the latest scene',
  {timeout: 20000},
  async () => {
    const host = createExampleHost({
      state: exampleScene(),
      now: Date.now,
      ttl: 6000,
    })
    const server = createServer(host.handle)
    server.on('upgrade', (req, socket, head) => {
      host.sockets.handleUpgrade(req, socket, head, (client) =>
        host.sockets.emit('connection', client),
      )
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const url =
      'http://127.0.0.1:' +
      (server.address() as AddressInfo).port +
      '/collaboration'
    const connected = new Promise<void>((resolve) =>
      host.sockets.once('connection', (socket) =>
        socket.once('message', () => resolve()),
      ),
    )
    const reader = createHeadlessSession({
      transport: sharedHttp(url, 'alice'),
      pollMs: 60000,
    })
    const writer = createHeadlessSession({
      transport: {send: sharedHttp(url, 'bob').send},
      pollMs: 60000,
    })
    try {
      assert.ok((await reader.join()).ok)
      await connected
      assert.ok((await writer.join()).ok)
      const observed: number[] = []
      const synced = new Promise<void>((resolve) =>
        reader.subscribe(({snapshot}) => {
          if (!snapshot) return
          observed.push(snapshot.revision)
          if (snapshot.revision === 2) resolve()
        }),
      )
      for (const base of [0, 1])
        assert.ok((await writer.pipe({...move('box-b', base + 2), base})).ok)
      await synced
      const [socket] = host.sockets.clients
      for (const revision of [
        '2',
        '1',
        '2',
        '0',
        '-2',
        'abc',
        '9007199254740992',
      ])
        socket.send(revision)
      const pong = once(socket, 'pong')
      socket.ping()
      await pong
      const closed = once(socket, 'close')
      socket.terminate()
      await closed
      assert.ok((await writer.pipe({...move('box-b', 4), base: 2})).ok)
      assert.ok((await reader.inspect()).ok)
      assert.deepEqual(reader.view().snapshot, writer.view().snapshot)
      assert.deepEqual(
        observed,
        [...observed].sort((a, b) => a - b),
      )
      assert.equal(host.authority.record().audit.length, 3)
    } finally {
      await Promise.all([reader.close(), writer.close()])
      host.close()
      server.close()
    }
  },
)

void test(
  'headless observation and leases recover across cancellation, process exit and revocation',
  {timeout: 20000},
  async () => {
    let time = 1000
    const host = createExampleHost({
      state: exampleScene(),
      now: () => time,
      ttl: 500,
    })
    const server = createServer(host.handle)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const url =
      'http://127.0.0.1:' +
      (server.address() as AddressInfo).port +
      '/collaboration'
    const human = createHeadlessSession({
      transport: {send: sharedHttp(url, 'bob').send},
      pollMs: 60000,
    })
    const observer = createHeadlessSession({
      transport: sharedHttp(url, 'agent-b'),
      pollMs: 60000,
    })
    try {
      const processAgent = spawn(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `
      import {createHeadlessSession,sharedHttp} from '@dreamerbird/workbench/collaboration'
      const agent=createHeadlessSession({transport:{send:sharedHttp(process.argv[1],'agent-a').send}})
      if (!(await agent.join()).ok) process.exit(2)
      const lock=await agent.begin([{uid:'box-a',source:'target | position(2,1,0)'}],0)
      process.exit(lock.ok?17:3)
    `,
          url,
        ],
        {cwd: join(__dirname, '..'), stdio: 'inherit', timeout: 10000},
      )
      const [exitCode] = await once(processAgent, 'exit')
      assert.equal(exitCode, 17)
      assert.ok((await human.join()).ok)
      assert.ok((await observer.join()).ok)
      const initial = await observer.observe()
      assert.ok(initial.ok && initial.revision === 0)
      const occupied = await observer.inspect()
      assert.ok(occupied.ok && occupied.status)
      assert.ok(
        occupied.status.leases.some(({targets}) => targets.includes('box-a')),
      )
      assert.ok(occupied.status.peers.some(({id}) => id === 'agent-a'))
      const change = move('box-a', 5)
      const locked = await human.begin([change], 0)
      assert.ok(!locked.ok && locked.code === 'LOCKED')
      assert.equal(locked.nextAction, 'inspect')
      time += 500
      assert.ok((await human.begin([change], 0)).ok)
      assert.ok((await human.cancel()).ok)
      const receipt = await human.pipe({...change, base: 0})
      assert.ok(receipt.ok && receipt.receipt?.revision === 1)
      const latest = await observer.observe()
      assert.ok(latest.ok && latest.revision === 1)
      const conflict = await observer.pipe({...change, base: initial.revision})
      assert.ok(!conflict.ok && conflict.code === 'CONFLICT')
      assert.equal(conflict.nextAction, 'observe')
      assert.deepEqual(conflict.details, {
        base: 0,
        revision: 1,
        incarnation: latest.incarnation,
        resources: ['transform:box-a'],
        targets: ['box-a'],
      })
      host.revoke('agent-b')
      const revoked = await observer.observe()
      assert.ok(!revoked.ok && revoked.code === 'DENIED')
      const current = await human.inspect()
      assert.ok(current.ok && current.status)
      assert.deepEqual(
        current.status.peers.map((peer) => peer.id),
        ['bob'],
      )
      assert.equal(current.status.leases.length, 0)
      assert.equal(host.authority.record().audit.length, 1)
    } finally {
      await Promise.all([human.close(), observer.close()])
      host.close()
      server.close()
    }
  },
)

void test(
  'leave wins over an in-flight acquisition and session timeouts return structured errors',
  {timeout: 15000},
  async () => {
    const host = createExampleHost({
      state: exampleScene(),
      now: Date.now,
      ttl: 6000,
    })
    let entered!: () => void, unblock!: () => void
    const waiting = new Promise<void>((resolve) => {
      entered = resolve
    })
    const proceed = new Promise<void>((resolve) => {
      unblock = resolve
    })
    let hold = false
    const server = createServer(async (req, res) => {
      if (req.url === '/timeout') return
      if (hold) {
        hold = false
        entered()
        await proceed
      }
      await host.handle(req, res)
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    const open = (token: string) =>
      createHeadlessSession({
        transport: {send: sharedHttp(origin + '/collaboration', token).send},
        pollMs: 60000,
      })
    const a = open('agent-a'),
      b = open('bob')
    const slow = createHeadlessSession({
      transport: sharedHttp(
        origin + '/timeout',
        'alice',
        crypto.randomUUID(),
        100,
      ),
    })
    try {
      const timed = await slow.join()
      assert.ok(!timed.ok && timed.code === 'OFFLINE')
      assert.ok((await a.join()).ok && (await b.join()).ok)
      hold = true
      const late = a.begin([move('box-a', 3)], 0)
      await waiting
      assert.ok((await a.close()).ok)
      unblock()
      const result = await late
      assert.ok(!result.ok && result.code === 'EXPIRED')
      const status = await b.inspect()
      assert.ok(status.ok && status.status)
      assert.equal(status.status.leases.length, 0)
      assert.deepEqual(
        status.status.peers.map((peer) => peer.id),
        ['bob'],
      )
      assert.ok((await b.begin([move('box-a', 4)], 0)).ok)
      host.actors.get('bob')!.canEdit = false
      await b.inspect()
      assert.equal(b.view().lease, undefined)
      assert.equal(b.view().status?.canEdit, false)
      assert.deepEqual(b.targets(), [])
      assert.equal(host.authority.record().revision, 0)
    } finally {
      unblock()
      await Promise.all([a.close(), b.close(), slow.close()])
      server.closeAllConnections()
      server.close()
      host.close()
    }
  },
)

void test(
  '512 objects use small deltas, share concurrent reads and keep observation synchronized',
  {timeout: 15000},
  async () => {
    const host = createExampleHost({
      state: exampleScene(512),
      now: Date.now,
      ttl: 6000,
    })
    const server = createServer(host.handle)
    server.on('upgrade', (req, socket, head) => {
      host.sockets.handleUpgrade(req, socket, head, (client) =>
        host.sockets.emit('connection', client),
      )
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const url =
      'http://127.0.0.1:' +
      (server.address() as AddressInfo).port +
      '/collaboration'
    const transfers: {
      token: string
      request: SharedRequest
      result: SharedResult
    }[] = []
    const clients = ['alice', 'bob', 'agent-a', 'agent-b'].map((token) => {
      const http = sharedHttp(url, token)
      return createHeadlessSession({
        transport: {
          ...http,
          async send(request, signal) {
            const result = await http.send(request, signal)
            transfers.push({token, request, result})
            return result
          },
        },
        pollMs: 60000,
      })
    })
    const [writer, reader] = clients
    const snapshots = () =>
      transfers.filter(({request}) => request.kind === 'snapshot')
    try {
      for (const result of await Promise.all(
        clients.map((client) => client.join()),
      ))
        assert.ok(result.ok)
      assert.equal(snapshots().length, 4)
      const initial = reader.view().snapshot!
      const complete = snapshots().find(({token}) => token === 'bob')!.result
      const measured = Buffer.byteLength(JSON.stringify(complete))
      transfers.length = 0
      const concurrent = [reader.refresh(), reader.refresh(), reader.refresh()]
      assert.equal(concurrent[0], concurrent[1])
      for (const result of await Promise.all(concurrent)) assert.ok(result.ok)
      assert.equal(snapshots().length, 1)
      assert.equal(reader.view().snapshot, initial)
      assert.ok((await reader.observe()).ok)
      assert.equal(snapshots().length, 1)
      transfers.length = 0
      const notified = Promise.all(
        clients.slice(1).map(
          (client) =>
            new Promise<void>((resolve) => {
              const off = client.subscribe(({snapshot}) => {
                if (snapshot?.revision !== 1) return
                off()
                resolve()
              })
            }),
        ),
      )
      assert.ok((await writer.submit([move('box-a', 73)], 0)).ok)
      await notified
      const moves = snapshots()
      assert.equal(moves.length, 4)
      for (const {result} of moves) {
        assert.ok(result.ok && result.delta?.revision === 1)
        assert.equal(result.delta.base, 0)
        const bytes = Buffer.byteLength(JSON.stringify(result))
        assert.ok(bytes < measured * 0.01, `${bytes} / ${measured}`)
      }
      const full = await sharedHttp(url, 'alice').send({kind: 'snapshot'})
      assert.ok(full.ok && full.snapshot)
      for (const client of clients)
        assert.deepEqual(client.view().snapshot, full.snapshot)
      transfers.length = 0
      const presence = [
        reader.presence(['box-a'], 'position'),
        reader.presence(['box-a'], 'position'),
      ]
      assert.equal(presence[0], presence[1])
      const latest = await reader.presence(['box-b'], 'position')
      assert.ok(latest.ok && latest.status)
      assert.deepEqual(
        latest.status.peers.find(({id}) => id === 'bob')?.selection,
        ['box-b'],
      )
      assert.equal(snapshots().length, 0)
      assert.equal(
        transfers.filter(({request}) => request.kind === 'presence').length,
        2,
      )
      host.actors.get('bob')!.canEdit = false
      const restricted = await reader.observe()
      assert.ok(restricted.ok)
      assert.deepEqual(restricted.targets, [])
      assert.equal(snapshots().length, 0)
      host.revoke('bob')
      const revoked = await reader.refresh()
      assert.ok(!revoked.ok && revoked.code === 'DENIED')
      assert.equal(reader.view().online, false)
    } finally {
      await Promise.all(clients.map((client) => client.close()))
      host.close()
      server.close()
    }
  },
)

type Exchange = {status: number; data: string}
type ProxyRequest = {
  token: string
  request: SharedRequest
  forward(command?: SharedRequest): Promise<Exchange>
  disconnected: Promise<void>
}

function signal() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return {promise, resolve}
}

function checkpoint() {
  return {arrived: signal(), release: signal()}
}

async function listen(server: ReturnType<typeof createServer>) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return 'http://127.0.0.1:' + (server.address() as AddressInfo).port
}

async function networkHarness(
  intercept: (request: ProxyRequest) => Promise<Exchange | undefined>,
  now = Date.now,
) {
  const host = createExampleHost({
    state: exampleScene(),
    now,
    ttl: 6000,
  })
  const authority = createServer(host.handle)
  const endpoint = (await listen(authority)) + '/collaboration'
  const proxy = createServer(async (req, res) => {
    const body = await new Response(req as unknown as ReadableStream).text()
    const {request} = JSON.parse(body) as {request: SharedRequest}
    const authorization = req.headers.authorization!
    const disconnected = signal()
    res.once('close', () => {
      if (!res.writableEnded) disconnected.resolve()
    })
    const reply = await intercept({
      token: authorization.slice(7),
      request,
      disconnected: disconnected.promise,
      async forward(command = request) {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: authorization,
            'X-Scene-Client': String(req.headers['x-scene-client']),
          },
          body: JSON.stringify({protocol: 4, request: command}),
        })
        return {status: response.status, data: await response.text()}
      },
    })
    if (reply) res.writeHead(reply.status).end(reply.data)
    else res.destroy()
  })
  const url = await listen(proxy)
  const sessions: ReturnType<typeof createHeadlessSession>[] = []
  return {
    host,
    url,
    open(
      token: string,
      options: {
        pollMs?: number
        render?: Parameters<typeof createHeadlessSession>[0]['render']
      } = {},
    ) {
      const client = createHeadlessSession({
        transport: {send: sharedHttp(url, token).send},
        pollMs: 60000,
        ...options,
      })
      sessions.push(client)
      return client
    },
    async close() {
      await Promise.all(sessions.map((client) => client.close()))
      host.close()
      proxy.closeAllConnections()
      authority.closeAllConnections()
      await Promise.all(
        [proxy, authority].map(
          (server) =>
            new Promise<void>((resolve) => server.close(() => resolve())),
        ),
      )
    },
  }
}

void test(
  'throwing subscribers cannot interrupt commit, recovery or cancellation',
  {timeout: 10000},
  async () => {
    let dropped = false
    const net = await networkHarness(async ({request, forward}) => {
      const response = await forward()
      if (request.kind === 'commit' && !dropped) {
        dropped = true
        return
      }
      return response
    })
    const client = net.open('alice')
    let lastRevision = -1
    try {
      client.subscribe(() => {
        throw new Error('Subscriber failed')
      })
      client.subscribe(({snapshot}) => {
        if (snapshot) lastRevision = snapshot.revision
      })
      assert.ok((await client.join()).ok)
      assert.ok((await client.begin([move('box-a', 1)], 0)).ok)
      const committed = await client.commit()
      assert.ok(!committed.ok && committed.code === 'UNKNOWN')
      const pending = client.view().pending
      assert.ok(pending)
      const recovered = await client.recover()
      assert.ok(recovered.ok && recovered.receipt?.requestId === pending)
      assert.equal(lastRevision, 1)
      assert.ok((await client.begin([move('box-a', 2)], 1)).ok)
      assert.ok((await client.cancel()).ok)
      assert.ok((await client.submit([move('box-a', 3)], 1)).ok)
      assert.equal(lastRevision, 2)
      assert.equal(net.host.authority.record().audit.length, 2)
      assert.ok((await client.close()).ok)
    } finally {
      await net.close()
    }
  },
)

void test(
  'late acquisition and release cannot overwrite newer access or leases',
  {timeout: 10000},
  async () => {
    const acquisition = checkpoint()
    const release = checkpoint()
    let holdAcquire = true
    let holdRelease = false
    const net = await networkHarness(async ({request, forward}) => {
      const response = await forward()
      const hold =
        request.kind === 'acquire' && holdAcquire
          ? acquisition
          : request.kind === 'release' && holdRelease
            ? release
            : undefined
      if (hold === acquisition) holdAcquire = false
      if (hold === release) holdRelease = false
      hold?.arrived.resolve()
      if (hold) await hold.release.promise
      return response
    })
    const client = net.open('alice')
    const actor = net.host.actors.get('alice')!
    try {
      assert.ok((await client.join()).ok)
      const oldAcquisition = client.begin([move('box-a', 1)], 0)
      await acquisition.arrived.promise
      net.host.revoke('alice')
      const denied = await client.inspect()
      assert.ok(!denied.ok && denied.code === 'DENIED')
      acquisition.release.resolve()
      assert.equal((await oldAcquisition).ok, false)
      assert.equal(client.view().online, false)
      assert.equal(client.view().lease, undefined)
      assert.equal(client.view().error?.code, 'DENIED')

      net.host.actors.set('alice', actor)
      assert.ok((await client.inspect()).ok)
      assert.ok((await client.begin([move('box-a', 2)], 0)).ok)
      net.host.revoke('alice')
      holdRelease = true
      const oldRelease = client.cancel()
      await release.arrived.promise
      net.host.actors.set('alice', actor)
      assert.ok((await client.inspect()).ok)
      const latest = await client.begin([move('box-b', 3)], 0)
      assert.ok(latest.ok && latest.lease)
      release.release.resolve()
      assert.ok((await oldRelease).ok)
      assert.deepEqual(client.view().lease, latest.lease)
      assert.equal(client.view().online, true)
      assert.equal(client.view().error, undefined)
      assert.ok((await client.cancel()).ok)
    } finally {
      acquisition.release.resolve()
      release.release.resolve()
      await net.close()
    }
  },
)

void test(
  'concurrent observations share a status request initiated after a held prior inspection',
  {timeout: 10000},
  async () => {
    const status = checkpoint()
    let hold = false
    let requests = 0
    const net = await networkHarness(async ({token, request, forward}) => {
      const response = await forward()
      if (token === 'bob' && request.kind === 'presence') {
        requests++
        if (hold) {
          hold = false
          status.arrived.resolve()
          await status.release.promise
        }
      }
      return response
    })
    const a = net.open('alice')
    const b = net.open('bob')
    try {
      assert.ok((await a.join()).ok)
      assert.ok((await b.join()).ok)
      const initial = requests
      hold = true
      const old = b.inspect()
      await status.arrived.promise
      assert.ok((await a.submit([move('box-a', 6)], 0)).ok)
      net.host.actors.get('bob')!.canEdit = false
      const observations = [b.observe(), b.observe()]
      status.release.resolve()
      await old
      for (const observed of await Promise.all(observations)) {
        assert.ok(observed.ok)
        assert.equal(observed.revision, 1)
        assert.deepEqual(observed.targets, [])
      }
      assert.equal(requests - initial, 2)
    } finally {
      status.release.resolve()
      await net.close()
    }
  },
)

void test(
  'changing selections does not delay observations, version synchronization or lease polling',
  {timeout: 10000},
  async () => {
    const held = new Map(
      ['box-a', 'box-b', 'box-c', 'box-d'].map((key) => [key, checkpoint()]),
    )
    const renewed = signal()
    const net = await networkHarness(async ({token, request, forward}) => {
      const response = await forward()
      if (token === 'alice' && request.kind === 'renew') renewed.resolve()
      if (token === 'alice' && request.kind === 'presence') {
        const gate = held.get(request.selection[0])
        if (gate) {
          held.delete(request.selection[0])
          gate.arrived.resolve()
          await gate.release.promise
        }
      }
      return response
    })
    const writer = net.open('bob')
    const reader = net.open('alice', {pollMs: 5})
    const [a, b, c, d] = [...held.values()]
    try {
      assert.ok((await writer.join()).ok)
      assert.ok((await reader.join()).ok)
      assert.ok((await reader.begin([move('box-a', 9)], 0)).ok)
      assert.ok((await writer.submit([move('box-b', 8)], 0)).ok)
      const first = reader.presence(['box-a'], 'position')
      await a.arrived.promise
      const second = reader.presence(['box-b'], 'position')
      const observation = reader.observe()
      a.release.resolve()
      assert.ok((await first).ok)
      assert.equal(reader.view().snapshot?.revision, 1)
      await b.arrived.promise
      const third = reader.presence(['box-c'], 'position')
      b.release.resolve()
      assert.ok((await second).ok)
      const observed = await observation
      assert.ok(observed.ok && observed.revision === 1)
      await c.arrived.promise
      const fourth = reader.presence(['box-d'], 'position')
      c.release.resolve()
      assert.ok((await third).ok)
      await d.arrived.promise
      d.release.resolve()
      const latest = await fourth
      assert.ok(latest.ok && latest.status)
      assert.deepEqual(
        latest.status.peers.find(({id}) => id === 'alice')?.selection,
        ['box-d'],
      )
      await renewed.promise
      assert.ok((await reader.cancel()).ok)
    } finally {
      for (const gate of [a, b, c, d]) gate.release.resolve()
      await net.close()
    }
  },
)

void test(
  'snapshot publication freezes full and incremental state while reusing same-version references',
  {timeout: 10000},
  async () => {
    const net = await networkHarness(({forward}) => forward())
    const writer = net.open('alice')
    const reader = net.open('bob')
    function replace(target: object, key: string, value: unknown) {
      'use strict'
      const record = target as Record<string, unknown>
      record[key] = value
    }
    const objects = (state: unknown) =>
      (state as ReturnType<typeof exampleScene>).sheetsById.Scene
        .staticOverrides.byObject as Record<string, {position: {x: number}}>
    try {
      assert.ok((await writer.join()).ok)
      const joined = await reader.join()
      assert.ok(joined.ok && joined.snapshot)
      const previous = joined.snapshot
      assert.throws(
        () => replace(objects(previous.state)['Box A'].position, 'x', 777),
        TypeError,
      )
      assert.throws(
        () => replace(reader.view(), 'snapshot', undefined),
        TypeError,
      )
      let published = previous
      reader.subscribe(({snapshot}) => {
        if (snapshot) published = snapshot
      })
      assert.ok((await writer.submit([move('box-b', 9)], 0)).ok)
      const incremental = await reader.refresh()
      assert.ok(incremental.ok && incremental.snapshot)
      assert.equal(published, incremental.snapshot)
      assert.throws(
        () => replace(objects(published.state)['Box B'].position, 'x', 777),
        TypeError,
      )
      assert.throws(
        () => replace(published.versions['transform:box-b'], 'revision', 777),
        TypeError,
      )
      assert.equal(
        objects(previous.state)['Box A'],
        objects(published.state)['Box A'],
      )
      const complete = await sharedHttp(net.url, 'alice').send({
        kind: 'snapshot',
      })
      assert.ok(complete.ok && complete.snapshot)
      assert.deepEqual(published, complete.snapshot)
      const same = await reader.refresh()
      assert.ok(same.ok && same.snapshot === published)
    } finally {
      await net.close()
    }
  },
)

void test(
  'observation returns disabled when closing during inspection or rendering',
  {timeout: 10000},
  async () => {
    const status = checkpoint()
    const rendering = checkpoint()
    let hold = false
    const net = await networkHarness(async ({token, request, forward}) => {
      const response = await forward()
      if (hold && token === 'alice' && request.kind === 'presence') {
        status.arrived.resolve()
        await status.release.promise
      }
      return response
    })
    const a = net.open('alice')
    const b = net.open('bob', {
      async render(snapshot) {
        assert.equal(snapshot.revision, 0)
        assert.equal(Object.isFrozen(snapshot), false)
        rendering.arrived.resolve()
        await rendering.release.promise
        return new Uint8Array([1])
      },
    })
    try {
      assert.ok((await a.join()).ok)
      assert.ok((await b.join()).ok)
      hold = true
      const inspecting = a.observe()
      await status.arrived.promise
      await a.close()
      status.release.resolve()
      const afterInspection = await inspecting
      assert.ok(!afterInspection.ok && afterInspection.code === 'DISABLED')
      const rendered = b.observe({command: 'scene'})
      await rendering.arrived.promise
      await b.close()
      rendering.release.resolve()
      const afterRendering = await rendered
      assert.ok(!afterRendering.ok && afterRendering.code === 'DISABLED')
      assert.deepEqual(await b.observe(), afterRendering)
    } finally {
      status.release.resolve()
      rendering.release.resolve()
      await net.close()
    }
  },
)

void test(
  'stale HTTP snapshot is aborted during a confirmed version catch-up',
  {timeout: 10000},
  async () => {
    const stale = checkpoint()
    const aborted = signal()
    let hold = false
    const net = await networkHarness(
      async ({token, request, forward, disconnected}) => {
        const result = await forward()
        if (token === 'bob' && request.kind === 'snapshot' && hold) {
          hold = false
          void disconnected.then(aborted.resolve)
          stale.arrived.resolve()
          await stale.release.promise
        }
        return result
      },
    )
    const reader = net.open('bob')
    const writer = net.open('alice')
    try {
      assert.ok((await reader.join()).ok)
      assert.ok((await writer.join()).ok)
      hold = true
      const superseded = reader.refresh()
      await stale.arrived.promise
      assert.ok((await writer.submit([move('box-b', 2)], 0)).ok)
      assert.ok((await reader.inspect()).ok)
      await aborted.promise
      const latest = await superseded
      assert.ok(latest.ok && latest.snapshot?.revision === 1)
      assert.deepEqual(reader.view().snapshot, writer.view().snapshot)
    } finally {
      stale.release.resolve()
      await net.close()
    }
  },
)

void test(
  'HTTP failures and legacy or invalid snapshot replies follow their respective recovery paths',
  {timeout: 10000},
  async () => {
    let httpStatus = 0
    let snapshotMode:
      | 'legacy'
      | 'bad-stamp'
      | 'missing-stamp'
      | 'revision-only'
      | undefined
    const sinceRequests: boolean[] = []
    const net = await networkHarness(async ({token, request, forward}) => {
      if (httpStatus) return {status: httpStatus, data: ''}
      if (token !== 'bob' || request.kind !== 'snapshot') return forward()
      sinceRequests.push(!!request.since)
      if (snapshotMode === 'legacy') return forward({kind: 'snapshot'})
      const reply = await forward(
        snapshotMode === 'bad-stamp' ? {kind: 'snapshot'} : request,
      )
      const body = JSON.parse(reply.data) as SharedResult
      if (body.ok && body.snapshot && snapshotMode === 'bad-stamp') {
        body.snapshot.versions['transform:box-a'] = {generation: 0, revision: 2}
        return {...reply, data: JSON.stringify(body)}
      }
      if (body.ok && body.delta && snapshotMode === 'missing-stamp') {
        assert.equal(Object.keys(body.delta.put).length, 2)
        assert.equal(Object.keys(body.delta.versions).length, 2)
        delete body.delta.versions['transform:box-a']
        return {...reply, data: JSON.stringify(body)}
      }
      if (body.ok && body.delta && snapshotMode === 'revision-only') {
        body.delta.put = {}
        body.delta.remove = []
        body.delta.versions = {}
        return {...reply, data: JSON.stringify(body)}
      }
      return reply
    })
    const direct = sharedHttp(net.url, 'bob')
    const a = net.open('alice')
    const b = net.open('bob')
    try {
      for (const [status, code] of [
        [401, 'DENIED'],
        [403, 'DENIED'],
        [400, 'INVALID'],
        [423, 'LOCKED'],
      ] as const) {
        httpStatus = status
        for (const request of [
          {kind: 'snapshot'},
          {kind: 'commit', id: 'old', fence: 1, requestId: 'commit'},
        ] as const) {
          const failed = await direct.send(request)
          assert.ok(!failed.ok && failed.code === code)
        }
      }
      httpStatus = 0
      const denied = await direct.send({
        kind: 'commit',
        id: 'old',
        fence: 1,
        requestId: 'commit',
      })
      assert.ok(
        !denied.ok &&
          denied.code === 'EXPIRED' &&
          denied.nextAction === 'acquire',
      )

      assert.ok((await a.join()).ok)
      assert.ok((await b.join()).ok)
      assert.ok((await a.submit([move('box-a', 5)], 0)).ok)
      const initial = b.view().snapshot
      snapshotMode = 'bad-stamp'
      const bad = await b.refresh()
      assert.ok(!bad.ok && bad.code === 'INVALID')
      assert.equal(b.view().snapshot, initial)
      snapshotMode = 'legacy'
      assert.ok((await b.refresh()).ok)
      assert.deepEqual(b.view().snapshot, a.view().snapshot)

      assert.ok((await a.submit([move('box-a', 9), move('box-b', 8)], 1)).ok)
      snapshotMode = 'missing-stamp'
      sinceRequests.length = 0
      assert.ok((await b.refresh()).ok)
      assert.deepEqual(sinceRequests, [true, false])
      assert.deepEqual(b.view().snapshot, a.view().snapshot)

      assert.ok((await a.submit([move('box-a', 10)], 2)).ok)
      snapshotMode = 'revision-only'
      sinceRequests.length = 0
      assert.ok((await b.refresh()).ok)
      assert.deepEqual(sinceRequests, [true, false])
      assert.deepEqual(b.view().snapshot, a.view().snapshot)
    } finally {
      await net.close()
    }
  },
)

for (const rejection of ['DENIED', 'EXPIRED'] as const) {
  void test(
    `join confirms presence after a superseded ${rejection} registration`,
    {timeout: 10000},
    async () => {
      const held = checkpoint()
      let time = 1000
      let first = true
      let originalReply: Exchange | undefined
      let presenceRequests = 0
      const net = await networkHarness(
        async ({token, request, forward}) => {
          if (token !== 'bob' || request.kind !== 'presence') return forward()
          presenceRequests++
          if (!first) return forward()
          first = false
          if (rejection === 'DENIED') net.host.revoke('bob')
          originalReply = await forward()
          held.arrived.resolve()
          await held.release.promise
          return originalReply
        },
        () => time,
      )
      const actor = net.host.actors.get('bob')!
      const transport = sharedHttp(net.url, 'bob')
      const client = createHeadlessSession({
        transport: {send: transport.send},
        pollMs: 60000,
      })
      try {
        if (rejection === 'EXPIRED')
          assert.ok((await transport.send({kind: 'leave'})).ok)
        const joining = client.join()
        await held.arrived.promise
        assert.ok(originalReply)
        if (rejection === 'DENIED') {
          assert.equal(originalReply.status, 403)
          net.host.actors.set('bob', actor)
        } else {
          assert.equal(JSON.parse(originalReply.data).code, 'EXPIRED')
          time += 10001
        }
        assert.ok((await client.refresh()).ok)
        held.release.resolve()
        const joined = await joining
        assert.ok(joined.ok && joined.snapshot)
        const status = client.view().status
        assert.ok(status?.self)
        assert.equal(status.revision, joined.snapshot.revision)
        assert.equal(presenceRequests, 2)
        const authority = await transport.send({kind: 'inspect'})
        assert.ok(
          authority.ok &&
            authority.status?.peers.some(
              ({session}) => session === status.self,
            ),
        )
      } finally {
        held.release.resolve()
        await client.close()
        await net.close()
      }
    },
  )
}

void test(
  'join does not reuse a presence read started before the session joined',
  {timeout: 10000},
  async () => {
    const held = checkpoint()
    const joinSnapshot = signal()
    let count = 0
    const net = await networkHarness(async ({request, forward}) => {
      const result = await forward()
      if (request.kind === 'snapshot') joinSnapshot.resolve()
      if (request.kind === 'presence' && ++count === 1) {
        held.arrived.resolve()
        await held.release.promise
      }
      return result
    })
    const client = net.open('alice')
    try {
      const prior = client.presence(['box-a'], 'position')
      await held.arrived.promise
      const joining = client.join()
      await joinSnapshot.promise
      net.host.actors.get('alice')!.canEdit = false
      held.release.resolve()
      assert.ok((await prior).ok)
      assert.ok((await joining).ok)
      assert.equal(count, 2)
      assert.equal(client.view().status?.canEdit, false)
    } finally {
      held.release.resolve()
      await net.close()
    }
  },
)

void test(
  'an async subscriber rejection cannot terminate a Node collaboration session',
  {timeout: 15000},
  async () => {
    const net = await networkHarness(({forward}) => forward())
    try {
      const child = spawn(
        process.execPath,
        [
          '--unhandled-rejections=strict',
          '--input-type=module',
          '-e',
          `
            import assert from 'node:assert/strict'
            import {createHeadlessSession, sharedHttp} from '@dreamerbird/workbench/collaboration'
            const client = createHeadlessSession({transport: {send: sharedHttp(process.argv[1], 'alice').send}})
            const edit = {uid: 'box-a', source: 'target | position(3, 1, 0)'}
            let rejected = 0
            let revision = -1
            client.subscribe(async ({pending}) => {
              if (!pending) return
              await Promise.resolve()
              rejected++
              throw new Error('Subscriber failed asynchronously')
            })
            client.subscribe(({snapshot}) => {
              if (snapshot) revision = snapshot.revision
            })
            try {
              assert.ok((await client.join()).ok)
              const committed = await client.submit([edit], 0)
              assert.ok(committed.ok && committed.receipt)
              assert.equal(revision, 1)
              assert.equal(client.view().pending, undefined)
              assert.equal(client.view().lease, undefined)
              assert.deepEqual(client.view().receipt, committed.receipt)
              assert.ok(rejected > 0)
              assert.ok((await client.begin([edit], 1)).ok)
              assert.ok((await client.cancel()).ok)
              await new Promise((resolve) => setImmediate(resolve))
            } finally {
              await client.close()
            }
          `,
          net.url,
        ],
        {cwd: join(__dirname, '..'), stdio: 'inherit', timeout: 10000},
      )
      const [exit, signal] = await once(child, 'exit')
      assert.equal(signal, null)
      assert.equal(exit, 0)
      assert.equal(net.host.authority.record().revision, 1)
      const current = await sharedHttp(net.url, 'bob').send({kind: 'inspect'})
      assert.ok(current.ok && current.status)
      assert.equal(current.status.leases.length, 0)
      assert.equal(current.status.peers.length, 0)
    } finally {
      await net.close()
    }
  },
)

void test('revoking a delegator cancels agent leases and persists across restarts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'issuer-'))
  const open = () =>
    createExampleHost({
      state: exampleScene(),
      now: Date.now,
      file: join(dir, 'scene'),
      ttl: 60000,
    })
  let host = open()
  const server = createServer((req, res) => void host.handle(req, res))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url =
    'http://127.0.0.1:' +
    (server.address() as AddressInfo).port +
    '/collaboration'
  const first = sharedHttp(url, 'agent-a')
  const second = sharedHttp(url, 'agent-b')
  const other = sharedHttp(url, 'bob')
  const acquire: SharedRequest = {
    kind: 'acquire',
    base: 0,
    incarnation: host.authority.record().incarnation,
    intent: {kind: 'edit', edits: [move('box-a', 1)]},
  } as const
  try {
    const held = await first.send(acquire)
    assert.ok(held.ok && held.lease)
    host.actors.get('alice')!.canEdit = false
    const denied = await first.send({
      kind: 'commit',
      ...held.lease,
      requestId: 'denied',
    })
    assert.ok(!denied.ok && denied.code === 'DENIED')
    assert.equal(host.authority.record().revision, 0)
    host.actors.get('alice')!.canEdit = true
    const lease = await second.send(acquire)
    assert.ok(lease.ok && lease.lease)
    host.revoke('alice')
    const stale = await second.send({
      kind: 'commit',
      ...lease.lease,
      requestId: 'stale',
    })
    assert.ok(!stale.ok && stale.code === 'DENIED')
    assert.equal(host.authority.record().revision, 0)
    const free = await other.send(acquire)
    assert.ok(free.ok && free.lease)
    host.close()
    host = open()
    for (const client of [first, second]) {
      const result = await client.send({kind: 'inspect'})
      assert.ok(!result.ok && result.code === 'DENIED')
    }
    assert.ok((await other.send({kind: 'inspect'})).ok)
  } finally {
    host.close()
    server.close()
    rmSync(dir, {recursive: true, force: true})
  }
})
