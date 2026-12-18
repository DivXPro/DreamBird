import {readFileSync, writeFileSync, renameSync, existsSync} from 'node:fs'
import {resolve} from 'node:path'
import {createHash} from 'node:crypto'
import type {IncomingMessage, ServerResponse} from 'node:http'
import type {ViteDevServer} from 'vite'
import {WebSocketServer, WebSocket} from 'ws'
import {boxDocument} from '../../../packages/workbench/src/scene/modeling/document'
import {domainFixture} from '../../../packages/workbench/src/scene/collaboration/domainFixture'
import {serializeCustomPose} from '../../../packages/workbench/src/scene/poseMode/poseValue'
import {
  createSharedAuthority,
  configureSharedModeling,
  type SharedActor,
  type SharedDomainContext,
  type AuthorityRecord,
} from '../../../packages/workbench/src/scene/collaboration/protocol'

export function exampleScene(count = 4) {
  const colors = ['#d16a42', '#348f89', '#6379c8', '#ecb744']
  const byObject: Record<string, unknown> = {}
  const entries = Array.from({length: count}, (_, index) => {
    const suffix = index < 26 ? String.fromCharCode(65 + index) : String(index)
    const key = 'Box ' + suffix
    const uid = 'box-' + suffix.toLowerCase()
    const position = {
      x: ((index % 4) - 1.5) * 1.5,
      y: 0.5,
      z: Math.floor(index / 4) * 2,
    }
    byObject[key] = {
      position,
      modelingDocument: boxDocument,
      materialOverrides: {
        body_tbs0x9: {color: colors[index % 4], roughness: 0.5},
      },
    }
    return {key, position, procedural: {schema: 1, uid}}
  })
  byObject.Placements = {list: JSON.stringify(entries)}
  return {
    definitionVersion: '0.4.0',
    revisionHistory: ['collaboration'],
    sheetsById: {
      Scene: {
        staticOverrides: {byObject},
        sequence: {
          type: 'PositionalSequence',
          length: 10,
          subUnitsPerUnit: 24,
          tracksByObject: {},
        },
      },
    },
  }
}

export function createExampleHost(options: {
  state: unknown
  now: () => number
  ttl: number
  file?: string
  domainContext?: SharedDomainContext
}) {
  const {file, now, ttl, state, domainContext} = options
  const scene = 'playground'
  type Stored = AuthorityRecord & {
    membership?: {
      enabled: boolean
      participants: {
        id: string
        canEdit?: boolean
        delegation?: SharedActor['delegation']
      }[]
    }
  }
  const stored: Stored | undefined =
    file && existsSync(file)
      ? JSON.parse(readFileSync(file, 'utf8'))
      : undefined
  const membership = stored?.membership
  if (stored) delete stored.membership
  let enabled = membership?.enabled ?? !stored
  const actors = new Map<string, SharedActor>()
  for (const id of ['alice', 'bob', 'agent-a', 'agent-b']) {
    const agent = id.startsWith('agent')
    const saved = membership?.participants.find((member) => member.id === id)
    if (stored && !saved) continue
    actors.set(id, {
      id,
      session: id + '-session',
      scene,
      type: agent ? 'agent' : 'human',
      ...(saved
        ? {canEdit: saved.canEdit, delegation: saved.delegation}
        : agent
          ? {
              delegation: {
                from: 'alice',
                expires: now() + 3600000,
                operations: ['*'],
                resources: ['*'],
                maxEdits: 8,
              },
            }
          : {}),
    })
  }
  const sockets = new WebSocketServer({noServer: true, maxPayload: 512})
  const authenticated = new Map<WebSocket, string>()
  function persist(record: AuthorityRecord) {
    if (!file) return
    const participants = Array.from(
      actors.values(),
      ({id, canEdit, delegation}) => ({id, canEdit, delegation}),
    )
    const value: Stored = {...record, membership: {enabled, participants}}
    writeFileSync(file + '.next', JSON.stringify(value), {
      mode: 0o600,
      flush: true,
    })
    renameSync(file + '.next', file)
  }
  function resolveActor(token: string) {
    return enabled ? actors.get(token) : undefined
  }
  const authority = createSharedAuthority({
    scene,
    state,
    now,
    ttl,
    domainContext,
    restore: stored,
    persist: file ? persist : undefined,
    notify(receipt) {
      for (const [socket, token] of authenticated) {
        const actor = resolveActor(token)
        if (!actor || (actor.delegation && actor.delegation.expires <= now()))
          socket.terminate()
        else if (socket.readyState === WebSocket.OPEN)
          socket.send(String(receipt.revision))
      }
    },
  })
  if (file && !stored) persist(authority.record())
  sockets.on('connection', (socket) => {
    const timeout = setTimeout(() => socket.terminate(), 5000)
    socket.once('message', (data) => {
      clearTimeout(timeout)
      const token = data.toString()
      const result = authority.handle(resolveActor(token), {kind: 'inspect'})
      if (!result.ok) return socket.terminate()
      authenticated.set(socket, token)
      socket.send(String(result.status!.revision))
    })
    socket.on('error', () => socket.terminate())
    socket.on('close', () => {
      clearTimeout(timeout)
      authenticated.delete(socket)
    })
  })
  async function handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'application/json')
    if (req.method !== 'POST' || req.url !== '/collaboration')
      return res.writeHead(404).end()
    if (!enabled)
      return res.end(
        JSON.stringify({
          ok: false,
          code: 'DISABLED',
          message: 'Sharing disabled',
        }),
      )
    const header = req.headers.authorization
    const token = header?.startsWith('Bearer ') ? header.slice(7) : ''
    if (!resolveActor(token)) return res.writeHead(403).end()
    try {
      const chunks: Uint8Array[] = []
      let bytes = 0
      for await (const chunk of req) {
        bytes += chunk.length
        if (bytes > 262144) return res.writeHead(413).end()
        chunks.push(new Uint8Array(chunk))
      }
      const body = JSON.parse(new TextDecoder().decode(Buffer.concat(chunks)))
      if (body.protocol !== 4 || !body.request) return res.writeHead(400).end()
      if (
        (body.request.kind === 'acquire' ||
          body.request.kind === 'preflight') &&
        !body.request.incarnation
      )
        return res.writeHead(400).end()
      const actor = resolveActor(token)
      const clientKey = req.headers['x-scene-client']
      if (
        !actor ||
        typeof clientKey !== 'string' ||
        !/^[a-z0-9-]{32,64}$/i.test(clientKey)
      )
        return res.writeHead(403).end()
      const session = createHash('sha256')
        .update(JSON.stringify([actor.session, clientKey]))
        .digest('hex')
      const result = authority.handle({...actor, session}, body.request)
      res.end(JSON.stringify(result))
    } catch {
      res.writeHead(400).end()
    }
  }
  function disconnect(token: string) {
    const actor = actors.get(token)
    if (actor) authority.revokeAuthor(actor)
    actors.delete(token)
    for (const [socket, key] of authenticated)
      if (key === token) socket.terminate()
  }
  function revoke(token: string) {
    disconnect(token)
    if (file) persist(authority.record())
  }
  function disable() {
    enabled = false
    for (const token of actors.keys()) disconnect(token)
    if (file) persist(authority.record())
  }
  return {
    actors,
    authority,
    sockets,
    handle,
    revoke,
    disable,
    close() {
      enabled = false
      for (const token of actors.keys()) disconnect(token)
      for (const socket of sockets.clients) socket.terminate()
      sockets.close()
    },
  }
}

