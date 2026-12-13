import {
  CubicBezierCurve3,
  CurvePath,
  Euler,
  Matrix4,
  Quaternion,
  Vector3,
} from 'three'
import type {Vector3 as Vector3Type} from 'three'

/**
 * 运镜路径的纯数据逻辑:名单 JSON 的读写、控制点命名、播种/追加、
 * 贝塞尔手柄、按进度(0~1,弧长等比)在曲线上取点。
 * 组件/按钮层只调这里,不自己碰 JSON 和曲线细节,方便单测。
 *
 * 控制点是纯数据(不是 theatre 对象):不进大纲、不上时间轴,
 * 只在视口编辑模式里显示/拖动——和 Blender 曲线同一模型。
 */

export type Vec3Like = {x: number; y: number; z: number}

export type HandlePair = {left: Vec3Like; right: Vec3Like}
export type PathHandleType = 'auto' | 'aligned' | 'free' | 'vector'

export type PathPointEntry = {
  key: string
  position: Vec3Like
  handles?: HandlePair
  handleType?: PathHandleType
  tilt?: number
  closed?: boolean
  /**
   * 全程进度锚点(0~1):这个点位于运镜进度的什么位置。
   * 缺省 = 自动(弧长等比);显式设置后,行进进度走到这个值时
   * 相机正好过这个点——"把点钉到时间轴"钉的就是它(在时间轴上
   * 给行进进度打一个值=u 的关键帧)。开放路径首尾固定为 0/1。
   */
  u?: number
}

const isVec3 = (v: unknown): v is Vec3Like =>
  !!v &&
  Number.isFinite((v as Vec3Like).x) &&
  Number.isFinite((v as Vec3Like).y) &&
  Number.isFinite((v as Vec3Like).z)

export const isPathHandleType = (type: unknown): type is PathHandleType =>
  type === 'auto' || type === 'aligned' || type === 'free' || type === 'vector'

/** 解析名单 JSON;坏数据一律当空名单,坏手柄丢弃(回到自动),不让面板里手滑输错的 JSON 崩掉画布 */
export function parsePathPoints(json: string): PathPointEntry[] {
  try {
    const list = JSON.parse(json)
    if (!Array.isArray(list)) return []
    const entries: PathPointEntry[] = []
    for (const e of list) {
      if (!e || typeof e.key !== 'string' || !isVec3(e.position)) continue
      const handles =
        e.handles && isVec3(e.handles.left) && isVec3(e.handles.right)
          ? {left: e.handles.left, right: e.handles.right}
          : undefined
      // 进度锚点:只收 0~1 的有限数,坏值丢弃(回自动)
      const u =
        typeof e.u === 'number' && Number.isFinite(e.u)
          ? Math.min(1, Math.max(0, e.u))
          : undefined
      const entry: PathPointEntry = {
        key: e.key,
        position: e.position,
        handles,
        u,
      }
      if (isPathHandleType(e.handleType)) entry.handleType = e.handleType
      if (typeof e.tilt === 'number' && Number.isFinite(e.tilt)) {
        entry.tilt = e.tilt
      }
      if (entries.length === 0 && typeof e.closed === 'boolean') {
        entry.closed = e.closed
      }
      entries.push(entry)
    }
    return entries
  } catch {
    return []
  }
}

export function serializePathPoints(entries: PathPointEntry[]): string {
  return JSON.stringify(entries)
}

export function nextPointKey(entries: readonly PathPointEntry[]): string {
  let max = 0
  for (const e of entries) {
    const m = /^P(\d+)$/.exec(e.key)
    if (m) max = Math.max(max, Number(m[1]))
  }
  return `P${max + 1}`
}

export function isPathClosed(entries: readonly PathPointEntry[]): boolean {
  return entries[0]?.closed === true
}

export function withClosed(
  entries: readonly PathPointEntry[],
  closed: boolean,
): PathPointEntry[] {
  return entries.map((entry, index) => {
    if (closed && index === 0) return {...entry, closed: true}
    if (entry.closed === undefined) return entry
    const {closed: _closed, ...point} = entry
    return point
  })
}

export function withoutPoint(
  entries: readonly PathPointEntry[],
  key: string,
): PathPointEntry[] {
  return withClosed(
    entries.filter((entry) => entry.key !== key),
    isPathClosed(entries),
  )
}

