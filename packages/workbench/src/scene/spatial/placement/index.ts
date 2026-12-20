import {
  budget,
  chargeBytes,
  chargeCandidates,
  scopedBudget,
  SpatialError,
} from '../types'
import {Matrix4, Quaternion, Vector3} from 'three'
import type {CollisionResult as Collision} from '../collision'
import {collideMeshPair} from '../collision/mesh'
import {tolerance} from '../collision/result'
import {boxDistance} from '../geometry'
import {dependencies} from '../snapshot'
import type {SpatialIndex, SpatialObject} from '../types'
import {align, arrange, distribute, space} from './arrange'
import type {
  AlignmentOptions,
  Arrangement,
  ArrangementOptions,
  ArrangementTick,
  DistributionOptions,
  GridOptions,
  SpacingOptions,
} from './arrange'
import {epsilon, exactBounds} from './contact'
import {placementSubjects, relocate} from './subject'
import type {PlacementSubject, TransformTarget} from './subject'
import {
  closestSurface,
  findContact,
  findGround,
  supports,
  up,
  upThreshold,
} from './surfaces'
import type {
  ClosestSurfaceOptions,
  FeatureKind,
  GroundOptions,
  SurfaceHit,
} from './surfaces'
import {
  checkedPoint,
  checkedWorld,
  displacement,
  localTRS,
  nonnegative,
  parentWorld,
  rotationTo,
  turnAtOrigin,
  unit,
} from './transforms'
import type {LocalTRS} from './transforms'

export type {
  AlignmentOptions,
  ArrangementOptions,
  ClosestSurfaceOptions,
  DistributionOptions,
  GridOptions,
  GroundOptions,
  LocalTRS,
  SpacingOptions,
  SurfaceHit,
}

export interface PlacementOptions extends GroundOptions {
  world?: Matrix4
  offset?: number
  clearance?: number
  allowLift?: boolean
  requireStable?: boolean
  centerOfMass?: Vector3
}

export interface SnapOptions extends ClosestSurfaceOptions {
  world?: Matrix4
  from?: Vector3
  contactPoint?: Vector3
  localAxis?: Vector3
  keepAxis?: Vector3
  offset?: number
  clearance?: number
}

export interface WallPlacementOptions
  extends Omit<SnapOptions, 'contactPoint' | 'localAxis' | 'keepAxis'> {
  maxUp?: number
  localForward?: Vector3
  facing?: 'front' | 'back'
  autoRotate?: boolean
}

export interface PlacementResult {
  objectId: string
  world: Matrix4
  localTRS?: LocalTRS
  supportId?: string
  supportIds: readonly string[]
  point?: Vector3
  normal?: Vector3
  distance?: number
  stable?: boolean
  collisions: Collision[]
  clearance: number
  status: 'placed' | 'no-support' | 'unstable' | 'blocked'
  reason?:
    | 'no-contact'
    | 'unsupported-center-of-mass'
    | 'collision'
    | 'fixed-constraint'
  dependencies: ReturnType<typeof dependencies>
}

interface SnapMethod {
  (point: Vector3, options?: ClosestSurfaceOptions): SurfaceHit | undefined
  (objectId: string, options?: SnapOptions): PlacementResult
}

function normalFrame(normal: Vector3): Matrix4 {
  return new Matrix4().makeRotationFromQuaternion(
    new Quaternion().setFromUnitVectors(normal, up),
  )
}

function conflict(
  result: Collision,
  clearance: number,
  margin: number,
): boolean {
  return (
    result.state === 'INTERSECTING' ||
    result.state === 'CONTAINED' ||
    result.state === 'UNKNOWN' ||
    (clearance > 0 && result.state === 'TOUCHING') ||
    result.distance + margin < clearance
  )
}

