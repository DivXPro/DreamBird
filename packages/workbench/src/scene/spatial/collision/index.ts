import type {PairOptions} from './mesh'
export type {PairOptions} from './mesh'
import type {Matrix4} from 'three'
import {moved, validMatrix} from '../geometry'
import {
  budget,
  chargeCandidates,
  check,
  scopedBudget,
  SpatialError,
} from '../types'
import type {Budget, SpatialIndex, SpatialObject} from '../types'
import {
  createSpatialTargetResolver,
  matchesTargetId,
  matchesTargetSet,
} from '../targets'
import type {SpatialTarget} from '../targets'
import {collideMeshPair, collideMeshes} from './mesh'
import {tolerance, unknown} from './result'
import type {CollisionResult} from './result'

export {collide, collidePrimitiveMesh, collidePrimitives} from './primitive'
export {containsMeshPoint} from './solid'
export {classifyMeshTopology} from './topology'
export type {MeshTopology} from './topology'
export {collideMeshes}
export type {CollisionPrimitive} from './primitive'
export type {CollisionReason, CollisionResult, CollisionState} from './result'

export type CollisionPair = readonly [string, string]

const defaultMaxPairs = 100000

export interface CollisionOptions extends Budget {
  exclude?: readonly string[]
  include?: readonly string[]
  whitelist?: readonly CollisionPair[]
  includeHidden?: boolean
  maxPairs?: number
}

export interface ClearanceOptions extends CollisionOptions {
  clearance?: number
}

function key(a: string, b: string) {
  return JSON.stringify(a < b ? [a, b] : [b, a])
}

function validateClearance(clearance: number) {
  check(
    Number.isFinite(clearance) && clearance >= 0,
    'INVALID_INPUT',
    '净空须为非负有限数',
  )
}

function conflict(result: CollisionResult, clearance: number) {
  return (
    result.state === 'UNKNOWN' ||
    result.state === 'INTERSECTING' ||
    result.state === 'CONTAINED' ||
    result.distance < clearance
  )
}

function evaluator(options: CollisionOptions) {
  const exclude = options.exclude ? new Set(options.exclude) : undefined
  const include = options.include ? new Set(options.include) : undefined
  const whitelist = options.whitelist ?? []
  const exactWhitelist = new Set(whitelist.map(([a, b]) => key(a, b)))
  const limit = options.maxPairs ?? defaultMaxPairs
  check(
    Number.isSafeInteger(limit) && limit >= 0,
    'INVALID_INPUT',
    '对象对预算无效',
  )
  check(!options.signal?.aborted, 'ABORTED', '计算已取消')
  let context: Budget | undefined
  try {
    context = scopedBudget(options)
  } catch (error) {
    if (!(error instanceof SpatialError && error.code === 'BUDGET_EXCEEDED'))
      throw error
  }
  const tick = budget(context ?? options)
  let remaining = limit
  let exhausted = false
  function eligible(object: SpatialObject, explicit = false) {
    return (
      (options.includeHidden || object.visible) &&
      !(exclude && matchesTargetSet(object, exclude)) &&
      (explicit || !include || matchesTargetSet(object, include))
    )
  }
  function whitelisted(a: SpatialObject, b: SpatialObject) {
    if (exactWhitelist.has(key(a.id, b.id))) return true
    for (const [first, second] of whitelist) {
      if (
        (matchesTargetId(a, first) && matchesTargetId(b, second)) ||
        (matchesTargetId(a, second) && matchesTargetId(b, first))
      )
        return true
    }
    return false
  }
  return {
    eligible,
    get exhausted() {
      return exhausted
    },
    check(a: SpatialObject, b: SpatialObject, sourceId?: string) {
      if (
        exhausted ||
        a.id === b.id ||
        !eligible(a, sourceId !== undefined) ||
        !eligible(b) ||
        whitelisted(a, b)
      )
        return
      check(!options.signal?.aborted, 'ABORTED', '计算已取消')
      try {
        check(context && remaining-- > 0, 'BUDGET_EXCEEDED', '对象对预算已用完')
        chargeCandidates(context, 1)
        const result = collideMeshPair(a, b, tick, context)
        exhausted = result.reason === 'BUDGET_EXCEEDED'
        return result
      } catch (error) {
        if (
          !(error instanceof SpatialError && error.code === 'BUDGET_EXCEEDED')
        )
          throw error
        exhausted = true
        return unknown(a.id, b.id, 'BUDGET_EXCEEDED')
      }
    },
  }
}

function compareId(a: string, b: string) {
  return a < b ? -1 : Number(a > b)
}

type ScanSource = {
  id: string
  objects: readonly SpatialObject[]
  relocated?: boolean
  composite?: boolean
}

