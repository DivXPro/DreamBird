import type {BufferGeometry} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import type {SerializedBVH} from 'three-mesh-bvh'
import {backing} from './readonly'
import {installTree} from './cache'
import {check, SpatialError} from './types'
import type {Budget} from './types'
let active = 0
export async function buildInWorker(
  geometry: BufferGeometry,
  factory: () => Worker,
  {signal, timeoutMs = 30000}: Budget,
) {
  check(active < 4, 'BUDGET_EXCEEDED', '并发 Worker 数量超限')
  check(!signal?.aborted, 'ABORTED', '索引构建已取消')
  const {start, count} = geometry.drawRange
  const raw = backing(geometry)
  const length = (raw.index ?? raw.attributes.position).count
  const end = Math.min(start + count, length)
  const worker = factory()
  active++
  let abort: () => void = () => undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const data = await new Promise<SerializedBVH>((resolve, reject) => {
      abort = () => reject(new SpatialError('ABORTED', '索引构建已取消'))
      signal?.addEventListener('abort', abort, {once: true})
      if (signal?.aborted) {
        abort()
        return
      }
      timer = setTimeout(
        () => reject(new SpatialError('BUDGET_EXCEEDED', '索引构建超时')),
        timeoutMs,
      )
      worker.onmessage = (event) => resolve(event.data)
      worker.onmessageerror = worker.onerror = () =>
        reject(new SpatialError('CAPABILITY_UNAVAILABLE', 'Worker 构建失败'))
      const position = raw.attributes.position.array.slice()
      const index = raw.index
        ? raw.index.array.slice(start, end)
        : start || end < length
          ? Uint32Array.from({length: end - start}, (_, i) => start + i)
          : undefined
      worker.postMessage(
        {position, index},
        index ? [position.buffer, index.buffer] : [position.buffer],
      )
    })
    check(!signal?.aborted, 'ABORTED', '索引构建已取消')
    if (start) {
      const indices = Reflect.get(data, 'indirectBuffer') as
        | Uint16Array
        | Uint32Array
      Reflect.set(
        data,
        'indirectBuffer',
        Uint32Array.from(indices, (i) => i + start / 3),
      )
    }
    installTree(
      geometry,
      MeshBVH.deserialize(data, backing(geometry), {setIndex: false}),
    )
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
    worker.terminate()
    active--
  }
}
