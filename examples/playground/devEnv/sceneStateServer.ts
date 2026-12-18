import {createHash, randomUUID} from 'node:crypto'
import {mkdir, readFile, rename, rm, stat, writeFile} from 'node:fs/promises'
import type {IncomingMessage, Server, ServerResponse} from 'node:http'
import {dirname, join} from 'node:path'
import type {Connect} from 'vite'
import WebSocket, {WebSocketServer} from 'ws'
import {
  fitsExpandedScene,
  geometryId,
  geometryIds,
  maxSceneBytes,
  packGeometry,
  unpackGeometry,
} from '../../../packages/workbench/src/scene/collaboration/geometryAssets'
import {
  sceneClientIdHeader,
  sceneGeometryHeader,
  sceneGeometryPath,
  sceneGeometryVersion,
  sceneRevisionPath,
  sceneStatePath,
  type SceneRevisionNotice,
} from '../src/sceneRevisionProtocol'

const strongETag = /^"[\x21\x23-\x7e\x80-\xff]*"$/
const identifier = /^[\w-]{1,128}$/
const assetIdentifier = /^[a-f0-9]{64}$/

type StoredScene = SceneRevisionNotice & {
  body: string
  commits: Record<string, {fingerprint: string; revision: string}>
}

async function readRequestBody(request: IncomingMessage) {
  if (Number(request.headers['content-length']) > maxSceneBytes) {
    request.resume()
    return null
  }
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size <= maxSceneBytes) chunks.push(chunk)
    else chunks.length = 0
  }
  return size > maxSceneBytes ? null : byteView(Buffer.concat(chunks, size))
}

function byteView(buffer: Buffer) {
  return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
}