/**
 * 空路径的播种(机位路径用):从当前机位出发,绕目标点转 60° 画一段弧,
 * 中点向外鼓 30%——点一次"加点"就得到一条立即可用的环绕运镜。
 */
export function seedArcPoints(cam: Vec3Like, target: Vec3Like): Vec3Like[] {
  const p0 = new Vector3(cam.x, cam.y, cam.z)
  const t = new Vector3(target.x, target.y, target.z)
  const p2 = p0
    .clone()
    .sub(t)
    .applyAxisAngle(new Vector3(0, 1, 0), Math.PI / 3)
    .add(t)
  const mid = p0.clone().add(p2).multiplyScalar(0.5)
  const bulge = mid.clone().sub(t).multiplyScalar(0.3)
  const p1 = mid.add(bulge)
  return [p0, p1, p2].map((p) => ({x: p.x, y: p.y, z: p.z}))
}

/** 追加点的落位:沿最后一段的方向再延伸等长一段;只有一个点时往 +x 挪 2 */
export function extendPathPoint(entries: PathPointEntry[]): Vec3Like {
  const last = entries[entries.length - 1]!.position
  if (entries.length < 2) return {x: last.x + 2, y: last.y, z: last.z}
  const prev = entries[entries.length - 2]!.position
  return {
    x: last.x + (last.x - prev.x),
    y: last.y + (last.y - prev.y),
    z: last.z + (last.z - prev.z),
  }
}

// ---------------------------------------------------------------------------
// 贝塞尔手柄

const toVec = (p: Vec3Like) => new Vector3(p.x, p.y, p.z)
// 归一化 -0:手柄取反会造出 -0,深比较/面板显示都把 -0 和 0 当两个数
const nz = (n: number) => (n === 0 ? 0 : n)
const fromVec = (v: Vector3): Vec3Like => ({x: nz(v.x), y: nz(v.y), z: nz(v.z)})

/**
 * 自动手柄:等效均匀 CatmullRom 的三次贝塞尔转换——
 * 中间点切线取前后点差分的 1/6(两侧等长共线);端点用单侧差分的 1/3,
 * 另一侧镜像(端点的"外侧"手柄不参与任何分段,只为显示对称)。
 */
export function autoHandles(
  positions: readonly Vec3Like[],
  i: number,
  closed = false,
): HandlePair {
  const n = positions.length
  const previous =
    positions[i - 1] ?? (closed && n > 1 ? positions[n - 1] : undefined)
  const next = positions[i + 1] ?? (closed && n > 1 ? positions[0] : undefined)
  const p = toVec(positions[i]!)
  let tangent: Vector3
  if (previous && next) {
    tangent = toVec(next)
      .sub(toVec(previous))
      .multiplyScalar(1 / 6)
  } else if (next) {
    tangent = toVec(next)
      .sub(p)
      .multiplyScalar(1 / 3)
  } else if (previous) {
    tangent = p.sub(toVec(previous)).multiplyScalar(1 / 3)
  } else {
    tangent = new Vector3(1, 0, 0)
  }
  return {
    left: fromVec(tangent.clone().negate()),
    right: fromVec(tangent),
  }
}

export function pathHandleType(entry: PathPointEntry): PathHandleType {
  return entry.handleType ?? (entry.handles ? 'aligned' : 'auto')
}

export function pathHandles(entries: readonly PathPointEntry[]): HandlePair[] {
  const positions = entries.map((entry) => entry.position)
  return entries.map((_, index) => handlesAt(entries, positions, index))
}

export function effectiveHandles(
  entries: readonly PathPointEntry[],
  i: number,
): HandlePair {
  return handlesAt(
    entries,
    entries.map((entry) => entry.position),
    i,
  )
}