type PreferredCollision = {
  result: CollisionResult
  a: SpatialObject
  b: SpatialObject
}

function stateRank(state: CollisionResult['state']) {
  return state === 'INTERSECTING'
    ? 4
    : state === 'CONTAINED'
      ? 3
      : state === 'TOUCHING'
        ? 2
        : state === 'UNKNOWN'
          ? 1
          : 0
}

function betterCollision(candidate: CollisionResult, current: CollisionResult) {
  const rank = stateRank(candidate.state)
  const prior = stateRank(current.state)
  if (rank !== prior) return rank > prior
  if (candidate.state === 'SEPARATED')
    return candidate.distance < current.distance
  if (candidate.state === 'UNKNOWN') return false
  const depth = candidate.depth ?? 0
  const priorDepth = current.depth ?? 0
  if (depth !== priorDepth) return depth > priorDepth
  return candidate.precision === 'exact' && current.precision !== 'exact'
}

function remapCollision(
  result: CollisionResult,
  first: SpatialTarget,
  second: SpatialTarget,
  a: SpatialObject,
  b: SpatialObject,
): CollisionResult {
  const renameA = first.composite
  const renameB = second.composite
  if (!renameA && !renameB) return result
  return {
    ...result,
    a: renameA ? first.id : result.a,
    b: renameB ? second.id : result.b,
    ...(renameA ? {memberA: a.id} : {}),
    ...(renameB ? {memberB: b.id} : {}),
  }
}