async function writeAtomic(filename: string, data: string | Uint8Array) {
  await mkdir(dirname(filename), {recursive: true})
  const temporaryFile = `${filename}.${randomUUID()}.tmp`
  try {
    await writeFile(temporaryFile, data, {mode: 0o600, flag: 'wx'})
    await rename(temporaryFile, filename)
  } catch (error) {
    await rm(temporaryFile, {force: true}).catch(() => {})
    throw error
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isSnapshot(value: unknown) {
  return (
    isObject(value) &&
    typeof value.definitionVersion === 'string' &&
    Array.isArray(value.revisionHistory) &&
    isObject(value.sheetsById)
  )
}

function arrayIndex(key: string): number {
  return /^(0|[1-9][0-9]*)$/.test(key) ? Number(key) : Infinity
}

function applyPatch(document: unknown, operations: unknown): unknown {
  if (!Array.isArray(operations) || operations.length === 0) {
    throw new Error('Expected a non-empty JSON Patch')
  }
  for (const operation of operations) {
    if (!isObject(operation)) throw new Error('Invalid operation')
    const {op, path, value} = operation
    if (
      (op !== 'add' && op !== 'remove' && op !== 'replace') ||
      typeof path !== 'string' ||
      (op !== 'remove' && !Object.hasOwn(operation, 'value')) ||
      /~(?![01])/.test(path)
    ) {
      throw new Error('Invalid operation')
    }
    if (path === '' && op !== 'remove') {
      document = value
      continue
    }
    if (!path.startsWith('/')) throw new Error('Invalid JSON Pointer')
    const segments = path
      .slice(1)
      .split('/')
      .map((segment) => segment.replace(/~1/g, '/').replace(/~0/g, '~'))
    const key = segments.pop()!
    let parent = document
    for (const segment of segments) {
      if (Array.isArray(parent) && arrayIndex(segment) < parent.length) {
        parent = parent[arrayIndex(segment)]
      } else if (isObject(parent) && Object.hasOwn(parent, segment)) {
        parent = parent[segment]
      } else {
        throw new Error('JSON Pointer parent is missing')
      }
    }
    if (Array.isArray(parent)) {
      const index =
        op === 'add' && key === '-' ? parent.length : arrayIndex(key)
      if (index > parent.length || (op !== 'add' && index === parent.length)) {
        throw new Error('Invalid array index')
      }
      if (op === 'add') parent.splice(index, 0, value)
      else if (op === 'remove') parent.splice(index, 1)
      else parent[index] = value
    } else if (
      isObject(parent) &&
      (op === 'add' || Object.hasOwn(parent, key))
    ) {
      if (op === 'remove') delete parent[key]
      else
        Object.defineProperty(parent, key, {
          value,
          configurable: true,
          enumerable: true,
          writable: true,
        })
    } else {
      throw new Error('JSON Pointer target is missing')
    }
  }
  return document
}

export function createSceneStateServer(filename: string) {
  const revisions = new WebSocketServer({noServer: true, maxPayload: 1024})
  const assetFile = (id: string) => join(`${filename}.geometry`, id)
  let queue = Promise.resolve()

  const enqueue = <Result>(operation: () => Promise<Result>) => {
    const result = queue.then(operation)
    queue = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }

  const load = async (): Promise<StoredScene | null> => {
    try {
      return JSON.parse(await readFile(filename, 'utf8'))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  }

  const assetSize = async (id: string) => {
    if (!assetIdentifier.test(id)) return undefined
    try {
      const file = await stat(assetFile(id))
      return file.isFile() ? file.size : undefined
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw error
    }
  }

  const restoreGeometry = async (
    content: unknown,
    ids: string[],
    assets: Map<string, Uint8Array>,
  ) => {
    const loaded = new Map(assets)
    for (const id of ids) {
      if (!assetIdentifier.test(id))
        throw new Error('Invalid geometry identifier')
      if (!loaded.has(id)) {
        loaded.set(id, byteView(await readFile(assetFile(id))))
      }
    }
    return unpackGeometry(content, (id) => loaded.get(id)!)
  }

  const handleAsset = async (
    id: string,
    request: IncomingMessage,
    response: ServerResponse,
  ) => {
    response.setHeader('Cache-Control', 'no-store')
    if (!assetIdentifier.test(id)) return response.writeHead(404).end()
    if (request.method === 'PUT') {
      if (request.headers['content-type'] !== 'application/octet-stream') {
        return response.writeHead(415).end()
      }
      const bytes = await readRequestBody(request)
      if (bytes === null) return response.writeHead(413).end()
      if (geometryId(bytes) !== id) return response.writeHead(400).end()
      await writeAtomic(assetFile(id), bytes)
      return response.writeHead(204).end()
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return response.writeHead(405, {Allow: 'GET, HEAD, PUT'}).end()
    }
    const size = await assetSize(id)
    if (size === undefined) return response.writeHead(404).end()
    const bytes =
      request.method === 'GET' ? await readFile(assetFile(id)) : undefined
    if (bytes && geometryId(byteView(bytes)) !== id)
      return response.writeHead(500).end()
    return response
      .writeHead(200, {
        'Cache-Control': 'private, max-age=31536000, immutable',
        'Content-Type': 'application/octet-stream',
        'Content-Length': size,
        ETag: `"${id}"`,
      })
      .end(bytes)
  }

  const send = (socket: WebSocket, message: string) => {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(message, (error) => {
        if (error) socket.terminate()
      })
    }
  }

  const attach = (server: Server) => {
    server.on('upgrade', (request, socket, head) => {
      if (request.url?.split('?')[0] !== sceneRevisionPath) return
      const {origin, host} = request.headers
      if (
        origin &&
        origin !== `http://${host}` &&
        origin !== `https://${host}`
      ) {
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
        return
      }
      revisions.handleUpgrade(request, socket, head, (subscriber) => {
        subscriber.on('error', () => subscriber.terminate())
        void enqueue(async () => {
          const stored = await load()
          if (stored) {
            const {revision, clientId} = stored
            send(subscriber, JSON.stringify({revision, clientId}))
          }
        }).catch(() => subscriber.close(1011))
      })
    })
    server.once('close', () => {
      for (const socket of revisions.clients) socket.terminate()
      revisions.close()
    })
  }

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader(sceneGeometryHeader, sceneGeometryVersion)
    const compact =
      request.headers[sceneGeometryHeader] === sceneGeometryVersion
    if (request.method === 'GET') {
      const stored = await load()
      if (stored === null) return response.writeHead(404).end()
      let body = stored.body
      if (!compact) {
        const content: unknown = JSON.parse(body)
        const ids = geometryIds(content)
        if (ids.length)
          body = JSON.stringify(await restoreGeometry(content, ids, new Map()))
      }
      return response
        .writeHead(200, {
          'Content-Type': 'application/json',
          ETag: stored.revision,
          Vary: sceneGeometryHeader,
        })
        .end(body)
    }
    const patch = request.method === 'PATCH'
    if (request.method !== 'PUT' && !patch) {
      return response.writeHead(405, {Allow: 'GET, PUT, PATCH'}).end()
    }

    const ifMatch = request.headers['if-match']
    const ifNoneMatch = request.headers['if-none-match']
    if (ifMatch === undefined && ifNoneMatch === undefined) {
      return response.writeHead(428).end()
    }
    const creating = !patch && ifNoneMatch === '*' && ifMatch === undefined
    const updating =
      ifNoneMatch === undefined &&
      typeof ifMatch === 'string' &&
      strongETag.test(ifMatch)
    const commitId = request.headers['idempotency-key']
    const source = request.headers[sceneClientIdHeader]
    const clientId =
      typeof source === 'string' && identifier.test(source) ? source : undefined
    if (
      (!creating && !updating) ||
      typeof commitId !== 'string' ||
      !identifier.test(commitId) ||
      (source !== undefined && clientId === undefined)
    ) {
      return response.writeHead(400).end()
    }
    const contentType = request.headers['content-type']?.split(';')[0]
    const expectedType = patch
      ? 'application/json-patch+json'
      : 'application/json'
    if (contentType?.trim().toLowerCase() !== expectedType) {
      return response.writeHead(415).end()
    }
    const bytes = await readRequestBody(request)
    if (bytes === null) return response.writeHead(413).end()
    let body: string
    let value: unknown
    try {
      body = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(
        bytes,
      )
      value = JSON.parse(body)
    } catch {
      return response.writeHead(400).end()
    }
    if (!patch && !isSnapshot(value)) return response.writeHead(400).end()

    const base = ifMatch ?? null
    const commit = patch ? ['PATCH', base, body] : [base, body]
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify(compact ? [sceneGeometryHeader, ...commit] : commit),
      )
      .digest('hex')
    const {status, revision} = await enqueue(async () => {
      const stored = await load()
      if (stored && Object.hasOwn(stored.commits, commitId)) {
        const previous = stored.commits[commitId]!
        return previous.fingerprint === fingerprint
          ? {status: 204, revision: previous.revision}
          : {status: 409}
      }
      const current = stored?.revision ?? null
      if (base !== current) return {status: 412, revision: current}

      let snapshot = value
      if (patch) {
        if (!stored) return {status: 412}
        let storedContent: unknown = JSON.parse(stored.body)
        if (!compact) {
          const ids = geometryIds(storedContent)
          if (ids.length)
            storedContent = await restoreGeometry(storedContent, ids, new Map())
        }
        try {
          snapshot = applyPatch(storedContent, value)
        } catch {
          return {status: 400}
        }
      }
      if (!isSnapshot(snapshot)) return {status: 400}

      const assets = new Map<string, Uint8Array>()
      let packed: unknown
      let ids: string[]
      try {
        packed = packGeometry(snapshot, (id, bytes) => assets.set(id, bytes))
        ids = geometryIds(packed)
      } catch {
        return {status: 400}
      }
      const snapshotBody = JSON.stringify(packed)
      let size = Buffer.byteLength(snapshotBody)
      for (const id of ids) {
        const bytes = assets.get(id)?.byteLength ?? (await assetSize(id))
        if (bytes === undefined) return {status: 400}
        size += bytes
      }
      if (size > maxSceneBytes) return {status: 413}
      try {
        if (
          ids.length &&
          !fitsExpandedScene(await restoreGeometry(packed, ids, assets))
        ) {
          return {status: 413}
        }
      } catch (error) {
        return {status: error instanceof RangeError ? 413 : 400}
      }
      for (const [id, bytes] of assets) {
        await writeAtomic(assetFile(id), bytes)
      }

      const revision = `"${randomUUID()}"`
      const state: StoredScene = {
        body: snapshotBody,
        revision,
        clientId,
        commits: {...stored?.commits, [commitId]: {fingerprint, revision}},
      }
      await writeAtomic(filename, JSON.stringify(state))
      const message = JSON.stringify({revision, clientId})
      for (const socket of revisions.clients) send(socket, message)
      return {status: 204, revision}
    })
    if (revision) response.setHeader('ETag', revision)
    return response.writeHead(status).end()
  }

  const middleware: Connect.NextHandleFunction = (request, response, next) => {
    const path = request.url?.split('?')[0]
    const operation = path?.startsWith(sceneGeometryPath)
      ? handleAsset(path.slice(sceneGeometryPath.length), request, response)
      : path === sceneStatePath
        ? handle(request, response)
        : undefined
    if (!operation) return next()
    void operation.catch((error) => {
      console.error('[dreambird-playground] Scene state request failed', error)
      response.writeHead(500).end()
    })
  }

  return {middleware, attach}
}
