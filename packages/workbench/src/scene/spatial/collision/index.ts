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
  const exclude = new Set(options.exclude)
  const include = options.include ? new Set(options.include) : undefined
  const whitelist = new Set(options.whitelist?.map(([a, b]) => key(a, b)))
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
      !exclude.has(object.id) &&
      (explicit || !include || include.has(object.id))
    )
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
        whitelist.has(key(a.id, b.id)) ||
        (sourceId !== undefined &&
          sourceId !== a.id &&
          whitelist.has(key(sourceId, b.id)))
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
}

export function createCollisionDetector(index: SpatialIndex) {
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
          if (result) results.push(result)
        },
      )
    }
    return results.sort((a, b) => compareId(a.a, b.a) || compareId(a.b, b.b))
  }

  function selected(id: string): ScanSource {
    return {id, objects: [index.get(id)]}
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
      const result = evaluate.check(index.get(a), index.get(b))
      if (result) results.push(result)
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
      const result = collideMeshes(index.get(a), index.get(b), options)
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
    checkCollision: (a: string, b: string, options?: PairOptions) =>
      collideMeshes(index.get(a), index.get(b), options),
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
