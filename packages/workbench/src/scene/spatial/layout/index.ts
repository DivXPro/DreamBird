import type {Box3} from 'three'
import {BoxGeometry, Matrix4, Mesh, Vector3} from 'three'
import {createSpatialSnapshot, dependencies} from '../snapshot'
import {createSpatialIndex} from '../spatialIndex'
import {collideMeshPair} from '../collision/mesh'
import {tolerance} from '../collision/result'
import {createPlacementSolver} from '../placement'
import {localTRS} from '../placement/transforms'
import {exactBounds} from '../placement/contact'
import {
  combinedBounds,
  nodeOwnsGeometry,
  placementSubjects,
  relocate,
} from '../placement/subject'
import type {PlacementSubject} from '../placement/subject'
import {supports} from '../placement/surfaces'
import {boxDistance, vector} from '../geometry'
import {
  budget,
  chargeBytes,
  chargeCandidates,
  check,
  scopedBudget,
  SpatialError,
} from '../types'
import type {Budget, SpatialIndex, SpatialObject} from '../types'

export interface SearchOptions extends Budget {
  region: Box3
  supportId?: string
  exclude?: readonly string[]
  clearance?: number
  rotations?: readonly number[]
  step?: number
  maxCandidates?: number
  limit?: number
  reserved?: readonly Box3[]
  mode?: 'grid' | 'wall' | 'circle'
  center?: Vector3
  radius?: number
}
export type SearchStatus =
  | 'FOUND'
  | 'NO_SOLUTION'
  | 'BUDGET_EXCEEDED'
  | 'INVALID_INPUT'
  | 'UNKNOWN'