function jointScene() {
  const state = exampleScene()
  const objects = state.sheetsById.Scene.staticOverrides.byObject
  const extras = domainFixture().sheetsById.Scene.staticOverrides.byObject
  const registry = objects.Placements as {list: string}
  const list = JSON.parse(registry.list)
  const entries = JSON.parse(String(extras.Placements.list))
  for (const entry of entries) {
    if (!['Panel', 'PanelCopy', 'Actor', 'Film'].includes(entry.key)) continue
    if (entry.key === 'Actor') {
      entry.libraryEntryId = 'seed-model-fc55d96ed9b27445'
      extras.Actor.pose = serializeCustomPose({
        mixamorigHead: {rotation: [0, 0, 0, 1]},
      })
    }
    entry.position = {x: (list.length - 5.5) * 1.5, y: 0, z: -2}
    objects[entry.key] = extras[entry.key]
    list.push(entry)
  }
  registry.list = JSON.stringify(list)
  return state
}

export function installSharedHost(server: ViteDevServer) {
  const wasm = new Uint8Array(
    readFileSync(
      resolve(
        __dirname,
        '../../../packages/workbench/src/scene/modeling/kernel.wasm',
      ),
    ),
  )
  configureSharedModeling(
    new WebAssembly.Instance(new WebAssembly.Module(wasm)),
  )
  const host = createExampleHost({
    state: jointScene(),
    now: Date.now,
    ttl: 6000,
    file:
      process.env.DREAMBIRD_SHARED_FILE &&
      resolve(process.env.DREAMBIRD_SHARED_FILE),
  })
  server.middlewares.use((req, res, next) => {
    if (
      process.env.STUDIO_E2E &&
      req.url === '/collaboration/audit' &&
      req.method === 'GET'
    ) {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify(host.authority.record().audit))
      return
    }
    if (req.url !== '/collaboration') return next()
    void host.handle(req, res)
  })
  server.httpServer?.on('upgrade', (request, socket, head) => {
    if (request.url === '/collaboration')
      host.sockets.handleUpgrade(request, socket, head, (client) =>
        host.sockets.emit('connection', client),
      )
  })
  server.httpServer?.once('close', host.close)
}