function handlesAt(
  entries: readonly PathPointEntry[],
  positions: readonly Vec3Like[],
  i: number,
): HandlePair {
  const entry = entries[i]!
  const type = pathHandleType(entry)
  const closed = isPathClosed(entries)
  if (type === 'vector' && positions.length > 1) {
    const p = toVec(entry.position)
    const previous =
      positions[i - 1] ?? (closed ? positions[positions.length - 1] : undefined)
    const next = positions[i + 1] ?? (closed ? positions[0] : undefined)
    const left =
      previous &&
      toVec(previous)
        .sub(p)
        .multiplyScalar(1 / 3)
    const right =
      next &&
      toVec(next)
        .sub(p)
        .multiplyScalar(1 / 3)
    return {
      left: fromVec(left ?? right!.clone().negate()),
      right: fromVec(right ?? left!.clone().negate()),
    }
  }
  if ((type === 'aligned' || type === 'free') && entry.handles)
    return entry.handles
  return autoHandles(positions, i, closed)
}

function alignedOffset(axis: Vec3Like, offset: Vec3Like): Vec3Like {
  const direction = toVec(axis)
  if (direction.lengthSq() === 0) return offset
  return fromVec(direction.normalize().multiplyScalar(-toVec(offset).length()))
}

export function withHandleType(
  entries: readonly PathPointEntry[],
  key: string,
  type: PathHandleType,
): PathPointEntry[] {
  return entries.map((entry, i) => {
    if (entry.key !== key) return entry
    if (type === 'auto' || type === 'vector') {
      const {handles: _handles, ...point} = entry
      return {...point, handleType: type}
    }
    const {left, right} = effectiveHandles(entries, i)
    const handles = {
      left: type === 'aligned' ? alignedOffset(right, left) : left,
      right,
    }
    return {...entry, handles, handleType: type}
  })
}

/** 移动控制点(手柄是相对偏移,天然跟着点走) */
export function withMovedPoint(
  entries: readonly PathPointEntry[],
  key: string,
  position: Vec3Like,
): PathPointEntry[] {
  return entries.map((e) => (e.key === key ? {...e, position} : e))
}

export function withDraggedHandle(
  entries: readonly PathPointEntry[],
  key: string,
  side: 'left' | 'right',
  newOffset: Vec3Like,
): PathPointEntry[] {
  const idx = entries.findIndex((e) => e.key === key)
  if (idx < 0) return entries.slice()
  const current = effectiveHandles(entries, idx)
  const handleType =
    pathHandleType(entries[idx]!) === 'free' ? 'free' : 'aligned'
  const otherSide = side === 'left' ? 'right' : 'left'
  const offset = fromVec(toVec(newOffset))
  const handles: HandlePair = {...current, [side]: offset}
  if (handleType === 'aligned' && toVec(offset).lengthSq() > 1e-12) {
    handles[otherSide] = alignedOffset(offset, current[otherSide])
  }
  return entries.map((e, i) => (i === idx ? {...e, handles, handleType} : e))
}

// ---------------------------------------------------------------------------
// 曲线构建与采样

/**
 * 把控制点折成分段三次贝塞尔曲线。不足两个点返回 null,调用方
 * 按"单点=恒定/空=回退手动"处理。每次名单变化重建一次即可,
 * 弧长缓存挂在曲线对象上,随重建自动失效。
 */
export function buildCurve(
  entries: readonly PathPointEntry[],
): CurvePath<Vector3> | null {
  if (entries.length < 2) return null
  const path = new CurvePath<Vector3>()
  const handles = pathHandles(entries)
  const segmentCount = isPathClosed(entries)
    ? entries.length
    : entries.length - 1
  for (let i = 0; i < segmentCount; i++) {
    const next = (i + 1) % entries.length
    const p0 = toVec(entries[i]!.position)
    const p1 = toVec(entries[next]!.position)
    path.add(
      new CubicBezierCurve3(
        p0,
        p0.clone().add(toVec(handles[i]!.right)),
        p1.clone().add(toVec(handles[next]!.left)),
        p1,
      ),
    )
  }
  return path
}

