import {treeFor} from '../cache'
import {Vector3} from 'three'
import type {Box3} from 'three'
import {createCameraAnalyzer} from '../camera'
import type {SpatialCamera, VisibilityOptions} from '../camera'
import {collideMeshPair} from '../collision/mesh'
import {traverseSafely} from '../collision/result'
import {createSpatialIndex} from '../spatialIndex'
import {vector} from '../geometry'
import type {CollisionPair} from '../collision'
import {createSpatialQuery} from '../query'
import {createPlacementSolver} from '../placement'
import {dependencies, worldOf} from '../snapshot'
import {check, budget, scopedBudget, chargeCandidates} from '../types'
import type {SpatialIndex, Budget} from '../types'
export type DiagnosticCode =
  | 'INTERSECTION'
  | 'UNSUPPORTED'
  | 'BELOW_SURFACE'
  | 'CLEARANCE'
  | 'DUPLICATE'
  | 'CAMERA_INSIDE'
  | 'OCCLUDED'
  | 'OUT_OF_FRAME'
  | 'RESERVED'
  | 'INVALID_TRANSFORM'
  | 'INVALID_GEOMETRY'
  | 'UNKNOWN'
type Severity = 'error' | 'warning' | 'info'
export type DiagnosticOptions = Budget & {
  include?: readonly string[]
  exclude?: readonly string[]
  clearance?: number
  tolerance?: number
  allowed?: readonly CollisionPair[]
  supports?: readonly CollisionPair[]
  reserved?: readonly Box3[]
  cameras?: readonly {
    camera: SpatialCamera
    targets: readonly string[]
    visibility?: VisibilityOptions
  }[]
  occlusionThreshold?: number
  severity?: Partial<Record<DiagnosticCode, Severity>>
}
export function createSpatialDiagnostics(index: SpatialIndex) {
  function analyze(options: DiagnosticOptions = {}) {
    const {
      include,
      exclude,
      clearance = 0,
      tolerance = 1e-5,
      occlusionThreshold = 0.5,
      allowed = [],
      supports = [],
      reserved = [],
      cameras = [],
    } = options
    options = scopedBudget(options)
    const tick = budget(options)
    tick(0)
    check(
      [clearance, tolerance, occlusionThreshold].every(
        (x) => Number.isFinite(x) && x >= 0,
      ) && occlusionThreshold <= 1,
      'INVALID_INPUT',
      '诊断阈值无效',
    )
    const selected = (id: string) =>
      (!include || include.includes(id)) && !exclude?.includes(id)
    const issues: {
      code: DiagnosticCode
      ids: string[]
      severity: Severity
      repair: string
      value?: number
    }[] = []
    function add(
      code: DiagnosticCode,
      ids: string[],
      repair: string,
      value?: number,
    ) {
      const severity =
        options.severity?.[code] ??
        ([
          'INVALID_GEOMETRY',
          'INVALID_TRANSFORM',
          'CAMERA_INSIDE',
          'INTERSECTION',
        ].includes(code)
          ? 'error'
          : 'warning')
      issues.push({code, ids, repair, severity, value})
    }
    for (const issue of index.issues)
      if (issue.objectId && selected(issue.objectId))
        add(
          issue.code === 'INVALID_TRANSFORM'
            ? 'INVALID_TRANSFORM'
            : 'INVALID_GEOMETRY',
          [issue.objectId],
          issue.message,
        )
    for (const box of reserved) {
      vector(box.min)
      vector(box.max)
      check(!box.isEmpty(), 'INVALID_INPUT', '保留区域为空')
    }
    const supportOffsets = new Map<string, number>()
    const pairKey = (a: string, b: string) =>
      JSON.stringify(a < b ? [a, b] : [b, a])
    const matches = (pairs: readonly CollisionPair[], a: string, b: string) =>
      pairs.some(([x, y]) => (x === a && y === b) || (x === b && y === a))
    const place = createPlacementSolver(index)
    for (const [id, supportId] of supports) {
      if (!selected(id) || exclude?.includes(supportId)) continue
      tick(0)
      const obj = index.nodes.find((n) => n.id === id) ?? index.get(id)
      const result = place.placeOnSurface(id, {
        ...options,
        supportId,
        allowLift: true,
        requireStable: false,
      })
      const dy = result.world.elements[13] - obj.world.elements[13]
      if (result.status !== 'no-support')
        supportOffsets.set(pairKey(id, supportId), dy)
      if (result.status === 'no-support' || dy < -tolerance)
        add(
          'UNSUPPORTED',
          [id, supportId],
          '重新计算落地位置',
          result.status === 'no-support' ? undefined : -dy,
        )
      if (dy > tolerance)
        add('BELOW_SURFACE', [id, supportId], '沿世界 Y 轴抬升', dy)
    }
    for (const o of index.objects) {
      if (!selected(o.id) || !o.visible) continue
      tick(0)
      for (const region of reserved)
        if (region.intersectsBox(o.bounds)) {
          let occupied = false
          traverseSafely((guard) => {
            occupied = treeFor(o.geometry, tick).shapecast({
              intersectsBounds: (b) =>
                region.intersectsBox(b.clone().applyMatrix4(o.world)),
              intersectsTriangle: (t) =>
                guard(() => {
                  tick(1)
                  return region.intersectsTriangle(
                    t
                      .clone()
                      .set(
                        t.a.clone().applyMatrix4(o.world),
                        t.b.clone().applyMatrix4(o.world),
                        t.c.clone().applyMatrix4(o.world),
                      ),
                  )
                }),
            })
          })
          if (
            occupied ||
            createSpatialQuery(index).containsPoint(
              o.id,
              region.getCenter(new Vector3()),
            )
          )
            add('RESERVED', [o.id], '移出保留区域')
        }
      for (const b of index.search(
        o.bounds.clone().expandByScalar(Math.max(clearance, tolerance)),
      )) {
        if (
          b.id <= o.id ||
          !b.visible ||
          !selected(b.id) ||
          matches(allowed, o.id, b.id) ||
          o.ancestors.includes(b.id) ||
          b.ancestors.includes(o.id)
        )
          continue
        tick(1)
        const pair = [o.id, b.id]
        if (
          o.geometryId === b.geometryId &&
          o.world.elements.every(
            (v, i) => Math.abs(v - b.world.elements[i]) <= tolerance,
          )
        ) {
          add('DUPLICATE', pair, '检查实例标识并移除重复项')
          continue
        }
        if (
          Math.abs(supportOffsets.get(pairKey(o.id, b.id)) ?? Infinity) <=
          tolerance
        )
          continue
        chargeCandidates(options, 1)
        const c = collideMeshPair(o, b, tick, options)
        if (c.state === 'UNKNOWN')
          add('UNKNOWN', pair, '检查开放边界或增加计算预算')
        else if (c.state === 'INTERSECTING' || c.state === 'CONTAINED')
          add('INTERSECTION', pair, '调整对象位置并复核几何相交')
        else if (
          c.distance + tolerance < clearance &&
          !matches(supports, o.id, b.id)
        )
          add('CLEARANCE', pair, '增大对象间距', c.distance)
      }
    }
    const analyzer = createCameraAnalyzer(
        exclude?.length && cameras.length
          ? createSpatialIndex({
              ...index,
              objects: index.objects.filter((o) => !exclude.includes(o.id)),
            })
          : index,
      ),
      query = createSpatialQuery(index)
    for (const {camera, targets, visibility} of cameras) {
      tick(0)
      const eye = new Vector3().setFromMatrixPosition(worldOf(camera))
      for (const o of query.queryRadius(eye, 0, {...options, include, exclude}))
        if (query.containsPoint(o.id, eye, options))
          add('CAMERA_INSIDE', [camera.uuid, o.id], '将摄影机移出实体')
      const ids = targets.filter(selected)
      if (!ids.length) continue
      for (const subject of analyzer.analyzeVisibility(camera, ids, {
        ...options,
        ...visibility,
        signal: options.signal,
      }).subjects) {
        const pair = [camera.uuid, subject.objectId]
        if (
          !subject.screenBounds ||
          Object.values(subject.cropped).some(Boolean)
        )
          add('OUT_OF_FRAME', pair, '按安全框重新取景')
        if (
          subject.occlusion !== null &&
          subject.occlusion > occlusionThreshold
        )
          add(
            'OCCLUDED',
            [...pair, ...subject.occluders.map((o) => o.objectId)],
            '比较其他机位的遮挡率',
            subject.occlusion,
          )
      }
    }
    return {issues, dependencies: dependencies(index)}
  }
  return {analyze}
}