export function createPlacementSolver(index: SpatialIndex) {
  function result(
    object: TransformTarget,
    world: Matrix4,
    clearance: number,
    collisions: Collision[],
    support: SurfaceHit | undefined,
    supportIds: readonly string[],
    stable: boolean | undefined,
    status: PlacementResult['status'],
    versions = dependencies(index),
    fixedConflict = false,
    parent?: Matrix4,
  ): PlacementResult {
    const reason = {
      placed: undefined,
      'no-support': 'no-contact',
      unstable: 'unsupported-center-of-mass',
      blocked: 'collision',
    } as const
    return {
      objectId: object.id,
      world: world.clone(),
      localTRS: localTRS(object, world, parent),
      supportId: support?.objectId,
      supportIds,
      point: support?.point,
      normal: support?.normal,
      distance: support?.distance,
      stable,
      collisions,
      clearance,
      status,
      reason:
        fixedConflict && !collisions.length
          ? 'fixed-constraint'
          : reason[status],
      dependencies: versions,
    }
  }

  function placement(
    subject: PlacementSubject,
    world: Matrix4,
    options: PlacementOptions | SnapOptions,
    support: SurfaceHit,
    supportIds: readonly string[],
    stable: boolean | undefined,
    stabilityRequired: boolean,
  ): PlacementResult {
    const tick = budget(options)
    const clearance = nonnegative(options.clearance, 0)
    const parts = relocate(subject, world, tick)
    const exclude = new Set(options.exclude)
    for (const part of parts) exclude.add(part.id)
    const collisions = parts.flatMap((part) =>
      nearbyCollisions(
        part,
        clearance,
        exclude,
        options.visibleOnly === false,
        tick,
        options,
      ),
    )
    const status = collisions.length
      ? 'blocked'
      : stabilityRequired && !stable
        ? 'unstable'
        : 'placed'
    return result(
      subject.target,
      world,
      clearance,
      collisions,
      support,
      supportIds,
      stable,
      status,
    )
  }

  function checkPair(
    a: SpatialObject,
    b: SpatialObject,
    clearance: number,
    tick: ArrangementTick,
  ): Collision | undefined {
    tick(0)
    const margin = tolerance(a.bounds, b.bounds)
    if (boxDistance(a.bounds, b.bounds) > Math.max(clearance, margin)) return
    const pair = collideMeshPair(a, b, tick)
    if (pair.reason === 'BUDGET_EXCEEDED')
      throw new SpatialError('BUDGET_EXCEEDED', '候选变换的碰撞复核已超出预算')
    return conflict(pair, clearance, margin) ? pair : undefined
  }

  function nearbyCollisions(
    part: SpatialObject,
    clearance: number,
    exclude: ReadonlySet<string>,
    includeHidden: boolean,
    tick: ArrangementTick,
    options: PlacementOptions | SnapOptions | ArrangementOptions,
  ): Collision[] {
    const range = part.bounds
      .clone()
      .expandByScalar(Math.max(clearance, tolerance(part.bounds, part.bounds)))
    const collisions: Collision[] = []
    index.visit(
      (box) => {
        tick(0)
        return box.intersectsBox(range)
      },
      (other) => {
        if (
          (!includeHidden && !other.visible) ||
          exclude.has(other.id) ||
          other.ancestors.some((id) => options.exclude?.includes(id))
        )
          return
        const pair = checkPair(part, other, clearance, tick)
        if (pair) collisions.push(pair)
      },
    )
    return collisions
  }

  function movingParts(
    objectId: string,
    options: PlacementOptions | SnapOptions,
    tick: ArrangementTick,
  ) {
    const subject = placementSubjects(
      index,
      [objectId],
      options.visibleOnly === false,
      tick,
    ).get(objectId)!
    chargeBytes(options, subject.parts.length * 256)
    return subject
  }

  function noSupport(
    object: TransformTarget,
    world: Matrix4,
    clearance: number | undefined,
  ): PlacementResult {
    return result(
      object,
      world,
      nonnegative(clearance, 0),
      [],
      undefined,
      [],
      undefined,
      'no-support',
    )
  }

  function groundPlacement(
    objectId: string,
    options: PlacementOptions,
    allowLift: boolean,
  ): PlacementResult {
    options = scopedBudget(options)
    const tick = budget(options)
    tick(0)
    const subject = movingParts(objectId, options, tick)
    const object = subject.target
    const moving = new Set(subject.parts.map(({id}) => id))
    const world = checkedWorld(object, options.world)
    const offset = nonnegative(options.offset, 0)
    const maximum = nonnegative(options.maxDistance, Infinity)
    const contact = findContact(
      relocate(subject, world, tick),
      supports(index, options, moving),
      {
        frame: new Matrix4(),
        minimumY: upThreshold(options.minUp, epsilon),
        maxDistance: maximum,
        allowLift,
        offset,
        centerOfMass:
          options.centerOfMass &&
          checkedPoint(options.centerOfMass).clone().applyMatrix4(world),
        twoSided: false,
      },
      tick,
      options,
    )
    if (!contact) {
      return noSupport(object, world, options.clearance)
    }
    const transform = displacement(
      world,
      up.clone().multiplyScalar(contact.delta + offset),
    )
    return placement(
      subject,
      transform,
      options,
      contact.hit,
      contact.supportIds,
      contact.stable,
      options.requireStable ?? true,
    )
  }

  function snapObject(
    kind: FeatureKind,
    objectId: string,
    options: SnapOptions,
    rotate: boolean,
  ): PlacementResult {
    options = scopedBudget(options)
    const tick = budget(options)
    tick(0)
    const subject = movingParts(objectId, options, tick)
    const object = subject.target
    const moving = new Set(subject.parts.map(({id}) => id))
    const world = checkedWorld(object, options.world)
    const offset = nonnegative(options.offset, 0)
    const sourcePoint =
      options.contactPoint && checkedPoint(options.contactPoint)
    const origin =
      options.from ??
      sourcePoint?.clone().applyMatrix4(world) ??
      new Vector3().setFromMatrixPosition(world)
    const surface = closestSurface(
      index,
      kind,
      origin,
      options,
      supports(index, options, moving),
      (normal) => normal.lengthSq() > epsilon ** 2,
    )
    if (!surface) return noSupport(object, world, options.clearance)
    const rotated = rotate
      ? turnAtOrigin(
          world,
          rotationTo(
            unit(options.localAxis ?? up).transformDirection(world),
            surface.normal,
            options.keepAxis && unit(options.keepAxis),
          ),
        )
      : world
    const normal = surface.normal
    const targetPoint = surface.point.clone().addScaledVector(normal, offset)
    const currentPoint = sourcePoint
      ? sourcePoint.clone().applyMatrix4(rotated)
      : new Vector3().setFromMatrixPosition(rotated)
    if (!sourcePoint) {
      const frame = normalFrame(normal)
      const bounds = exactBounds(relocate(subject, rotated, tick), frame, tick)
      currentPoint.addScaledVector(
        normal,
        bounds.min.y - currentPoint.dot(normal),
      )
    }
    return placement(
      subject,
      displacement(rotated, targetPoint.sub(currentPoint)),
      options,
      surface,
      [surface.objectId],
      undefined,
      false,
    )
  }

  function snap(kind: FeatureKind): SnapMethod {
    function run(
      point: Vector3,
      options?: ClosestSurfaceOptions,
    ): SurfaceHit | undefined
    function run(objectId: string, options?: SnapOptions): PlacementResult
    function run(
      input: Vector3 | string,
      options: SnapOptions = {},
    ): SurfaceHit | PlacementResult | undefined {
      options = scopedBudget(options)
      if (typeof input === 'string')
        return snapObject(kind, input, options, false)
      return closestSurface(
        index,
        kind,
        input,
        options,
        supports(index, options),
        (normal) => normal.lengthSq() > epsilon ** 2,
      )
    }
    return run
  }

  function wallPlacement(
    objectId: string,
    options: WallPlacementOptions = {},
  ): PlacementResult {
    options = scopedBudget(options)
    const tick = budget(options)
    tick(0)
    const subject = movingParts(objectId, options, tick)
    const object = subject.target
    const moving = new Set(subject.parts.map(({id}) => id))
    const world = checkedWorld(object, options.world)
    const origin =
      options.from ??
      exactBounds(
        relocate(subject, world, tick),
        new Matrix4(),
        tick,
      ).getCenter(new Vector3())
    const candidates = supports(index, options, moving)
    const maxUp = upThreshold(options.maxUp, 0.1)
    const distance = nonnegative(options.maxDistance, Infinity)
    const offset = nonnegative(options.offset, 0)
    const wall = closestSurface(
      index,
      'surface',
      origin,
      options,
      candidates,
      (normal) =>
        normal.lengthSq() > epsilon ** 2 && Math.abs(normal.y) <= maxUp,
    )
    if (!wall) return noSupport(object, world, options.clearance)
    const normal = wall.normal.clone()
    if (origin.clone().sub(wall.point).dot(normal) < 0) normal.negate()
    const heading = normal.clone().projectOnPlane(up).normalize()
    if (heading.lengthSq() <= epsilon ** 2)
      return noSupport(object, world, options.clearance)

    let oriented = world
    if (options.autoRotate ?? true) {
      oriented = turnAtOrigin(
        world,
        rotationTo(up.clone().transformDirection(world), up, undefined),
      )
      const forward = unit(
        options.localForward ?? new Vector3(0, 0, 1),
      ).transformDirection(oriented)
      if (options.facing === 'front') heading.negate()
      oriented = turnAtOrigin(oriented, rotationTo(forward, heading, up))
    }
    const contact = findContact(
      relocate(subject, oriented, tick),
      candidates.filter(({id}) => id === wall.objectId),
      {
        frame: normalFrame(normal),
        minimumY: Math.sqrt(1 - maxUp ** 2),
        maxDistance: distance,
        allowLift: true,
        offset,
        supportPoint: wall.point,
        centerOfMass: undefined,
        twoSided: true,
      },
      tick,
      options,
    )
    if (!contact) {
      return noSupport(object, world, options.clearance)
    }
    const transform = displacement(
      oriented,
      normal.multiplyScalar(contact.delta + offset),
    )
    return placement(
      subject,
      transform,
      options,
      contact.hit,
      contact.supportIds,
      undefined,
      false,
    )
  }

  function batch(
    objectIds: readonly string[],
    options: ArrangementOptions,
    plan: (tick: ArrangementTick) => {
      transforms: Arrangement
      constrainedIds?: ReadonlySet<string>
    },
  ): PlacementResult[] {
    if (new Set(objectIds).size > 512)
      throw new SpatialError('BUDGET_EXCEEDED', '批量排列对象超限')
    options = scopedBudget(options)
    const tick = budget(options)
    tick(0)
    const clearance = nonnegative(options.clearance, 0)
    chargeCandidates(options, new Set(objectIds).size)
    const {transforms, constrainedIds} = plan(tick)
    const changes = new Map(
      [...transforms].map(([object, world]) => [
        object.id,
        world.clone().multiply(object.world.clone().invert()),
      ]),
    )
    const nodes = new Map(index.nodes.map((node) => [node.id, node]))
    const partsById = new Map(index.objects.map((part) => [part.id, part]))
    function selectedAncestor(object: TransformTarget) {
      const own = nodes.get(object.id)
      if (own?.matrixWorldAutoUpdate === false) return
      let id = own?.parentId ?? partsById.get(object.id)?.parentId
      while (id !== undefined) {
        if (changes.has(id)) return id
        const node = nodes.get(id)
        if (node?.matrixWorldAutoUpdate === false) return
        id = node?.parentId
      }
    }
    const groups = placementSubjects(
      index,
      changes.keys(),
      options.includeHidden ?? false,
      tick,
    )
    const adjusted = [...transforms].flatMap(([target, world]) =>
      relocate(groups.get(target.id)!, world, tick).map((object) => ({
        object,
        owner: target.id,
      })),
    )
    chargeBytes(options, adjusted.length * 256)
    const excludes = new Set(options.exclude)
    const outside = new Set(excludes)
    for (const {object} of adjusted) outside.add(object.id)
    const conflicts = new Map(
      [...changes.keys()].map((id) => [id, [] as Collision[]]),
    )
    for (const {object, owner} of adjusted) {
      if (excludes.has(object.id) || excludes.has(owner)) continue
      conflicts
        .get(owner)
        ?.push(
          ...nearbyCollisions(
            object,
            clearance,
            outside,
            options.includeHidden ?? false,
            tick,
            options,
          ),
        )
    }
    adjusted.sort((a, b) => a.object.bounds.min.x - b.object.bounds.min.x)
    for (const [i, {object: a, owner}] of adjusted.entries()) {
      if (excludes.has(a.id) || excludes.has(owner)) continue
      const end =
        a.bounds.max.x + Math.max(clearance, tolerance(a.bounds, a.bounds))
      for (let j = i + 1; j < adjusted.length; j++) {
        const {object: b, owner: other} = adjusted[j]
        if (b.bounds.min.x > end) break
        if (owner === other || excludes.has(b.id) || excludes.has(other))
          continue
        const pair = checkPair(a, b, clearance, tick)
        if (!pair) continue
        conflicts.get(owner)?.push(pair)
        conflicts.get(other)?.push(pair)
      }
    }
    const versions = dependencies(index)
    return [...transforms].map(([object, world]) => {
      const fixedConflict = constrainedIds?.has(object.id) ?? false
      const collisions = conflicts.get(object.id) ?? []
      const ancestor = selectedAncestor(object)
      const change = ancestor && changes.get(ancestor)
      return result(
        object,
        world,
        clearance,
        collisions,
        undefined,
        [],
        undefined,
        collisions.length || fixedConflict ? 'blocked' : 'placed',
        versions,
        fixedConflict,
        change ? change.clone().multiply(parentWorld(object)) : undefined,
      )
    })
  }

  return {
    findGround: (point: Vector3, options: GroundOptions = {}) =>
      findGround(index, point, options),
    dropToGround: (objectId: string, options: PlacementOptions = {}) =>
      groundPlacement(objectId, options, false),
    placeOnSurface: (objectId: string, options: PlacementOptions = {}) =>
      groundPlacement(
        objectId,
        options,
        options.allowLift ?? options.supportId !== undefined,
      ),
    snapToSurface: snap('surface'),
    snapToVertex: snap('vertex'),
    snapToEdge: snap('edge'),
    snapToFace: snap('face'),
    alignToNormal: (objectId: string, options: SnapOptions = {}) =>
      snapObject('surface', objectId, options, true),
    placeAgainstWall: wallPlacement,
    alignObjects: (objectIds: readonly string[], options: AlignmentOptions) =>
      batch(objectIds, options, (tick) => ({
        transforms: align(index, objectIds, options, tick),
      })),
    distributeObjects: (
      objectIds: readonly string[],
      options: DistributionOptions,
    ) =>
      batch(objectIds, options, (tick) => ({
        transforms: distribute(index, objectIds, options, tick),
      })),
    spaceObjects: (objectIds: readonly string[], options: SpacingOptions) =>
      batch(objectIds, options, (tick) =>
        space(index, objectIds, options, tick),
      ),
    arrangeGrid: (objectIds: readonly string[], options: GridOptions) =>
      batch(objectIds, options, (tick) => ({
        transforms: arrange(index, objectIds, options, tick),
      })),
  }
}

export type PlacementSolver = ReturnType<typeof createPlacementSolver>