export function createCollisionDetector(index: SpatialIndex) {
  const resolveTarget = createSpatialTargetResolver(index).resolve

  function aggregate(
    first: SpatialTarget,
    second: SpatialTarget,
    options: PairOptions,
  ): PreferredCollision {
    const scoped = scopedBudget(options)
    let best: PreferredCollision | undefined
    for (const left of first.objects)
      for (const right of second.objects) {
        const result = collideMeshes(left, right, scoped)
        if (!best || betterCollision(result, best.result))
          best = {result, a: left, b: right}
        if (result.reason === 'BUDGET_EXCEEDED') return best!
      }
    check(best, 'INVALID_GEOMETRY', '对象对没有可查询的几何')
    return best!
  }

  function scan(
    options: CollisionOptions,
    clearance: number,
    source?: ScanSource,
  ): CollisionResult[] {
    const evaluate = evaluator(options)
    const results: CollisionResult[] = []
    const objects = [...(source?.objects ?? index.objects)].sort((a, b) =>
      compareId(a.id, b.id),
    )
    const relocated = source?.relocated
      ? new Set(source.objects.map((object) => object.id))
      : undefined
    for (const a of objects) {
      if (evaluate.exhausted) break
      if (!evaluate.eligible(a, source !== undefined)) continue
      const margin = Math.max(clearance, tolerance(a.bounds, a.bounds))
      const region = a.bounds.clone().expandByScalar(margin)
      index.visit(
        (bounds) => !evaluate.exhausted && region.intersectsBox(bounds),
        (b) => {
          if (relocated?.has(b.id) || (!source && b.id <= a.id)) return
          const result = evaluate.check(a, b, source?.id)
          if (result)
            results.push(
              source?.composite && result.a !== source.id
                ? {...result, a: source.id, memberA: result.a}
                : result,
            )
        },
      )
    }
    return results.sort(
      (a, b) =>
        compareId(a.a, b.a) ||
        compareId(a.b, b.b) ||
        compareId(a.memberA ?? '', b.memberA ?? '') ||
        compareId(a.memberB ?? '', b.memberB ?? ''),
    )
  }

  function selected(id: string): ScanSource {
    const target = resolveTarget(id)
    return {
      id,
      objects: target.objects,
      relocated: true,
      composite: target.composite,
    }
  }

  function checkCollisions(options?: CollisionOptions): CollisionResult[]
  function checkCollisions(
    pairs: readonly CollisionPair[],
    options?: CollisionOptions,
  ): CollisionResult[]
  function checkCollisions(
    pairsOrOptions: readonly CollisionPair[] | CollisionOptions = {},
    options: CollisionOptions = {},
  ): CollisionResult[] {
    if (!Array.isArray(pairsOrOptions))
      return scan(pairsOrOptions as CollisionOptions, 0)
    const evaluate = evaluator(options)
    const results: CollisionResult[] = []
    for (const [a, b] of pairsOrOptions as readonly CollisionPair[]) {
      const first = resolveTarget(a)
      const second = resolveTarget(b)
      if (first.direct && second.direct) {
        const result = evaluate.check(first.direct, second.direct)
        if (result) results.push(result)
      } else {
        let best: PreferredCollision | undefined
        for (const left of first.objects) {
          for (const right of second.objects) {
            const result = evaluate.check(left, right)
            if (result && (!best || betterCollision(result, best.result)))
              best = {result, a: left, b: right}
            if (evaluate.exhausted) break
          }
          if (evaluate.exhausted) break
        }
        if (best)
          results.push(
            remapCollision(best.result, first, second, best.a, best.b),
          )
      }
      if (evaluate.exhausted) break
    }
    return results
  }

  function findOverlaps(options?: CollisionOptions): CollisionResult[]
  function findOverlaps(
    id: string,
    options?: CollisionOptions,
  ): CollisionResult[]
  function findOverlaps(
    source: string | CollisionOptions = {},
    options: CollisionOptions = {},
  ) {
    const results =
      typeof source === 'string'
        ? scan(options, 0, selected(source))
        : scan(source, 0)
    return results.filter((result) => result.state !== 'SEPARATED')
  }

  function findIntersections(options?: CollisionOptions): CollisionResult[]
  function findIntersections(
    id: string,
    options?: CollisionOptions,
  ): CollisionResult[]
  function findIntersections(
    source: string | CollisionOptions = {},
    options: CollisionOptions = {},
  ) {
    const results =
      typeof source === 'string'
        ? findOverlaps(source, options)
        : findOverlaps(source)
    return results.filter((result) => conflict(result, 0))
  }

  function checkClearance(
    a: string,
    b: string,
    clearance: number,
    options?: Budget,
  ): CollisionResult[]
  function checkClearance(
    id: string,
    clearance: number,
    options?: CollisionOptions,
  ): CollisionResult[]
  function checkClearance(
    clearance: number,
    options?: CollisionOptions,
  ): CollisionResult[]
  function checkClearance(
    a: string | number,
    b: string | number | CollisionOptions = {},
    value: number | CollisionOptions = {},
    options: Budget = {},
  ): CollisionResult[] {
    if (typeof a === 'string' && typeof b === 'string') {
      check(typeof value === 'number', 'INVALID_INPUT', '缺少净空值')
      validateClearance(value)
      const first = resolveTarget(a)
      const second = resolveTarget(b)
      let result: CollisionResult
      if (first.direct && second.direct)
        result = collideMeshes(first.direct, second.direct, options)
      else {
        const best = aggregate(first, second, options)
        result = remapCollision(best.result, first, second, best.a, best.b)
      }
      return conflict(result, value) ? [result] : []
    }
    if (typeof a === 'string' && typeof b === 'number') {
      validateClearance(b)
      return scan(value as CollisionOptions, b, selected(a)).filter((result) =>
        conflict(result, b),
      )
    }
    check(
      typeof a === 'number' && typeof b === 'object',
      'INVALID_INPUT',
      '净空参数无效',
    )
    validateClearance(a)
    return scan(b, a).filter((result) => conflict(result, a))
  }

  return {
    checkCollision: (a: string, b: string, options?: PairOptions) => {
      const first = resolveTarget(a)
      const second = resolveTarget(b)
      if (first.direct && second.direct)
        return collideMeshes(first.direct, second.direct, options)
      const best = aggregate(first, second, options ?? {})
      return remapCollision(best.result, first, second, best.a, best.b)
    },
    checkCollisions,
    findOverlaps,
    findIntersections,
    checkClearance,
    validateTransform(
      id: string,
      world: Matrix4,
      options: ClearanceOptions = {},
    ) {
      const clearance = options.clearance ?? 0
      validateClearance(clearance)
      validMatrix(world)
      const node = index.nodes.find((candidate) => candidate.id === id)
      if (!node) {
        return scan(options, clearance, {
          id,
          objects: [moved(index.get(id), world)],
          relocated: true,
        }).filter((result) => conflict(result, clearance))
      }

      const fixedWorld = new Set(
        index.nodes
          .filter((candidate) => candidate.matrixWorldAutoUpdate === false)
          .map((candidate) => candidate.id),
      )
      const delta = world.clone().multiply(node.world.clone().invert())
      const objects = index.objects
        .filter((object) => {
          if (object.id === id) return true
          const root = object.ancestors.indexOf(id)
          return (
            root >= 0 &&
            !fixedWorld.has(object.id) &&
            !object.ancestors
              .slice(root + 1)
              .some((parent) => fixedWorld.has(parent))
          )
        })
        .map((object) =>
          moved(
            object,
            object.id === id ? world : delta.clone().multiply(object.world),
          ),
        )
      return scan(options, clearance, {id, objects, relocated: true}).filter(
        (result) => conflict(result, clearance),
      )
    },
  }
}
