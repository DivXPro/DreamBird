import type {BufferGeometry} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import type {SerializedBVH} from 'three-mesh-bvh'
import type {MeshBuffers} from './staticMeshPicking.worker'

const WORKER_TRIANGLES = 32768
const WORKER_TIMEOUT_MS = 15000
const trees = new WeakMap<BufferGeometry, Entry>()
let worker: Worker | undefined
let queue = Promise.resolve()
let queued = 0

type Entry = {
  position: BufferGeometry['attributes'][string]
  positionVersion: number
  index: BufferGeometry['index']
  indexVersion: number | undefined
  tree?: MeshBVH
  pending?: Promise<void>
}

function current(geometry: BufferGeometry, entry: Entry) {
  const position = geometry.attributes.position
  return (
    position === entry.position &&
    entry.positionVersion ===
      ('data' in position ? position.data.version : position.version) &&
    geometry.index === entry.index &&
    geometry.index?.version === entry.indexVersion
  )
}

function copyBuffers({position, index}: Entry): MeshBuffers {
  if (!('data' in position))
    return {
      position: (position.array as Float32Array).slice(),
      index: index?.array.slice(),
    }
  const packed = new Float32Array(position.count * 3)
  for (let i = 0; i < position.count; i++) {
    packed[i * 3] = position.getX(i)
    packed[i * 3 + 1] = position.getY(i)
    packed[i * 3 + 2] = position.getZ(i)
  }
  return {position: packed, index: index?.array.slice()}
}

function generate(entry: Entry) {
  let timer: ReturnType<typeof setTimeout>
  return new Promise<SerializedBVH>((resolve, reject) => {
    worker ??= new Worker(
      new URL('./staticMeshPicking.worker', import.meta.url),
      {type: 'module'},
    )
    worker.onmessage = ({data}: MessageEvent<SerializedBVH>) => resolve(data)
    worker.onerror = (event) => {
      event.preventDefault()
      reject(event)
    }
    worker.onmessageerror = reject
    const buffers = copyBuffers(entry)
    const transfer = [buffers.position.buffer]
    if (buffers.index) transfer.push(buffers.index.buffer)
    timer = setTimeout(
      () => reject(new Error('BVH 构建超时')),
      WORKER_TIMEOUT_MS,
    )
    worker.postMessage(buffers, transfer)
  }).finally(() => clearTimeout(timer))
}

function enqueue(geometry: BufferGeometry, entry: Entry) {
  queued++
  const isActive = () =>
    trees.get(geometry) === entry && current(geometry, entry)
  queue = queue.then(async () => {
    try {
      if (!isActive()) return
      const data = await generate(entry)
      if (isActive()) {
        entry.tree = MeshBVH.deserialize(data, geometry, {setIndex: false})
      }
    } catch {
      worker?.terminate()
      worker = undefined
    } finally {
      entry.pending = undefined
      if (--queued === 0) {
        worker?.terminate()
        worker = undefined
      }
    }
  })
  return queue
}

function disposeIndex({target}: {target: BufferGeometry}) {
  trees.delete(target)
  target.removeEventListener('dispose', disposeIndex)
}

export function meshIndex(geometry: BufferGeometry) {
  let entry = trees.get(geometry)
  if (!entry || !current(geometry, entry)) {
    const position = geometry.attributes.position
    const index = geometry.index
    const asyncBuild =
      typeof Worker !== 'undefined' &&
      (index?.count ?? position.count) >= WORKER_TRIANGLES * 3
    if (entry && asyncBuild) {
      if (geometry.boundingSphere) geometry.computeBoundingSphere()
      if (geometry.boundingBox) geometry.computeBoundingBox()
    }
    entry = {
      position,
      positionVersion:
        'data' in position ? position.data.version : position.version,
      index,
      indexVersion: index?.version,
    }
    trees.set(geometry, entry)
    geometry.addEventListener('dispose', disposeIndex)
    if (asyncBuild) {
      entry.pending = enqueue(geometry, entry)
    }
  }
  if (!entry.pending && !entry.tree) {
    // 共享几何体需保留原索引顺序和拾取面编号。
    const options = {indirect: true, setBoundingBox: false}
    entry.tree = new MeshBVH(geometry, options)
  }
  return entry
}

export function hasMeshIndex(geometry: BufferGeometry) {
  return trees.has(geometry)
}
