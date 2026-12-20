import {Box3} from 'three'
import {
  check,
  SpatialError,
  budget,
  scopedBudget,
  chargeBytes,
  remainingMs,
} from './types'
import type {
  SpatialIndex,
  SpatialSnapshot,
  SpatialObject,
  Budget,
} from './types'
import {indexed, geometryBytes, releaseBvhBuffers} from './cache'
import {vector} from './geometry'
import {rayVisitors} from './rayVisitor'
import type {RayLimit} from './rayVisitor'
function nodeBox(box: Box3) {
  Object.freeze(box.min)
  Object.freeze(box.max)
  return Object.freeze(box)
}
type Node = {
  box: Box3
  children?: [Node, Node]
  item?: SpatialObject
  parent?: Node
}
function rayHitsBox(
  box: Box3,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  ix: number,
  iy: number,
  iz: number,
  max: number,
) {
  const {min: a, max: b} = box
  let lo = 0,
    hi = max
  if (dx === 0) {
    if (ox < a.x || ox > b.x) return false
  } else {
    lo = Math.max(lo, ((ix < 0 ? b : a).x - ox) * ix)
    hi = Math.min(hi, ((ix < 0 ? a : b).x - ox) * ix)
    if (hi < lo) return false
  }
  if (dy === 0) {
    if (oy < a.y || oy > b.y) return false
  } else {
    lo = Math.max(lo, ((iy < 0 ? b : a).y - oy) * iy)
    hi = Math.min(hi, ((iy < 0 ? a : b).y - oy) * iy)
    if (hi < lo) return false
  }
  if (dz === 0) return oz >= a.z && oz <= b.z
  return (
    Math.max(lo, ((iz < 0 ? b : a).z - oz) * iz) <=
    Math.min(hi, ((iz < 0 ? a : b).z - oz) * iz)
  )
}
function walkRay(
  node: Node,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  ix: number,
  iy: number,
  iz: number,
  limit: RayLimit,
  hit: (object: SpatialObject) => void,
) {
  if (!rayHitsBox(node.box, ox, oy, oz, dx, dy, dz, ix, iy, iz, limit.max))
    return
  if (node.item) {
    hit(node.item)
    return
  }
  if (!node.children) return
  const [a, b] = node.children
  walkRay(a, ox, oy, oz, dx, dy, dz, ix, iy, iz, limit, hit)
  walkRay(b, ox, oy, oz, dx, dy, dz, ix, iy, iz, limit, hit)
}
function walkNode(
  node: Node,
  test: (box: Box3) => boolean,
  hit: (o: SpatialObject) => void,
  order?: (box: Box3) => number,
) {
  if (!test(node.box)) return
  if (node.item) hit(node.item)
  if (!node.children) return
  const [a, b] = node.children
  if (!order) {
    walkNode(a, test, hit)
    walkNode(b, test, hit)
    return
  }
  const reverse = order(b.box) < order(a.box)
  walkNode(reverse ? b : a, test, hit, order)
  walkNode(reverse ? a : b, test, hit, order)
}
export function createSpatialIndex(snapshot: SpatialSnapshot): SpatialIndex {
  let live = true
  const leaves = new Map<string, Node>()
  function build(items: SpatialObject[], parent?: Node): Node {
    const box = new Box3()
    for (const o of items) box.union(o.bounds)
    const node: Node = {box: nodeBox(box), parent}
    if (items.length === 1) {
      node.item = items[0]
      leaves.set(items[0].id, node)
    } else if (items.length > 1) {
      const size = box.max.clone().sub(box.min)
      const k =
        size.x >= size.y && size.x >= size.z
          ? 'x'
          : size.y >= size.z
            ? 'y'
            : 'z'
      items.sort(
        (a, b) =>
          a.bounds.min[k] + a.bounds.max[k] - b.bounds.min[k] - b.bounds.max[k],
      )
      const mid = items.length >> 1
      node.children = [
        build(items.slice(0, mid), node),
        build(items.slice(mid), node),
      ]
    }
    return node
  }
  let root = build([...snapshot.objects])
  function active() {
    check(live, 'DISPOSED', '空间索引已释放')
  }
  function visit(
    test: (box: Box3) => boolean,
    hit: (o: SpatialObject) => void,
    order?: (box: Box3) => number,
  ) {
    active()
    if (leaves.size) walkNode(root, test, hit, order)
  }
  const api: SpatialIndex = {
    get nodes() {
      active()
      return snapshot.nodes
    },
    get objects() {
      active()
      return snapshot.objects
    },
    get sceneId() {
      active()
      return snapshot.sceneId
    },
    get sceneVersion() {
      active()
      return snapshot.sceneVersion
    },
    get time() {
      active()
      return snapshot.time
    },
    get issues() {
      active()
      return snapshot.issues
    },
    get(id) {
      active()
      const obj = leaves.get(id)?.item
      if (!obj) throw new SpatialError('OBJECT_NOT_FOUND', id, id)
      return obj
    },
    visit,
    search(box) {
      vector(box.min)
      vector(box.max)
      check(!box.isEmpty(), 'INVALID_INPUT', '搜索范围为空')
      const results: SpatialObject[] = []
      visit(
        (b) => b.intersectsBox(box),
        (o) => results.push(o),
      )
      return results.sort((a, b) => (a.id < b.id ? -1 : 1))
    },
    update(next) {
      active()
      if (
        next.objects.length !== leaves.size ||
        next.objects.some((o) => !leaves.has(o.id))
      ) {
        leaves.clear()
        root = build([...next.objects])
      } else {
        const dirty = new Set<Node>()
        for (const o of next.objects) {
          const leaf = leaves.get(o.id)!
          if (leaf.item === o) continue
          leaf.item = o
          if (leaf.box.equals(o.bounds)) continue
          leaf.box = o.bounds
          for (let n = leaf.parent; n && !dirty.has(n); n = n.parent)
            dirty.add(n)
        }
        function refit(node: Node) {
          if (!node.children || !dirty.has(node)) return
          const [a, b] = node.children
          refit(a)
          refit(b)
          node.box = nodeBox(a.box.clone().union(b.box))
        }
        refit(root)
      }
      snapshot = next
    },
    dispose() {
      live = false
      leaves.clear()
      root = {box: new Box3()}
      snapshot = {nodes: [], objects: [], sceneVersion: '', time: 0, issues: []}
      releaseBvhBuffers()
    },
  }
  rayVisitors.set(api, (origin, direction, limit, hit) => {
    active()
    if (!leaves.size) return
    const {x: ox, y: oy, z: oz} = origin
    const {x: dx, y: dy, z: dz} = direction
    const ix = 1 / dx,
      iy = 1 / dy,
      iz = 1 / dz
    walkRay(root, ox, oy, oz, dx, dy, dz, ix, iy, iz, limit, hit)
  })
  return api
}
export interface SpatialWorkerPool {
  readonly concurrency: number
  buildGeometry(
    geometry: SpatialObject['geometry'],
    options: Budget,
  ): Promise<void>
}
export async function buildSpatialIndex(
  snapshot: SpatialSnapshot,
  options: Budget & {worker?: () => Worker; pool?: SpatialWorkerPool} = {},
) {
  const scope = scopedBudget(options),
    tick = budget(scope)
  const {pool, worker} = options
  check(!(worker && pool), 'INVALID_INPUT', '不能同时指定两种 Worker')
  const concurrency = pool?.concurrency ?? 1
  check(
    Number.isSafeInteger(concurrency) && concurrency >= 1 && concurrency <= 4,
    'INVALID_INPUT',
    'Worker 并发数无效',
  )
  const seen = new Set<SpatialObject['geometry']>()
  const work: SpatialObject[] = []
  for (const obj of snapshot.objects) {
    const g = obj.geometry
    if (seen.has(g) || indexed(g)) continue
    seen.add(g)
    const count = (g.index ?? g.attributes.position).count / 3
    tick(count)
    chargeBytes(scope, count * 68 + (worker || pool ? geometryBytes(g) : 0))
    work.push(obj)
  }
  let cursor = 0
  const cancellation = new AbortController()
  const cancel = () => cancellation.abort()
  scope.signal?.addEventListener('abort', cancel, {once: true})
  async function run() {
    while (cursor < work.length) {
      const obj = work[cursor++]
      tick(0)
      check(!cancellation.signal.aborted, 'ABORTED', '建树已取消')
      if (pool || worker) {
        const task = {
          signal: cancellation.signal,
          timeoutMs: remainingMs(scope),
        }
        if (pool) await pool.buildGeometry(obj.geometry, task)
        else {
          const {buildInWorker} = await import('./worker')
          await buildInWorker(obj.geometry, worker!, {
            ...task,
            timeoutMs: remainingMs(scope),
          })
        }
      } else {
        await new Promise((resolve) => setTimeout(resolve, 0))
        tick(0)
        void obj.bvh
      }
    }
  }
  try {
    await Promise.all(
      Array.from({length: Math.min(concurrency, work.length)}, run),
    )
    tick(0)
    const result = createSpatialIndex(snapshot)
    tick(0)
    return result
  } catch (e) {
    cancel()
    throw e
  } finally {
    scope.signal?.removeEventListener('abort', cancel)
  }
}