export function insertPointAfter(
  entries: readonly PathPointEntry[],
  key: string,
): PathPointEntry[] {
  const index = entries.findIndex((entry) => entry.key === key)
  const segment = buildCurve(entries)?.curves[index] as
    | CubicBezierCurve3
    | undefined
  if (!segment) return entries.slice()

  const {v0, v1, v2, v3} = segment
  const q0 = v0.clone().lerp(v1, 0.5)
  const q1 = v1.clone().lerp(v2, 0.5)
  const q2 = v2.clone().lerp(v3, 0.5)
  const r0 = q0.clone().lerp(q1, 0.5)
  const r1 = q1.clone().lerp(q2, 0.5)
  const midpoint = r0.clone().lerp(r1, 0.5)
  const nextIndex = (index + 1) % entries.length
  const next = entries.slice()
  next[index] = withSplitHandle(entries, index, 'right', fromVec(q0.sub(v0)))
  next[nextIndex] = withSplitHandle(
    entries,
    nextIndex,
    'left',
    fromVec(q2.sub(v3)),
  )
  const fromTilt = entries[index]!.tilt
  const toTilt = entries[nextIndex]!.tilt
  next.splice(index + 1, 0, {
    key: nextPointKey(entries),
    position: fromVec(midpoint),
    handleType: 'aligned',
    handles: {
      left: fromVec(r0.sub(midpoint)),
      right: fromVec(r1.sub(midpoint)),
    },
    ...(fromTilt === undefined && toTilt === undefined
      ? {}
      : {tilt: interpolateTilt(fromTilt, toTilt, 0.5)}),
  })
  return next
}

function withSplitHandle(
  entries: readonly PathPointEntry[],
  index: number,
  side: 'left' | 'right',
  offset: Vec3Like,
): PathPointEntry {
  const entry = entries[index]!
  const type = pathHandleType(entry)
  return {
    ...entry,
    handleType: type === 'vector' || type === 'free' ? 'free' : 'aligned',
    handles: {...effectiveHandles(entries, index), [side]: offset},
  }
}

const clamp01 = (u: number) => Math.min(1, Math.max(0, u))

function interpolateTilt(
  from: number | undefined,
  to: number | undefined,
  t: number,
): number {
  return (from ?? 0) * (1 - t) + (to ?? 0) * t
}

// ---------------------------------------------------------------------------
// 路径整体变换(Blender 物体模式的对应物):路径对象带位置/旋转/缩放属性,
// 控制点存的是相对路径原点的局部坐标;世界位置 = 矩阵 × 局部。

/** 路径对象的变换属性(旋转是弧度 XYZ 欧拉,和场景里其他对象一致) */
export type PathTransform = {
  position: Vec3Like
  rotation: Vec3Like
  scale: Vec3Like
}

/** 默认变换:单位阵,局部坐标 = 世界坐标(老场景的点无缝过渡) */
export const IDENTITY_PATH_TRANSFORM: PathTransform = {
  position: {x: 0, y: 0, z: 0},
  rotation: {x: 0, y: 0, z: 0},
  scale: {x: 1, y: 1, z: 1},
}

/**
 * 组合路径的局部→世界矩阵(顺序同 three 的 Object3D:缩放→旋转→平移)。
 * 世界 = out × 局部;拖拽写回用 out 的逆矩阵(世界→局部)。
 */
export function composePathMatrix(tr: PathTransform, out: Matrix4): Matrix4 {
  return out.compose(
    new Vector3(tr.position.x, tr.position.y, tr.position.z),
    new Quaternion().setFromEuler(
      new Euler(tr.rotation.x, tr.rotation.y, tr.rotation.z, 'XYZ'),
    ),
    new Vector3(tr.scale.x, tr.scale.y, tr.scale.z),
  )
}

export function buildWorldPathCurve(
  entries: readonly PathPointEntry[],
  transform: PathTransform,
): CurvePath<Vector3> | null {
  const curve = buildCurve(entries)
  if (!curve) return null
  const matrix = composePathMatrix(transform, new Matrix4())
  for (const segment of curve.curves as CubicBezierCurve3[]) {
    segment.v0.applyMatrix4(matrix)
    segment.v1.applyMatrix4(matrix)
    segment.v2.applyMatrix4(matrix)
    segment.v3.applyMatrix4(matrix)
  }
  return curve
}

/**
 * 每个控制点生效的全程进度锚点(0~1,单调不减):
 * - 没有显式 u 的点 = 自动:按弧长在前后锚点之间等比插值
 *   (一个锚点都没有时 = 全程弧长等比,和老行为数学等价)
 * - 显式 u 违反单调(比前一个锚点小)时被夹到前锚点值
 */
