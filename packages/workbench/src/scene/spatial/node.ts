import {createRequire} from 'node:module'
import {Worker} from 'node:worker_threads'
import type {BufferGeometry} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import type {SerializedBVH} from 'three-mesh-bvh'
import {installTree, indexed} from './cache'
import {backing} from './readonly'
import {buildSpatialIndex} from './spatialIndex'
import type {SpatialWorkerPool} from './spatialIndex'
import {check, SpatialError, budget} from './types'
import type {Budget, SpatialSnapshot} from './types'

const program = `
const {parentPort,workerData}=require('node:worker_threads')
const {BufferGeometry,BufferAttribute}=require(workerData.three)
const {MeshBVH}=require(workerData.bvh)
parentPort.on('message',({position,index,start,count})=>{
  const g=new BufferGeometry()
  g.setAttribute('position',new BufferAttribute(position,3))
  if(index)g.setIndex(new BufferAttribute(index,1))
  g.setDrawRange(start,count)
  const tree=new MeshBVH(g,{indirect:true,setBoundingBox:false})
  const {roots,indirectBuffer}=MeshBVH.serialize(tree,{cloneBuffers:false})
  parentPort.postMessage({roots,indirectBuffer},[...roots,indirectBuffer.buffer])
})
`
type Job = {
  geometry: BufferGeometry
  finish: (error?: Error) => void
  slot?: Slot
}
type Slot = {worker: Worker; job?: Job}
export function createNodeSpatialPool(concurrency = 2, maxQueue = 32) {
  check(
    Number.isSafeInteger(concurrency) &&
      concurrency >= 1 &&
      concurrency <= 4 &&
      Number.isSafeInteger(maxQueue) &&
      maxQueue > 0 &&
      maxQueue <= 1024,
    'INVALID_INPUT',
    '线程池容量无效',
  )
  const load = createRequire(
    typeof __filename === 'string' ? __filename : import.meta.url,
  )
  const workerData = {
    three: load.resolve('three'),
    bvh: load.resolve('three-mesh-bvh'),
  }
  const slots = new Set<Slot>(),
    queue: Job[] = [],
    stopping = new Set<Promise<number>>()
  let disposed = false,
    started = 0,
    completed = 0
  function retire(slot: Slot) {
    if (!slots.delete(slot)) return
    const stopped = slot.worker.terminate()
    stopping.add(stopped)
    void stopped.then(() => {
      stopping.delete(stopped)
      pump()
    })
  }
  function spawn() {
    const worker = new Worker(program, {eval: true, workerData, execArgv: []})
    const slot: Slot = {worker}
    slots.add(slot)
    started++
    worker.on('message', (data: SerializedBVH) => {
      const job = slot.job
      if (!job || !slots.has(slot)) return
      try {
        installTree(
          job.geometry,
          MeshBVH.deserialize(data, backing(job.geometry), {setIndex: false}),
        )
        completed++
        job.finish()
      } catch {
        job.finish(new SpatialError('INVALID_GEOMETRY', 'BVH 反序列化失败'))
      }
    })
    const failed = () => {
      if (!slots.has(slot)) return
      retire(slot)
      slot.job?.finish(
        new SpatialError('CAPABILITY_UNAVAILABLE', 'Node 建树线程退出'),
      )
    }
    worker.on('error', failed)
    worker.on('exit', failed)
    return slot
  }
  function pump() {
    while (!disposed && queue.length) {
      let slot = [...slots].find((s) => !s.job)
      if (!slot && slots.size + stopping.size >= concurrency) return
      const job = queue.shift()!
      try {
        slot ??= spawn()
        slot.job = job
        job.slot = slot
        const g = backing(job.geometry)
        const position = g.attributes.position.array.slice(),
          index = g.index?.array.slice()
        slot.worker.postMessage(
          {position, index, ...g.drawRange},
          index ? [position.buffer, index.buffer] : [position.buffer],
        )
      } catch {
        job.finish(
          new SpatialError(
            'CAPABILITY_UNAVAILABLE',
            'Node Worker 启动或传输失败',
          ),
        )
      }
    }
  }
  const pool: SpatialWorkerPool = {
    concurrency,
    async buildGeometry(geometry, options) {
      check(!disposed, 'DISPOSED', '线程池已释放')
      budget(options)(0)
      if (indexed(geometry)) return
      check(queue.length < maxQueue, 'BUDGET_EXCEEDED', '建树等待队列已满')
      await new Promise<void>((resolve, reject) => {
        let settled = false
        const abort = () =>
          job.finish(new SpatialError('ABORTED', '建树已取消'))
        const timer = setTimeout(
          () => job.finish(new SpatialError('BUDGET_EXCEEDED', '建树超时')),
          options.timeoutMs ?? 30000,
        )
        const job: Job = {
          geometry,
          finish(error) {
            if (settled) return
            settled = true
            clearTimeout(timer)
            options.signal?.removeEventListener('abort', abort)
            if (job.slot) {
              job.slot.job = undefined
              if (error) retire(job.slot)
            } else {
              const i = queue.indexOf(job)
              if (i >= 0) queue.splice(i, 1)
            }
            if (error) reject(error)
            else resolve()
            pump()
          },
        }
        queue.push(job)
        options.signal?.addEventListener('abort', abort, {once: true})
        if (options.signal?.aborted) abort()
        else pump()
      })
    },
  }
  return {
    async buildIndex(snapshot: SpatialSnapshot, options: Budget = {}) {
      check(!disposed, 'DISPOSED', '线程池已释放')
      return buildSpatialIndex(snapshot, {...options, pool})
    },
    stats: () => ({
      concurrency,
      started,
      completed,
      workers: slots.size,
      running: [...slots].filter((s) => s.job).length,
      queued: queue.length,
      stopping: stopping.size,
      disposed,
    }),
    async dispose() {
      disposed = true
      const error = new SpatialError('DISPOSED', '线程池已释放')
      for (const job of [...queue]) job.finish(error)
      for (const slot of [...slots]) {
        slot.job?.finish(error)
        retire(slot)
      }
      await Promise.all([...stopping])
    },
  }
}