export interface LayoutCandidate {
  objectId: string
  world: Matrix4
  localTRS?: ReturnType<typeof localTRS>
  bounds: Box3
  supportId?: string
  supportIds?: readonly string[]
  clearance: number
}
function validRegion(region: Box3) {
  vector(region.min)
  vector(region.max)
  check(!region.isEmpty(), 'INVALID_INPUT', '区域为空')
}
function lattice(options: SearchOptions) {
  const {
    region,
    step = 0.25,
    clearance = 0,
    rotations = [0],
    maxCandidates = 1000,
    limit = 1,
    reserved = [],
    radius,
  } = options
  validRegion(region)
  check(
    !options.mode || ['grid', 'circle', 'wall'].includes(options.mode),
    'INVALID_INPUT',
    '未知布局模式',
  )
  check(reserved.length <= 10000, 'BUDGET_EXCEEDED', '保留区域过多')
  reserved.forEach(validRegion)
  if (options.center) vector(options.center)
  check(
    Number.isFinite(step) &&
      step > 0 &&
      Number.isFinite(clearance) &&
      clearance >= 0 &&
      rotations.length > 0 &&
      rotations.length <= 360 &&
      rotations.every(Number.isFinite) &&
      Number.isSafeInteger(maxCandidates) &&
      maxCandidates > 0 &&
      maxCandidates <= 100000 &&
      Number.isSafeInteger(limit) &&
      limit > 0 &&
      limit <= 10000 &&
      (radius === undefined || (Number.isFinite(radius) && radius > 0)),
    'INVALID_INPUT',
    '搜索参数无效',
  )
  return {region, step, clearance, rotations, maxCandidates, limit, reserved}
}
function* locations(options: SearchOptions, span: Vector3) {
  const {region, step} = lattice(options)
  const lo = region.min.clone().addScaledVector(span, 0.5)
  const hi = region.max.clone().addScaledVector(span, -0.5)
  if (lo.x > hi.x + 1e-8 || lo.z > hi.z + 1e-8) return
  const center = options.center ?? region.getCenter(new Vector3())
  if (options.mode === 'circle') {
    const r = options.radius ?? Math.min(hi.x - lo.x, hi.z - lo.z) / 2
    const n = Math.max(1, Math.ceil((2 * Math.PI * r) / step))
    for (let i = 0; i < n; i++) {
      const angle = (i * 2 * Math.PI) / n
      yield [center.x + r * Math.cos(angle), center.z + r * Math.sin(angle)]
    }
    return
  }
  const nx = Math.ceil(Math.max(0, hi.x - lo.x) / step),
    nz = Math.ceil(Math.max(0, hi.z - lo.z) / step)
  for (let iz = 0; iz <= nz; iz++) {
    const z = Math.min(hi.z, lo.z + iz * step)
    if (options.mode === 'wall' && iz > 0 && iz < nz) {
      yield [lo.x, z]
      yield [hi.x, z]
      continue
    }
    for (let ix = 0; ix <= nx; ix++) yield [Math.min(hi.x, lo.x + ix * step), z]
  }
}
function verify(
  candidate: SpatialObject,
  others: readonly SpatialObject[],
  gap: number,
  tick: ReturnType<typeof budget>,
  support: ReadonlySet<string>,
) {
  let unknown = false
  for (const other of others) {
    if (other.id === candidate.id) continue
    tick(0)
    const min = support.has(other.id) ? 0 : gap
    const margin = tolerance(candidate.bounds, other.bounds)
    if (boxDistance(candidate.bounds, other.bounds) > min + margin) continue
    const result = collideMeshPair(candidate, other, tick)
    if (result.reason === 'BUDGET_EXCEEDED') return 'BUDGET_EXCEEDED'
    if (result.state === 'UNKNOWN') {
      unknown = true
      continue
    }
    if (
      result.state === 'INTERSECTING' ||
      result.state === 'CONTAINED' ||
      (min > 0 && result.state === 'TOUCHING') ||
      result.distance + margin < min
    )
      return 'BLOCKED'
  }
  return unknown ? 'UNKNOWN' : 'OK'
}
export function createLayoutSolver(index: SpatialIndex) {
  function nearby(
    candidate: SpatialObject,
    gap: number,
    overrides: ReadonlyMap<string, SpatialObject>,
    excluded: ReadonlySet<string>,
    tick: ReturnType<typeof budget>,
  ) {
    const region = candidate.bounds.clone().expandByScalar(gap + 1e-8)
    const items: SpatialObject[] = []
    index.visit(
      (box) => {
        tick(0)
        return box.intersectsBox(region)
      },
      (item) => {
        if (item.visible && !excluded.has(item.id) && !overrides.has(item.id))
          items.push(item)
      },
    )
    for (const o of overrides.values()) {
      tick(0)
      if (o.bounds.intersectsBox(region)) items.push(o)
    }
    return items
  }
  function exclusions(
    options: SearchOptions,
    tick: ReturnType<typeof budget>,
  ): Set<string> {
    const result = new Set(options.exclude)
    if (!result.size) return result
    const roots = new Set(result)
    for (const object of index.objects) {
      tick(0)
      if (object.ancestors.some((id) => roots.has(id))) result.add(object.id)
    }
    return result
  }

  function search(
    input: string | Vector3,
    options: SearchOptions,
    overrides: ReadonlyMap<string, SpatialObject>,
    excluded: ReadonlySet<string>,
    sharedTick?: (cost: number) => void,
    refs = dependencies(index),
    group?: PlacementSubject,
  ) {
    const candidates: LayoutCandidate[] = []
    let tested = 0,
      unknown = false
    const result = (status: SearchStatus) => ({
      status,
      candidates,
      tested,
      dependencies: refs,
    })
    try {
      options = scopedBudget(options)
      const {region, clearance, rotations, maxCandidates, reserved, limit} =
        lattice(options)
      const tick = sharedTick ?? budget(options)
      tick(0)
      let subject: PlacementSubject
      if (typeof input === 'string')
        subject =
          group ?? placementSubjects(index, [input], false, tick).get(input)!
      else {
        check(
          vector(input)
            .toArray()
            .every((x) => x > 0),
          'INVALID_INPUT',
          '尺寸无效',
        )
        const mesh = new Mesh(new BoxGeometry(input.x, input.y, input.z))
        mesh.userData.spatialId = '__db01_probe__'
        check(
          !nodeOwnsGeometry(index, mesh.userData.spatialId),
          'INVALID_INPUT',
          '探测标识冲突',
        )
        const object = createSpatialSnapshot(mesh, options).objects[0]
        subject = {target: object, parts: [object]}
      }
      const excludedParts = new Set([...excluded, ...exclusions(options, tick)])
      const {target, parts} = subject
      chargeBytes(options, parts.length * 256)
      const moving = new Set(parts.map((o) => o.id))
      const supportId = options.supportId
      const support =
        supportId === undefined
          ? []
          : supports(index, {
              ...options,
              exclude: [...excludedParts],
            })
      check(
        supportId === undefined || support.length > 0,
        'INVALID_INPUT',
        '支撑对象被排除或隐藏',
      )
      check(
        support.every((part) => !moving.has(part.id)),
        'INVALID_INPUT',
        '对象不能支撑自身',
      )
      const acceptedSupports = new Set(support.map(({id}) => id))
      const supportTop = combinedBounds(support).max.y
      let solver: ReturnType<typeof createPlacementSolver> | undefined
      if (support.length) {
        const objects = [...parts, ...support]
        const nodeIds = new Set([target.id])
        for (const object of objects) {
          tick(0)
          nodeIds.add(object.id)
          for (const id of object.ancestors) nodeIds.add(id)
        }
        const nodes = index.nodes.filter(({id}) => {
          tick(0)
          return nodeIds.has(id)
        })
        chargeBytes(options, nodes.length * 128)
        solver = createPlacementSolver(
          createSpatialIndex({...index, objects, nodes}),
        )
      }
      const worldFrame = new Matrix4()
      const frames = rotations.map((angle) => {
        const rotation = new Matrix4().makeRotationY(angle)
        const world = rotation.multiply(target.world)
        const bounds = exactBounds(
          relocate(subject, world, tick),
          worldFrame,
          tick,
        )
        return {
          rotated: {bounds, world},
          positions: locations(options, bounds.getSize(new Vector3())),
        }
      })
      let pending = true
      while (pending) {
        pending = false
        for (const {rotated, positions} of frames) {
          const next = positions.next()
          if (next.done) continue
          pending = true
          if (tested === maxCandidates)
            return result(candidates.length ? 'FOUND' : 'BUDGET_EXCEEDED')
          tested++
          chargeCandidates(options, 1)
          tick(0)
          const [x, z] = next.value
          const center = rotated.bounds.getCenter(new Vector3())
          const y = support.length
            ? Math.max(region.max.y, supportTop) + 1
            : region.min.y
          const world = new Matrix4()
            .makeTranslation(
              x - center.x,
              y - rotated.bounds.min.y,
              z - center.z,
            )
            .multiply(rotated.world)
          const drop = solver?.dropToGround(target.id, {
            ...options,
            world,
            clearance: undefined,
            supportId,
          })
          if (drop && drop.status !== 'placed') {
            unknown ||= drop.collisions.some((c) => c.state === 'UNKNOWN')
            continue
          }
          const candidateWorld = drop?.world ?? world
          const proposed = relocate(subject, candidateWorld, tick)
          const bounds = exactBounds(proposed, worldFrame, tick)
          if (!region.clone().expandByScalar(1e-7).containsBox(bounds)) continue
          let blocked = false
          for (const part of proposed) {
            if (
              reserved.some((b) =>
                b.clone().expandByScalar(clearance).intersectsBox(part.bounds),
              )
            ) {
              blocked = true
              break
            }
            const state = verify(
              part,
              nearby(part, clearance, overrides, excludedParts, tick).filter(
                (o) => !moving.has(o.id),
              ),
              clearance,
              tick,
              acceptedSupports,
            )
            if (state === 'BUDGET_EXCEEDED') return result(state)
            unknown ||= state === 'UNKNOWN'
            if (state !== 'OK') {
              blocked = true
              break
            }
          }
          if (blocked) continue
          chargeBytes(options, 512)
          candidates.push({
            objectId: target.id,
            world: candidateWorld,
            localTRS: localTRS(target, candidateWorld),
            bounds,
            supportId: drop?.supportId,
            supportIds: drop?.supportIds,
            clearance,
          })
          if (candidates.length === limit) return result('FOUND')
        }
      }
      return result(
        candidates.length ? 'FOUND' : unknown ? 'UNKNOWN' : 'NO_SOLUTION',
      )
    } catch (error) {
      if (!(error instanceof SpatialError)) throw error
      if (error.code === 'BUDGET_EXCEEDED') return result('BUDGET_EXCEEDED')
      if (['INVALID_INPUT', 'OBJECT_NOT_FOUND'].includes(error.code))
        return result('INVALID_INPUT')
      throw error
    }
  }
  function findPlacementCandidates(
    input: string | Vector3,
    options: SearchOptions,
  ) {
    return search(input, options, new Map(), new Set(options.exclude))
  }
  function solveLayout(
    ids: readonly string[],
    options: SearchOptions & {fixed?: readonly string[]},
  ) {
    options = scopedBudget(options)
    const fixed = new Set(options.fixed)
    const tick = budget(options)
    tick(0)
    check(
      ids.length > 0 && ids.length <= 512 && new Set(ids).size === ids.length,
      'INVALID_INPUT',
      '布局对象过多、为空或重复',
    )
    lattice(options)
    const known = new Set([
      ...index.nodes.map(({id}) => id),
      ...index.objects.map(({id}) => id),
    ])
    for (const id of fixed)
      check(known.has(id), 'OBJECT_NOT_FOUND', '固定对象不存在')
    const movable = ids.filter((id) => !fixed.has(id))
    check(
      !ids.some((id) => options.exclude?.includes(id)),
      'INVALID_INPUT',
      '待排列或固定对象不能同时排除',
    )
    const nodes = new Map(index.nodes.map((node) => [node.id, node]))
    const partsById = new Map(index.objects.map((part) => [part.id, part]))
    const movingRoots = new Set(movable)
    function hasMovingParent(id: string) {
      let parent = nodes.get(id)?.parentId ?? partsById.get(id)?.parentId
      while (parent !== undefined) {
        tick(0)
        if (movingRoots.has(parent)) return true
        parent = nodes.get(parent)?.parentId
      }
      return false
    }
    for (const id of new Set([
      ...ids,
      ...fixed,
      ...(options.supportId === undefined ? [] : [options.supportId]),
    ])) {
      check(known.has(id), 'OBJECT_NOT_FOUND', '布局对象不存在')
      check(
        !hasMovingParent(id) &&
          (id !== options.supportId || !movingRoots.has(id)),
        'INVALID_INPUT',
        '支撑对象和关联层级需单独求解',
      )
    }
    const plans: LayoutCandidate[] = [],
      failures: {objectId: string; status: SearchStatus}[] = []
    const overrides = new Map<string, SpatialObject>()
    const refs = dependencies(index)
    const excluded = exclusions(options, tick)
    const groups = placementSubjects(index, movable, false, tick)
    const acceptedSupports = new Set(
      options.supportId === undefined
        ? []
        : supports(index, options).map(({id}) => id),
    )
    const pending = new Set(excluded)
    for (const {parts} of groups.values())
      for (const part of parts) {
        check(
          !fixed.has(part.id) && !acceptedSupports.has(part.id),
          'INVALID_INPUT',
          '移动子树不能包含固定对象或支撑面',
        )
        pending.add(part.id)
      }
    let remaining = options.maxCandidates ?? 1000
    for (const id of movable) {
      const subject = groups.get(id)!
      for (const part of subject.parts) pending.delete(part.id)
      tick(0)
      if (!remaining) {
        failures.push({objectId: id, status: 'BUDGET_EXCEEDED'})
        continue
      }
      const result = search(
        id,
        {...options, maxCandidates: remaining, limit: 1},
        overrides,
        pending,
        tick,
        refs,
        subject,
      )
      remaining -= result.tested
      if (result.status !== 'FOUND') {
        failures.push({objectId: id, status: result.status})
        if (result.status === 'BUDGET_EXCEEDED') remaining = 0
        continue
      }
      const plan = result.candidates[0]
      for (const item of relocate(subject, plan.world, tick))
        overrides.set(item.id, item)
      plans.push(plan)
    }
    // 撤回建议后，原位对象可能阻挡下一项，直到所有保留建议都能同时成立。
    let changed = failures.length > 0
    while (changed) {
      changed = false
      for (let i = plans.length - 1; i >= 0; i--) {
        const proposal = plans[i]
        const {parts} = groups.get(proposal.objectId)!
        const moving = new Set(parts.map((o) => o.id))
        let state: ReturnType<typeof verify> = 'OK'
        try {
          for (const part of parts) {
            const candidate = overrides.get(part.id)!
            state = verify(
              candidate,
              nearby(
                candidate,
                proposal.clearance,
                overrides,
                excluded,
                tick,
              ).filter((o) => !moving.has(o.id)),
              proposal.clearance,
              tick,
              acceptedSupports,
            )
            if (state !== 'OK') break
          }
        } catch (error) {
          if (
            !(error instanceof SpatialError) ||
            error.code !== 'BUDGET_EXCEEDED'
          )
            throw error
          state = 'BUDGET_EXCEEDED'
        }
        if (state === 'BUDGET_EXCEEDED') {
          for (const plan of plans)
            failures.push({objectId: plan.objectId, status: state})
          plans.length = 0
          break
        }
        if (state === 'OK') continue
        for (const part of parts) overrides.delete(part.id)
        plans.splice(i, 1)
        failures.push({
          objectId: proposal.objectId,
          status: state === 'BLOCKED' ? 'NO_SOLUTION' : state,
        })
        changed = true
      }
    }
    return {
      status: failures.length
        ? plans.length
          ? 'PARTIAL'
          : 'NO_SOLUTION'
        : 'COMPLETE',
      plans,
      failures,
      dependencies: refs,
    }
  }
  return {
    findPlacementCandidates,
    findFreeSpace: (input: string | Vector3, options: SearchOptions) =>
      findPlacementCandidates(input, {...options, limit: 1}),
    findAvailableSurface: (
      input: string | Vector3,
      options: SearchOptions & {supportId: string},
    ) => findPlacementCandidates(input, options),
    solveLayout,
  }
}