export function effectiveUs(
  entries: readonly PathPointEntry[],
  curve?: CurvePath<Vector3> | null,
): number[] {
  const n = entries.length
  if (n === 0) return []
  if (n === 1) return [0]
  const closed = isPathClosed(entries)
  const end = closed ? n : n - 1
  const c = curve === undefined ? buildCurve(entries) : curve
  const cumulativeLengths = c?.getCurveLengths() ?? []
  const total = cumulativeLengths[end - 1] ?? 0
  const fracs = Array.from({length: end + 1}, (_, i) => {
    if (i === 0) return 0
    return total > 0 && Number.isFinite(total)
      ? cumulativeLengths[i - 1]! / total
      : i / end
  })
  const us = new Array<number>(end + 1).fill(NaN)
  us[0] = 0
  us[end] = 1
  // 把 (a, b] 之间还没值的自动点按弧长分数插到 [ua, ub]
  const fillSpan = (a: number, b: number, ua: number, ub: number) => {
    const span = fracs[b]! - fracs[a]!
    for (let i = a + 1; i < b; i++) {
      const t = span > 0 ? (fracs[i]! - fracs[a]!) / span : (i - a) / (b - a)
      us[i] = ua + (ub - ua) * t
    }
  }
  let anchorIdx = 0
  let anchorU = 0
  for (let i = 1; i < end; i++) {
    const explicit = entries[i]!.u
    if (explicit === undefined || !Number.isFinite(explicit)) continue
    const u = Math.min(1, Math.max(anchorU, clamp01(explicit)))
    fillSpan(anchorIdx, i, anchorU, u)
    us[i] = u
    anchorIdx = i
    anchorU = u
  }
  fillSpan(anchorIdx, end, anchorU, 1)
  if (closed) us.pop()
  return us
}

export function isPathPointTimingEditable(
  entries: readonly PathPointEntry[],
  index: number,
): boolean {
  return index > 0 && index < entries.length - (isPathClosed(entries) ? 0 : 1)
}

export function withMovedU(
  entries: readonly PathPointEntry[],
  key: string,
  u: number,
  curve?: CurvePath<Vector3> | null,
): PathPointEntry[] {
  const idx = entries.findIndex((e) => e.key === key)
  if (!isPathPointTimingEditable(entries, idx) || !Number.isFinite(u)) {
    return entries.slice()
  }
  const us = effectiveUs(entries, curve)
  const previous = us[idx - 1]!
  const next = us[idx + 1] ?? 1
  const padding = Math.min(0.001, (next - previous) / 2)
  const clamped = Math.min(Math.max(u, previous + padding), next - padding)
  return entries.map((e, i) => (i === idx ? {...e, u: clamped} : e))
}

/** 清掉显式锚点,回到自动(弧长等比) */
export function withResetU(
  entries: readonly PathPointEntry[],
  key: string,
): PathPointEntry[] {
  return entries.map((e) => {
    if (e.key !== key || e.u === undefined) return e
    const {u: _dropped, ...rest} = e
    return rest
  })
}

/**
 * 在已构建的曲线上按进度取点。锚点分段映射:进度 p 落在哪两个点的
 * 生效锚点之间,就在那一段贝塞尔里按弧长等比取点;锚点全部自动时
 * 与全程弧长等比(旧 getPointAt)数学等价。
 */
export function sampleCurve(
  curve: CurvePath<Vector3>,
  us: readonly number[],
  p: number,
  out: Vector3Type,
): void {
  if (us.length < 2) return
  const t = normalizedPathProgress(p, curve.curves.length === us.length)
  const i = segmentAtProgress(curve.curves.length, us, t)
  const segment = curve.curves[i]!
  const local = segmentProgress(us, i, t)
  const parameter = segmentParameter(segment, local)
  segment.getPoint(parameter, out)
}

function normalizedPathProgress(progress: number, closed: boolean): number {
  if (!Number.isFinite(progress)) return 0
  if (!closed) return clamp01(progress)
  return progress - Math.floor(progress)
}

function segmentAtProgress(
  segmentCount: number,
  us: readonly number[],
  progress: number,
): number {
  if (progress === 0) return 0
  if (progress === 1) return segmentCount - 1
  let i = 0
  while (i < segmentCount - 1 && progress >= us[i + 1]!) i++
  return i
}

