import {
  decodeImportRequest,
  importMime,
} from '../../../packages/workbench/src/scene/collaboration/importTransport'
import {
  packGeometry,
  unpackGeometry,
  geometryId,
} from '../../../packages/workbench/src/scene/collaboration/geometryAssets'
import {
  encodeGeometryReply,
  geometryMime,
} from '../../../packages/workbench/src/scene/collaboration/geometryTransport'
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  existsSync,
} from 'node:fs'
import {resolve} from 'node:path'
import {createHash} from 'node:crypto'
import type {IncomingMessage, ServerResponse} from 'node:http'
import type {ViteDevServer} from 'vite'
import {WebSocketServer, WebSocket} from 'ws'
import {exampleScene, jointScene} from '../src/editScene'
import {
  createSharedAuthority,
  configureSharedModeling,
  type SharedActor,
  type SharedDomainContext,
  type AuthorityRecord,
} from '../../../packages/workbench/src/scene/collaboration/protocol'

export {exampleScene}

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
  const directory = file + '.geometry'
  function load(id: string) {
    if (!/^[0-9a-f]{64}$/.test(id)) throw new Error('Invalid geometry key')
    const bytes = new Uint8Array(readFileSync(resolve(directory, id)))
    if (geometryId(bytes) !== id) throw new Error('Corrupt geometry block')
    return bytes
  }
  function store(id: string, bytes: Uint8Array) {
    const path = resolve(directory, id)
    if (existsSync(path)) {
      const existing = readFileSync(path)
      if (
        existing.length === bytes.length &&
        bytes.every((value, index) => value === existing[index])
      )
        return
    }
    mkdirSync(directory, {recursive: true, mode: 0o700})
    writeFileSync(path + '.next', bytes, {mode: 0o600, flush: true})
    renameSync(path + '.next', path)
  }
  const stored: Stored | undefined =
    file && existsSync(file)
      ? unpackGeometry(JSON.parse(readFileSync(file, 'utf8')), load)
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
    writeFileSync(file + '.next', JSON.stringify(packGeometry(value, store)), {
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
        if (bytes > 8 * 1024 * 1024) return res.writeHead(413).end()
        chunks.push(new Uint8Array(chunk))
      }
      const content = Buffer.concat(chunks)
      const body =
        req.headers['content-type'] === importMime
          ? decodeImportRequest(
              new Uint8Array(
                content.buffer,
                content.byteOffset,
                content.length,
              ),
            )
          : JSON.parse(new TextDecoder().decode(content))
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
      const binary =
        body.request.kind === 'snapshot' && Array.isArray(body.geometry)
      if (body.request.kind === 'snapshot') body.request.binary = binary
      const result = authority.handle({...actor, session}, body.request)
      if (binary && result.ok) {
        const frame = encodeGeometryReply(result, body.geometry)
        if (frame) {
          res.setHeader('Content-Type', geometryMime)
          return res.end(frame)
        }
      }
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
