import {
  HttpPatchAdapter,
  HttpSnapshotAdapter,
  SceneCommitRejectedError,
  type ScenePatchOperation,
  type SceneSyncAdapter,
} from '@dreamerbird/workbench/scene-sync'
import {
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
} from './sceneRevisionProtocol'

function packPatch(
  operations: ScenePatchOperation[],
  put: (id: string, bytes: Uint8Array) => void,
) {
  return operations.map((operation) => {
    if (operation.op === 'remove') return operation
    const key = operation.path
      .slice(operation.path.lastIndexOf('/') + 1)
      .replace(/~1/g, '/')
      .replace(/~0/g, '~')
    const value = key
      ? packGeometry({[key]: operation.value}, put)[key]
      : packGeometry(operation.value, put)
    return {...operation, value}
  })
}

function prepareGeometry<T>(
  pack: (put: (id: string, bytes: Uint8Array) => void) => T,
) {
  const assets = new Map<string, Uint8Array>()
  try {
    const content = pack((id, bytes) => assets.set(id, bytes))
    return {content, assets}
  } catch {
    throw new SceneCommitRejectedError('几何资产无法编码')
  }
}

export function createDemoSceneSyncAdapter(url: string): SceneSyncAdapter {
  if (url !== sceneStatePath) return new HttpSnapshotAdapter(url)

  const clientId = crypto.getRandomValues(new Uint32Array(4)).join('-')
  const knownAssets = new Set<string>()
  let loadedAssets = new Map<string, Uint8Array>()
  let supportsGeometry = true
  const http = new HttpPatchAdapter(url, async (input, init) => {
    const headers = new Headers(init?.headers)
    if (init?.method === 'PUT' || init?.method === 'PATCH') {
      headers.set(sceneClientIdHeader, clientId)
      if (supportsGeometry)
        headers.set(sceneGeometryHeader, sceneGeometryVersion)
      return fetch(input, {...init, headers})
    }
    headers.set(sceneGeometryHeader, sceneGeometryVersion)
    const response = await fetch(input, {...init, headers})
    supportsGeometry =
      response.headers.get(sceneGeometryHeader) === sceneGeometryVersion
    return response
  })
  let localRevision: string | undefined

  const uploadAssets = async (assets: Map<string, Uint8Array>) => {
    for (const [id, bytes] of assets) {
      if (knownAssets.has(id)) continue
      if (bytes.byteLength > maxSceneBytes) {
        throw new SceneCommitRejectedError('几何资产超过场景存储上限')
      }
      const path = sceneGeometryPath + id
      let response = await fetch(path, {method: 'HEAD'})
      if (response.status === 404) {
        response = await fetch(path, {
          method: 'PUT',
          headers: {'Content-Type': 'application/octet-stream'},
          body:
            bytes.buffer instanceof ArrayBuffer
              ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
              : new Uint8Array(bytes),
        })
      }
      if (!response.ok) {
        const message = `写入几何资产失败（HTTP ${response.status}）`
        if (response.status === 400 || response.status === 413) {
          throw new SceneCommitRejectedError(message)
        }
        throw new Error(message)
      }
      knownAssets.add(id)
    }
  }

  return {
    async load() {
      const snapshot = await http.load()
      if (supportsGeometry) {
        const assets = new Map<string, Uint8Array>()
        for (const id of geometryIds(snapshot?.content)) {
          const loaded = loadedAssets.get(id)
          if (loaded) {
            assets.set(id, loaded)
            continue
          }
          const response = await fetch(sceneGeometryPath + id)
          if (!response.ok) {
            throw new Error(`读取几何资产失败（HTTP ${response.status}）`)
          }
          assets.set(id, new Uint8Array(await response.arrayBuffer()))
        }
        if (snapshot && assets.size > 0) {
          snapshot.content = unpackGeometry(
            snapshot.content,
            (id) => assets.get(id)!,
          )
          for (const id of assets.keys()) knownAssets.add(id)
        }
        loadedAssets = assets
      }
      localRevision = snapshot?.revision
      return snapshot
    },
    async commit(change) {
      if (supportsGeometry) {
        const {content, assets} = prepareGeometry((put) =>
          packGeometry(change.content, put),
        )
        await uploadAssets(assets)
        change = {...change, content}
      }
      const result = await http.commit(change)
      localRevision = result.revision
      return result
    },
    async commitPatch(change) {
      if (supportsGeometry) {
        const {content: operations, assets} = prepareGeometry((put) =>
          packPatch(change.operations, put),
        )
        await uploadAssets(assets)
        change = {...change, operations}
      }
      const result = await http.commitPatch(change)
      localRevision = result.revision
      return result
    },
    subscribe(onRevision) {
      const endpoint = new URL(sceneRevisionPath, window.location.href)
      endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:'
      let active = true
      let socket: WebSocket | undefined
      let retry: number | undefined
      let lastNotified: string | undefined

      const connect = () => {
        socket = new WebSocket(endpoint)
        socket.addEventListener('message', ({data}) => {
          if (!active || typeof data !== 'string') return
          let notice: SceneRevisionNotice | null
          try {
            notice = JSON.parse(data)
          } catch {
            return
          }
          const revision = notice?.revision
          if (
            typeof revision === 'string' &&
            revision !== localRevision &&
            revision !== lastNotified &&
            notice?.clientId !== clientId
          ) {
            lastNotified = revision
            onRevision(revision)
          }
        })
        socket.addEventListener('close', () => {
          if (active) retry = window.setTimeout(connect, 1000)
        })
      }
      connect()
      return () => {
        active = false
        window.clearTimeout(retry)
        socket?.close()
      }
    },
  }
}