function segmentProgress(us: readonly number[], i: number, p: number): number {
  if (p === 1) return 1
  const ua = us[i]!
  const ub = us[i + 1] ?? 1
  return ub > ua ? clamp01((p - ua) / (ub - ua)) : 0
}

function segmentParameter(
  segment: CurvePath<Vector3>['curves'][number],
  progress: number,
): number {
  const length = segment.getLength()
  if (progress === 0 || progress === 1 || length === 0) return progress
  return segment.getUtoTmapping(progress, progress * length)
}

function segmentTangent(
  segment: CubicBezierCurve3,
  t: number,
  scratch: Vector3,
): Vector3 {
  const {v0, v1, v2, v3} = segment
  const tangent = new Vector3()
  if (t === 0) {
    if (
      tangent.subVectors(v1, v0).lengthSq() === 0 &&
      tangent.subVectors(v2, v0).lengthSq() === 0
    ) {
      tangent.subVectors(v3, v0)
    }
    return tangent.normalize()
  }
  if (t === 1) {
    if (
      tangent.subVectors(v3, v2).lengthSq() === 0 &&
      tangent.subVectors(v3, v1).lengthSq() === 0
    ) {
      tangent.subVectors(v3, v0)
    }
    return tangent.normalize()
  }
  const remaining = 1 - t
  tangent
    .subVectors(v1, v0)
    .multiplyScalar(remaining * remaining)
    .addScaledVector(scratch.subVectors(v2, v1), 2 * remaining * t)
    .addScaledVector(scratch.subVectors(v3, v2), t * t)
  return tangent.lengthSq() > 0
    ? tangent.normalize()
    : segment.getTangent(t, tangent)
}

const FRAME_STEPS = 32

type PathFrame = {tangent: Vector3; up: Vector3}

function transportUp(
  frame: PathFrame,
  tangent: Vector3,
  rotation: Quaternion,
): Vector3 {
  const up = frame.up.clone()
  if (frame.tangent.dot(tangent) > -0.999999) {
    return up.applyQuaternion(
      rotation.setFromUnitVectors(frame.tangent, tangent),
    )
  }
  return up.addScaledVector(tangent, -up.dot(tangent)).normalize()
}

function buildPathFrames(
  segments: readonly CubicBezierCurve3[],
  closed: boolean,
  rotation: Quaternion,
  scratch: Vector3,
) {
  const firstSegment = segments.find((segment) => segment.getLength() > 0)!
  const tangent = segmentTangent(firstSegment, 0, scratch)
  const up = new Vector3(0, 1, 0).addScaledVector(tangent, -tangent.y)
  if (up.lengthSq() < 1e-12)
    up.set(1, 0, 0).addScaledVector(tangent, -tangent.x)
  let previous: PathFrame = {tangent, up: up.normalize()}

  const frames = segments.map((segment) =>
    Array.from({length: FRAME_STEPS + 1}, (_, step) => {
      const direction = segmentTangent(segment, step / FRAME_STEPS, scratch)
      if (direction.lengthSq() === 0) return previous
      previous = {
        tangent: direction,
        up: transportUp(previous, direction, rotation),
      }
      return previous
    }),
  )
  if (!closed) return {frames, twist: 0}

  const start = frames[0]![0]!
  const endUp = transportUp(previous, start.tangent, rotation)
  const twist = Math.atan2(
    start.tangent.dot(endUp.clone().cross(start.up)),
    endUp.dot(start.up),
  )
  return {frames, twist}
}

export function buildPathSampler(
  entries: readonly PathPointEntry[],
  transform: PathTransform,
) {
  const curve = buildWorldPathCurve(entries, transform)
  if (!curve) return null
  const totalLength = curve.getLength()
  if (!Number.isFinite(totalLength) || totalLength === 0) return null

  const closed = isPathClosed(entries)
  const pointUs = effectiveUs(entries, curve)
  const segments = curve.curves as CubicBezierCurve3[]
  const lengths = curve.getCurveLengths()
  const rotation = new Quaternion()
  const scratch = new Vector3()
  const {frames, twist} = buildPathFrames(segments, closed, rotation, scratch)
  return {
    totalLength,
    pointUs,
    sample(progress01: number) {
      const progress = normalizedPathProgress(progress01, closed)
      const index = segmentAtProgress(segments.length, pointUs, progress)
      const segment = segments[index]!
      const localProgress = segmentProgress(pointUs, index, progress)
      const parameter = segmentParameter(segment, localProgress)
      const position = segment.getPoint(parameter)
      const tangent = segmentTangent(segment, parameter, scratch)
      const frame = frames[index]![Math.floor(parameter * FRAME_STEPS)]!
      if (tangent.lengthSq() === 0) tangent.copy(frame.tangent)
      const up = transportUp(frame, tangent, rotation)
      const distance =
        (lengths[index - 1] ?? 0) + segment.getLength() * localProgress
      if (twist !== 0) {
        up.applyQuaternion(
          rotation.setFromAxisAngle(tangent, twist * (distance / totalLength)),
        )
      }
      return {
        position,
        tangent,
        up,
        tilt: interpolateTilt(
          entries[index]!.tilt,
          entries[(index + 1) % entries.length]!.tilt,
          parameter,
        ),
        distance,
      }
    },
  }
}

/**
 * 按进度在名单上取点。0 个点返回 false(调用方回退到手动驱动);
 * 1 个点时任何进度都取它(单点路径不用硬凑两个点)。
 * 每次都重建曲线,只适合一次性调用;每帧采样请 buildCurve +
 * effectiveUs 后 sampleCurve。
 */
export function sampleEntries(
  entries: readonly PathPointEntry[],
  u: number,
  out: Vector3Type,
): boolean {
  if (entries.length === 0) return false
  if (entries.length === 1) {
    const p = entries[0]!.position
    out.set(p.x, p.y, p.z)
    return true
  }
  const curve = buildCurve(entries)!
  sampleCurve(curve, effectiveUs(entries, curve), u, out)
  return true
}

/**
 * 把路径折线化写进 out(画路径线用),返回写入的顶点数。
 * 不足两个点时返回 0,调用方藏线。每段细分度按缓冲容量自适应:
 * 点多时每段少分几份,保证不溢出。
 */
export function buildLinePositions(
  entries: readonly PathPointEntry[],
  out: Float32Array,
): number {
  const curve = buildCurve(entries)
  if (!curve) return 0
  const maxVerts = Math.floor(out.length / 3)
  const segments = curve.curves.length
  // CurvePath.getPoints 的 divisions 是"每段"的份数,接头处去重,
  // 总顶点 = 段数 × divisions + 1;下限取 2,取大了会撑爆缓冲把线尾截断
  const divisions = Math.max(
    2,
    Math.min(64, Math.floor((maxVerts - 1) / segments)),
  )
  const sampled = curve.getPoints(divisions)
  const count = Math.min(sampled.length, maxVerts)
  for (let i = 0; i < count; i++) {
    out[i * 3] = sampled[i]!.x
    out[i * 3 + 1] = sampled[i]!.y
    out[i * 3 + 2] = sampled[i]!.z
  }
  return count
}

/**
 * 方向箭头的放置矩阵(局部坐标,Blender 曲线方向刻度的对应物):
 * 沿曲线按弧长间距撒小箭头,每个矩阵把局部 +Y 轴转到
 * 该处切线方向——箭头指向 = 行进进度 0→1 的方向。每段至少 1 个,
 * 段长按 ARROW_SPACING 加档,总数不超 maxCount(实例缓冲容量)。
 */
export const ARROW_SPACING = 1.5

export function directionArrowMatrices(
  curve: CurvePath<Vector3> | null,
  maxCount: number,
): Matrix4[] {
  if (!curve) return []
  const out: Matrix4[] = []
  const up = new Vector3(0, 1, 0)
  const pos = new Vector3()
  const tan = new Vector3()
  const one = new Vector3(1, 1, 1)
  for (const seg of curve.curves) {
    const len = seg.getLength()
    const count = Math.max(1, Math.min(8, Math.round(len / ARROW_SPACING)))
    for (let k = 0; k < count && out.length < maxCount; k++) {
      const t = (k + 0.5) / count
      seg.getPointAt(t, pos)
      seg.getTangentAt(t, tan)
      out.push(
        new Matrix4().compose(
          pos.clone(),
          new Quaternion().setFromUnitVectors(up, tan),
          one,
        ),
      )
    }
  }
  return out
}
