import {geometryId} from './geometryId'
import {
  importLength,
  restoreImport,
  storedImport,
  validRawAsset,
} from './importBytes'
import {
  assetBytes,
  maxAssetUnits,
  maxDocumentUnits,
  maxImportBytes,
  maxRuntimeDocumentUnits,
  maxTriangles,
} from './limits'
import {evaluateBindings, type ParamBinding} from './expressions'
import {validTopology} from './editableRecord'
import type {EditableRecord} from './editable'
import {hasFileAccess, validOperation, type Operation} from './recipes'
import {isWires, type Wires} from './wires'
import {validSources, type MeshSources} from './meshSources'
import {validReference} from './referenceKey'

export {maxDocumentUnits, maxRuntimeDocumentUnits} from './limits'

export const dimensions = ['width', 'height', 'depth'] as const
export type Dimensions = Record<(typeof dimensions)[number], number>
export const initialSize: Dimensions = {width: 1, height: 1, depth: 1}
export type Point = {id: string; x: number; z: number}
export type Opening = {
  id: string
  width: number
  height: number
  centerX: number
  bottom: number
  enabled: boolean
}
export type Offset = {x: number; y: number; z: number}
export const booleanOps = ['union', 'difference', 'intersection'] as const
export type BooleanOp = (typeof booleanOps)[number]
const generatorKinds = [
  'sweep',
  'bezierSweep',
  'arcSweep',
  'nurbsSweep',
  'compositeSweep',
  'loft',
  'revolve',
] as const
export const patternKinds = [
  'mirror',
  'linearArray',
  'radialArray',
  ...generatorKinds,
] as const
export type Axis = 'X' | 'Y' | 'Z'
// Wire order for op 24. Planes are ordered by their excluded coordinate.
export const scaleAxes = ['X', 'Y', 'Z', 'XYZ', 'YZ', 'XZ', 'XY'] as const
export type Level = {
  y: number
  x: number
  z: number
  sx: number
  sz: number
  points?: number[]
}
// Optional ordered angles in degrees, around the next two Workbench axes.
type Oriented = {axis: Axis; tilt?: [number, number]}
export function tiltAxes(axis: Axis): [Axis, Axis] {
  return axis === 'X' ? ['Y', 'Z'] : axis === 'Y' ? ['Z', 'X'] : ['X', 'Y']
}
export function withTilt<T extends Oriented>(
  step: T,
  index: number,
  value: number,
): T {
  const tilt: [number, number] = [step.tilt?.[0] ?? 0, step.tilt?.[1] ?? 0]
  tilt[index] = value
  return {...step, tilt}
}
export type Pattern =
  | (Oriented & {kind: 'mirror'; offset: number; keep: boolean})
  | (Oriented & {kind: 'linearArray'; spacing: number; count: number})
  | (Oriented & {
      kind: 'radialArray'
      radius: number
      count: number
      step: number
    })
  | {kind: 'sweep'; path: number[]}
  | {kind: 'bezierSweep'; path: number[]; segments: number}
  | {kind: 'arcSweep'; path: number[]; segments: number}
  | {
      kind: 'nurbsSweep'
      path: number[]
      degree: number
      weights: number[]
      knots: number[]
      segments: number
    }
  | {kind: 'compositeSweep'; path: number[]; segments: number}
  | {kind: 'revolve'; radius: number; angle: number; segments: number}
  | {kind: 'loft'; levels: Level[]}
// Preserve a complete ring (including its winding) when changing the count.
export function withCount<T extends Extract<Pattern, {count: number}>>(
  step: T,
  count: number,
): T {
  if (
    step.kind === 'radialArray' &&
    count >= 2 &&
    Math.abs(Math.abs(step.step) * step.count - 360) < 1e-6
  )
    return {...step, count, step: (Math.sign(step.step) * 360) / count}
  return {...step, count}
}
// A cursor is captured in mesh space. Active membership and island IDs
// follow the anchor order so upstream parameter edits can move the pivot.
export type SelectionPivot = {
  kind: 'cursor' | 'active' | 'individual'
  values: number[]
}
type Switch = {id: string; enabled: boolean}
// Append only. These positions map to the WASM opcodes starting at 30.
export const meshEditOps = [
  'deleteVertices',
  'deleteEdges',
  'deleteFaces',
  'fill',
  'gridFill',
  'dissolveVertices',
  'dissolveEdges',
  'dissolveFaces',
  'mergeDistance',
  'subdivideEdges',
  'vertexSlide',
  'edgeSlide',
  'knife',
] as const
export type MeshEditOp = (typeof meshEditOps)[number]
export type MeshEditEffect = {
  kind: 'meshEdit'
  op: MeshEditOp
  anchors: number[]
  refs?: string[]
  parts?: number[]
  amount?: number
}
export const faceEdit = (op: MeshEditOp) =>
  op === 'deleteFaces' || op === 'dissolveFaces'
export const edgeEdit = (op: MeshEditOp) =>
  op === 'deleteEdges' ||
  op === 'dissolveEdges' ||
  op === 'subdivideEdges' ||
  op === 'edgeSlide'
export type Effect = Switch &
  (
    | Pattern
    | MeshEditEffect
    | Operation
    | {
        kind: 'constraint'
        source: string
        axis: Axis
        mode: 'above' | 'below' | 'center' | 'min' | 'max'
        gap: number
        bounds: [number, number, number, number, number, number]
      }
    | {
        kind: 'recipe'
        code: string
        asset?: {format: 'glb' | 'obj' | 'stl'; data: string}
      }
    | {
        kind: 'boolean'
        operation: BooleanOp
        triangles: number[]
        source?: string
      }
    | {
        kind: 'shell'
        anchors: number[]
        refs?: string[]
        selector?: string
        thickness: number
      }
    | {
        kind: 'fillet'
        anchors: number[]
        refs?: string[]
        radius: number
        segments: number
      }
    | {
        kind: 'rotate'
        radius?: number
        basis?: number[]
        pivot?: SelectionPivot
        anchors: number[]
        refs?: string[]
        axis: Axis
        angle: number
      }
    | {
        kind: 'scale'
        radius?: number
        basis?: number[]
        pivot?: SelectionPivot
        anchors: number[]
        refs?: string[]
        axis: (typeof scaleAxes)[number]
        factor: number
      }
    | {kind: 'planeCut'; axis: Axis; offset: number}
    | {
        kind: 'move'
        radius?: number
        anchors: number[]
        refs?: string[]
        delta: number[]
      }
    | {
        kind: 'duplicateFaces'
        anchors: number[]
        refs?: string[]
        parts: number[]
        delta: number[]
      }
    | {
        kind: 'faceDetail'
        selector?: string
        parts?: number[]
        anchors: number[]
        refs?: string[]
        inset: number
        depth: number
      }
    | {kind: 'edgeBevel'; anchors: number[]; refs?: string[]; width: number}
    | {kind: 'bevelEdges'; anchors: number[]; refs?: string[]; width: number}
    | {kind: 'loopCut'; anchors: number[]; refs?: string[]; ratio: number}
    | {kind: 'weld'; anchors: number[]; refs?: string[]}
    | {kind: 'bridge'; anchors: number[]; refs?: string[]; firstSize: number}
    | {kind: 'split'; anchors: number[]; refs?: string[]}
    | {
        kind: 'facePaint'
        anchors: number[]
        refs?: string[]
        parts: number[]
        color: number[]
        material: boolean
      }
  )
// Render corners are split across UV and paint seams. Picking labels index
// the per-face tags array and are independent of the triangle ordering.
export type IndexedMesh = [
  vertices: [number, number, number, number, number, number, number, number][],
  triangles: [number, number, number, number][],
  tags: string[][],
]
export function validMesh(data: IndexedMesh) {
  if (!Array.isArray(data) || data.length !== 3) return false
  const [vertices, triangles, tags] = data
  const index = (n: number, count: number) =>
    Number.isInteger(n) && n >= 0 && n < count
  return (
    Array.isArray(triangles) &&
    triangles.length > 0 &&
    triangles.length <= maxTriangles &&
    Array.isArray(vertices) &&
    vertices.length <= 3 * triangles.length &&
    Array.isArray(tags) &&
    tags.length <= triangles.length &&
    vertices.every(
      (v) =>
        Array.isArray(v) &&
        v.length === 8 &&
        v.every(
          (n, i) =>
            Number.isFinite(n) &&
            (i < 3
              ? Math.abs(n) <= 1e5
              : i < 5
                ? Number.isFinite(Math.fround(n))
                : n >= 0 && n <= 1),
        ),
    ) &&
    tags.every(
      (row) =>
        Array.isArray(row) &&
        row.every(
          (tag) =>
            typeof tag === 'string' && tag.length > 0 && tag.length <= 48,
        ),
    ) &&
    triangles.every(
      (t) =>
        Array.isArray(t) &&
        t.length === 4 &&
        t.every((n, i) => index(n, i === 3 ? tags.length : vertices.length)) &&
        new Set(t.slice(0, 3)).size === 3,
    )
  )
}
export type Shape = {
  bindings?: ParamBinding[]
  editable?: EditableRecord
  editableSource?: string
  wires?: Wires
  sources?: MeshSources
  offset?: Offset
  bevel?: number
  bevelDisabled?: boolean
  effects?: Effect[]
} & (
  | {kind: 'box'; openings?: Opening[]}
  | {kind: 'profile'; points: Point[]}
  | {kind: 'mesh'; data: IndexedMesh}
)
export const box: Shape = {kind: 'box'}
const common = {
  schema: 1,
  semantics: 'solid-v1',
  unit: 'm',
  up: 'Y',
  pivot: [0, 0, 0],
}
const slots = [{id: 'body', label: 'Body'}]

// The construction phases are ordered: wall features, outer chamfer,
// then a freely ordered sequence of boundary operations.
export function modifierStack(shape: Shape) {
  const openings = (shape.kind === 'box' ? shape.openings ?? [] : []).map(
    (cut) => ({
      id: cut.id,
      kind: 'rectOpening' as const,
      enabled: cut.enabled,
      face: {owner: 'box', role: 'front', cardinality: 'one'},
      centerX: cut.centerX,
      bottom: cut.bottom,
      width: cut.width,
      height: cut.height,
    }),
  )
  return [
    ...openings,
    ...(shape.bevel
      ? [
          {
            id: 'bevel',
            kind: 'chamfer' as const,
            width: shape.bevel,
            ...(shape.bevelDisabled ? {enabled: false} : {}),
          },
        ]
      : []),
    ...(shape.effects ?? []),
  ]
}

export function withoutBinding(
  shape: Shape,
  id: string,
  field?: string,
): Shape {
  if (!shape.bindings) return shape
  const bindings = shape.bindings.filter(
    (b) => b.id !== id || (field !== undefined && b.field !== field),
  )
  if (bindings.length === shape.bindings.length) return shape
  return {...shape, bindings: bindings.length ? bindings : undefined}
}

export function modifyStack(
  shape: Shape,
  id: string,
  action: 'toggle' | 'delete' | 1 | -1,
): Shape {
  const change = <T extends Switch>(list: T[]) => {
    const i = list.findIndex((item) => item.id === id)
    if (i < 0) return list
    if (action === 'toggle')
      return list.map((item) =>
        item.id === id ? {...item, enabled: !item.enabled} : item,
      )
    if (action === 'delete') return list.filter((item) => item.id !== id)
    const copy = list.slice()
    if (copy[i + action])
      [copy[i], copy[i + action]] = [copy[i + action], copy[i]]
    return copy
  }
  if (action === 'delete') shape = withoutBinding(shape, id)
  if (id === 'bevel' && typeof action === 'number') return shape
  if (id === 'bevel')
    return {
      ...shape,
      bevel: action === 'delete' ? undefined : shape.bevel,
      bevelDisabled: action === 'toggle' ? !shape.bevelDisabled : undefined,
    }
  if (shape.kind === 'box' && id.startsWith('opening'))
    return {...shape, openings: change(shape.openings ?? [])}
  return {...shape, effects: change(shape.effects ?? [])}
}
export const maxEffects = 32
type NewEffect<T = Effect> = T extends Switch ? Omit<T, keyof Switch> : never
// Disabled dependants may still name a deleted source. Never silently
// reconnect them to an unrelated operation or opening when allocating ids.
export function reservedIds(effects: Effect[]) {
  const ids = new Set(effects.map((e) => e.id))
  for (const e of effects)
    if ('refs' in e)
      for (const key of e.refs ?? []) {
        for (const step of key.split('/')) ids.add(step.split(':', 1)[0])
        // Bevel patches and intersections can depend on several source points.
        for (const name of key.match(/opening[0-9]+|op[0-9]+|p[0-9]+/g) ?? [])
          ids.add(name)
      }
  return ids
}
export function appendEffect(shape: Shape, effect: NewEffect): Shape {
  const effects = shape.effects ?? []
  let n = 1
  const reserved = reservedIds(effects)
  while (reserved.has('op' + n)) n++
  return {
    ...shape,
    effects: [...effects, {...effect, id: 'op' + n, enabled: true}],
  }
}
export function profileXZ(shape: Shape, size: Dimensions) {
  if (shape.kind === 'profile') return shape.points.flatMap(({x, z}) => [x, z])
  const x = size.width / 2,
    z = size.depth / 2
  return [-x, -z, x, -z, x, z, -x, z]
}
function isGenerator(effect: Effect) {
  return generatorKinds.some((kind) => kind === effect.kind)
}
export function generator(shape: Shape) {
  return shape.effects?.find((e) => e.enabled && isGenerator(e))
}
// Generated sections have no extrusion height. Profile width/depth are
// measured from the authored points rather than independently animatable.
export function animatedDimension(shape: Shape, key: string) {
  if (shape.kind === 'mesh') return false
  if (key === 'height') return !generator(shape)
  return shape.kind === 'box' && (key === 'width' || key === 'depth')
}
// Section generators consume the unmodified footprint. All later steps
// consume the previous mesh. Resolve geometric dependencies in the worker.
export function stackConflict(shape: Shape) {
  const gen = generator(shape)
  if (!gen) return
  if (shape.kind === 'mesh') return gen.id
  if (
    (shape.bevel && !shape.bevelDisabled) ||
    (shape.kind === 'box' && shape.openings?.some((o) => o.enabled))
  )
    return gen.id
  const active = shape.effects!.filter((e) => e.enabled)
  return active.slice(1).find(isGenerator)?.id
}
// A clamped knot vector has degree+1 copies at either end. Interior
// knots stay editable even after the document has been serialized.
export function uniformKnots(count: number, degree: number) {
  if (
    !Number.isInteger(count) ||
    !Number.isInteger(degree) ||
    count < 3 ||
    count > 32 ||
    degree < 2 ||
    degree > 5 ||
    degree >= count
  )
    return []
  return Array.from({length: count + degree + 1}, (_, i) =>
    Math.max(0, Math.min(1, (i - degree) / (count - degree))),
  )
}
function validPivot(pivot: SelectionPivot, count: number) {
  if (!pivot || Object.keys(pivot).length !== 2 || !Array.isArray(pivot.values))
    return false
  const {kind, values} = pivot
  if (kind === 'cursor')
    return (
      values.length === 3 &&
      values.every((x) => Number.isFinite(x) && Math.abs(x) <= 100000)
    )
  if (values.length !== count || !values.every(Number.isInteger)) return false
  if (kind === 'active')
    return values.includes(1) && values.every((x) => x === 1 || x === 0)
  const groups = new Set(values).size
  return kind === 'individual' && values.every((x) => x >= 0 && x < groups)
}
function validEncodedImport(data: string) {
  if (!data.length || data.length > maxAssetUnits || data.length % 4 !== 0)
    return false
  if (assetBytes(data) > maxImportBytes) return false
  const end =
    data.length - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0)
  for (let i = 0; i < end; i++) {
    const c = data.charCodeAt(i)
    if (
      (c >= 65 && c <= 90) ||
      (c >= 97 && c <= 122) ||
      (c >= 48 && c <= 57) ||
      c === 43 ||
      c === 47
    )
      continue
    return false
  }
  return true
}

export function validEffect(effect: Effect, resource?: Uint8Array) {
  const coords = (v: number[]) =>
    Array.isArray(v) &&
    v.length % 3 === 0 &&
    v.every((x) => Number.isFinite(x) && Math.abs(x) <= 100000)
  if (
    !effect ||
    typeof effect.id !== 'string' ||
    !/^op[1-9][0-9]{0,8}$/.test(effect.id) ||
    typeof effect.enabled !== 'boolean'
  )
    return false
  let keys = Object.keys(effect).length
  if ('anchors' in effect && effect.refs !== undefined) {
    if (
      !Array.isArray(effect.refs) ||
      effect.refs.length * 3 !== effect.anchors?.length ||
      !effect.refs.every((k) => validReference(k, maxEffects))
    )
      return false
    keys--
  }
  if (
    (effect.kind === 'shell' || effect.kind === 'faceDetail') &&
    effect.selector !== undefined
  ) {
    if (
      typeof effect.selector !== 'string' ||
      !/^[a-z][a-z0-9_]{0,47}$/.test(effect.selector) ||
      effect.refs !== undefined ||
      (effect.kind === 'faceDetail' && effect.parts !== undefined)
    )
      return false
    keys--
  }
  if (
    (effect.kind === 'mirror' ||
      effect.kind === 'linearArray' ||
      effect.kind === 'radialArray') &&
    'tilt' in effect
  ) {
    if (
      !Array.isArray(effect.tilt) ||
      effect.tilt.length !== 2 ||
      !effect.tilt.every((v) => Number.isFinite(v) && Math.abs(v) <= 360)
    )
      return false
    keys--
  }
  const metric = (v: number) => Number.isFinite(v) && Math.abs(v) <= 10000
  const axis = (v: Axis) => ['X', 'Y', 'Z'].includes(v)
  const segments = (n: number, max: number) =>
    Number.isInteger(n) && n >= 3 && n <= max
  const count = (n: number) => Number.isInteger(n) && n >= 2 && n <= 128
  if (
    (effect.kind === 'move' ||
      effect.kind === 'rotate' ||
      effect.kind === 'scale') &&
    effect.radius !== undefined
  ) {
    if (!validLength(effect.radius)) return false
    keys--
  }
  switch (effect.kind) {
    case 'meshEdit': {
      const {op, anchors, amount, parts} = effect
      if (
        !meshEditOps.includes(op) ||
        !coords(anchors) ||
        !anchors.length ||
        anchors.length > maxTriangles * 9
      )
        return false
      if (faceEdit(op))
        return (
          keys === 6 &&
          Array.isArray(parts) &&
          parts.length >= (op === 'deleteFaces' ? 1 : 2) &&
          parts.length <= 64 &&
          parts.every((n) => Number.isInteger(n) && n >= 3) &&
          parts.reduce((a, b) => a + b, 0) * 3 === anchors.length
        )
      if (edgeEdit(op) && anchors.length % 6) return false
      if (op === 'knife')
        return (
          keys === 5 &&
          !effect.refs &&
          anchors.length >= 6 &&
          anchors.length <= 512 * 3
        )
      if (op === 'mergeDistance')
        return (
          keys === 6 &&
          anchors.length >= 6 &&
          amount !== undefined &&
          Number.isFinite(amount) &&
          amount > 0 &&
          amount <= 10000
        )
      if (op === 'subdivideEdges')
        return (
          keys === 6 &&
          amount !== undefined &&
          Number.isInteger(amount) &&
          amount >= 1 &&
          amount <= 8
        )
      if (op === 'vertexSlide' || op === 'edgeSlide')
        return (
          keys === 6 &&
          amount !== undefined &&
          Number.isFinite(amount) &&
          amount !== 0 &&
          Math.abs(amount) < 1
        )
      return keys === 5
    }
    case 'constraint':
      return (
        keys === 8 &&
        typeof effect.source === 'string' &&
        !!effect.source.trim() &&
        effect.source.length <= 512 &&
        axis(effect.axis) &&
        ['above', 'below', 'center', 'min', 'max'].includes(effect.mode) &&
        metric(effect.gap) &&
        Array.isArray(effect.bounds) &&
        effect.bounds.length === 6 &&
        effect.bounds.every(metric) &&
        effect.bounds.slice(0, 3).every((v, i) => v <= effect.bounds[i + 3])
      )
    case 'operation':
      return keys === 5 && validOperation(effect)
    case 'recipe': {
      const {code, asset} = effect
      if (
        typeof code !== 'string' ||
        !code.trim() ||
        code.length > 8192 ||
        hasFileAccess(code) ||
        code.includes('\0')
      )
        return false
      if (asset === undefined) return keys === 4
      return (
        keys === 5 &&
        !!asset &&
        typeof asset === 'object' &&
        Object.keys(asset).length === 2 &&
        ['glb', 'obj', 'stl'].includes(asset.format) &&
        typeof asset.data === 'string' &&
        (resource
          ? resource.length > 0 &&
            resource.length <= maxImportBytes &&
            asset.data === 'sha256:' + geometryId(resource)
          : importLength(asset) !== undefined ||
            validRawAsset(asset.data) ||
            validEncodedImport(asset.data))
      )
    }
    case 'mirror':
      return (
        keys === 6 &&
        axis(effect.axis) &&
        metric(effect.offset) &&
        typeof effect.keep === 'boolean'
      )
    case 'linearArray':
      return (
        keys === 6 &&
        axis(effect.axis) &&
        count(effect.count) &&
        metric(effect.spacing) &&
        Math.abs(effect.spacing) >= 0.001
      )
    case 'radialArray':
      return (
        keys === 7 &&
        axis(effect.axis) &&
        count(effect.count) &&
        validLength(effect.radius) &&
        Number.isFinite(effect.step) &&
        Math.abs(effect.step) >= 0.001 &&
        Math.abs(effect.step) * (effect.count - 1) < 360
      )
    case 'nurbsSweep': {
      if (
        keys !== 8 ||
        !segments(effect.segments, 64) ||
        !coords(effect.path) ||
        !effect.path.every(metric)
      )
        return false
      const count = 1 + effect.path.length / 3
      const {degree, weights, knots} = effect
      return (
        count >= 3 &&
        count <= 32 &&
        Number.isInteger(degree) &&
        degree >= 2 &&
        degree <= 5 &&
        degree < count &&
        Array.isArray(weights) &&
        weights.length === count &&
        weights.every((w) => Number.isFinite(w) && w >= 0.001 && w <= 1000) &&
        Array.isArray(knots) &&
        knots.length === count + degree + 1 &&
        knots.every((u, i) =>
          i <= degree
            ? u === 0
            : i >= count
              ? u === 1
              : Number.isFinite(u) && u > knots[i - 1] && u < 1,
        )
      )
    }
    case 'compositeSweep':
      return (
        keys === 5 &&
        segments(effect.segments, 64) &&
        coords(effect.path) &&
        effect.path.length >= 18 &&
        effect.path.length <= 72 &&
        effect.path.length % 9 === 0 &&
        effect.segments >= effect.path.length / 3 &&
        effect.path.every(metric)
      )
    case 'bezierSweep':
    case 'arcSweep':
      return (
        keys === 5 &&
        segments(effect.segments, 64) &&
        Array.isArray(effect.path) &&
        effect.path.length === (effect.kind === 'bezierSweep' ? 9 : 6) &&
        effect.path.every(metric)
      )
    case 'revolve':
      return (
        keys === 6 &&
        segments(effect.segments, 128) &&
        metric(effect.radius) &&
        effect.radius >= 0 &&
        Number.isFinite(effect.angle) &&
        effect.angle > 0 &&
        effect.angle <= 360
      )
    case 'sweep':
      return (
        keys === 4 &&
        coords(effect.path) &&
        effect.path.length >= 3 &&
        effect.path.length <= 192 &&
        effect.path.every(metric)
      )
    case 'loft':
      return (
        keys === 4 &&
        Array.isArray(effect.levels) &&
        effect.levels.length >= 1 &&
        effect.levels.length <= 64 &&
        effect.levels.every(
          (l, i) =>
            !!l &&
            typeof l === 'object' &&
            Object.keys(l).length === ('points' in l ? 6 : 5) &&
            metric(l.x) &&
            metric(l.z) &&
            validLength(l.y) &&
            l.y - (effect.levels[i - 1]?.y ?? 0) >= 0.0009999 &&
            validLength(l.sx) &&
            validLength(l.sz) &&
            (l.points === undefined ||
              (Array.isArray(l.points) &&
                l.points.length >= 6 &&
                l.points.length <= 8192 &&
                l.points.length % 2 === 0 &&
                l.points.every(metric))),
        )
      )

    case 'shell':
      return (
        keys === 5 &&
        coords(effect.anchors) &&
        (effect.anchors.length >= 9 ||
          (effect.anchors.length === 0 && effect.selector !== undefined)) &&
        effect.anchors.length <= maxTriangles * 9 &&
        validLength(effect.thickness)
      )
    case 'fillet':
      return (
        keys === 6 &&
        coords(effect.anchors) &&
        effect.anchors.length >= 6 &&
        effect.anchors.length <= 384 &&
        effect.anchors.length % 6 === 0 &&
        validLength(effect.radius) &&
        Number.isInteger(effect.segments) &&
        effect.segments >= 1 &&
        effect.segments <= 16
      )
    case 'facePaint':
      return (
        keys === 7 &&
        coords(effect.anchors) &&
        effect.anchors.length <= maxTriangles * 9 &&
        Array.isArray(effect.parts) &&
        effect.parts.length >= 1 &&
        effect.parts.length <= 64 &&
        effect.parts.every((n) => Number.isInteger(n) && n >= 3) &&
        effect.parts.reduce((a, b) => a + b, 0) * 3 === effect.anchors.length &&
        Array.isArray(effect.color) &&
        effect.color.length === 3 &&
        effect.color.every((v) => Number.isFinite(v) && v >= 0 && v <= 1) &&
        typeof effect.material === 'boolean'
      )
    case 'duplicateFaces':
      return (
        keys === 6 &&
        coords(effect.anchors) &&
        Array.isArray(effect.parts) &&
        effect.parts.length >= 1 &&
        effect.parts.length <= 64 &&
        effect.parts.every((n) => Number.isInteger(n) && n >= 3) &&
        effect.parts.reduce((sum, n) => sum + n, 0) * 3 ===
          effect.anchors.length &&
        Array.isArray(effect.delta) &&
        effect.delta.length === 3 &&
        effect.delta.every(metric) &&
        effect.delta.some(Boolean)
      )
    case 'faceDetail':
      if (effect.parts !== undefined) {
        if (
          !Array.isArray(effect.parts) ||
          effect.parts.length < 2 ||
          effect.parts.length > 64 ||
          !effect.parts.every((n) => Number.isInteger(n) && n >= 3) ||
          effect.parts.reduce((sum, n) => sum + n, 0) * 3 !==
            effect.anchors?.length
        )
          return false
        keys--
      }
      return (
        keys === 6 &&
        coords(effect.anchors) &&
        (effect.anchors.length >= 9 ||
          (effect.anchors.length === 0 && effect.selector !== undefined)) &&
        (effect.inset === 0 || validLength(effect.inset)) &&
        (effect.depth === 0 || validLength(effect.depth)) &&
        effect.inset + effect.depth > 0
      )
    case 'edgeBevel':
      return (
        keys === 5 &&
        coords(effect.anchors) &&
        effect.anchors.length === 6 &&
        validLength(effect.width)
      )
    case 'boolean':
      if (effect.source !== undefined) {
        if (
          typeof effect.source !== 'string' ||
          !effect.source.trim() ||
          effect.source.length > 512
        )
          return false
        keys--
      }
      return (
        keys === 5 &&
        booleanOps.includes(effect.operation) &&
        coords(effect.triangles) &&
        effect.triangles.length >= 36 &&
        effect.triangles.length <= maxTriangles * 9 &&
        effect.triangles.length % 9 === 0
      )
    case 'bevelEdges':
      return (
        keys === 5 &&
        coords(effect.anchors) &&
        effect.anchors.length >= 12 &&
        effect.anchors.length <= 384 &&
        effect.anchors.length % 6 === 0 &&
        validLength(effect.width)
      )
    case 'loopCut':
      return (
        keys === 5 &&
        coords(effect.anchors) &&
        effect.anchors.length === 6 &&
        Number.isFinite(effect.ratio) &&
        effect.ratio >= 0.01 &&
        effect.ratio <= 0.99
      )
    case 'bridge':
      return (
        keys === 5 &&
        coords(effect.anchors) &&
        Number.isInteger(effect.firstSize) &&
        effect.firstSize >= 3 &&
        effect.firstSize <= maxTriangles &&
        effect.anchors.length >= 3 * (effect.firstSize + 3)
      )
    case 'weld':
    case 'split':
      return keys === 4 && coords(effect.anchors) && effect.anchors.length === 6
    case 'planeCut':
      return keys === 5 && axis(effect.axis) && metric(effect.offset)
    case 'rotate':
    case 'scale':
      if (effect.basis !== undefined) {
        if (!coords(effect.basis) || effect.basis.length !== 9) return false
        const [a, b, c, d, e, f, g, h, i] = effect.basis
        if (
          a * (e * i - f * h) - d * (b * i - c * h) + g * (b * f - c * e) ===
          0
        )
          return false
        keys--
      }
      if (effect.pivot !== undefined) {
        if (!validPivot(effect.pivot, effect.anchors?.length / 3)) return false
        keys--
      }
      return (
        keys === 6 &&
        coords(effect.anchors) &&
        effect.anchors.length >= (effect.pivot?.kind === 'cursor' ? 3 : 6) &&
        effect.anchors.length <= maxTriangles * 9 &&
        (effect.kind === 'rotate'
          ? axis(effect.axis) &&
            metric(effect.angle) &&
            Math.abs(effect.angle) < 360 &&
            effect.angle !== 0
          : scaleAxes.includes(effect.axis) &&
            validLength(effect.factor) &&
            effect.factor !== 1)
      )
    case 'move':
      return (
        keys === 5 &&
        coords(effect.anchors) &&
        effect.anchors.length > 0 &&
        effect.anchors.length <= maxTriangles * 9 &&
        coords(effect.delta) &&
        effect.delta.length === 3 &&
        effect.delta.some((n) => n !== 0)
      )
    default:
      return false
  }
}

export function encode(shape: Shape) {
  return serialize(shape, true)
}

type Stack = ReturnType<typeof modifierStack>
function serialize(
  shape: Shape,
  persist: boolean,
  stack = modifierStack(shape),
) {
  const base =
    shape.kind === 'mesh'
      ? {
          kind: 'mesh',
          id: 'mesh',
          data: shape.editable ? undefined : shape.data,
          sources: shape.sources,
          editable: shape.editable,
          editableSource: shape.editableSource,
        }
      : shape.kind === 'box'
        ? {
            id: 'box',
            kind: 'box',
            size: dimensions.map((bind) => ({bind})),
            anchor: 'bottomCenter',
          }
        : {
            id: 'profile',
            kind: 'profileExtrusion',
            plane: 'XZ',
            height: {bind: 'height'},
            points: shape.points.map(({id, x, z}) => ({id, x, z})),
          }
  return JSON.stringify({
    ...common,
    base: {...base, offset: shape.offset, wires: shape.wires},
    modifiers: persist
      ? stack.map((m) =>
          m.kind === 'recipe' && m.asset
            ? {...m, asset: storedImport(m.asset)}
            : m,
        )
      : stack,
    bindings: shape.bindings,
    slots,
  })
}
export const boxDocument = encode(box)
export const validLength = (n: number) =>
  Number.isFinite(n) && n >= 0.001 && n <= 10000
export function validSize(size: Dimensions) {
  return !!size && dimensions.every((k) => validLength(size[k]))
}
export function validOpening(cut: Opening) {
  return (
    typeof cut.id === 'string' &&
    /^opening[0-9]{2,12}$/.test(cut.id) &&
    typeof cut.enabled === 'boolean' &&
    validLength(cut.width) &&
    validLength(cut.height) &&
    Number.isFinite(cut.centerX) &&
    Math.abs(cut.centerX) <= 10000 &&
    (cut.bottom === 0 || validLength(cut.bottom))
  )
}
export const maxOpenings = 64
export function fits(size: Dimensions, cuts: Opening[]) {
  if (cuts.length > maxOpenings) return false
  return cuts.every((cut, i) => {
    if (!validOpening(cut)) return false
    if (!cut.enabled) return true
    const left = cut.centerX - cut.width / 2,
      right = cut.centerX + cut.width / 2
    if (
      left < -size.width / 2 + 0.001 ||
      right > size.width / 2 - 0.001 ||
      cut.bottom + cut.height > size.height - 0.001
    )
      return false
    return cuts
      .slice(0, i)
      .every(
        (other) =>
          !other.enabled ||
          right + 0.001 <= other.centerX - other.width / 2 ||
          other.centerX + other.width / 2 + 0.001 <= left ||
          cut.bottom + cut.height + 0.001 <= other.bottom ||
          other.bottom + other.height + 0.001 <= cut.bottom,
      )
  })
}

export function addOpening(
  size: Dimensions,
  cuts: Opening[],
  window: boolean,
  pickedX?: number,
  effects: Effect[] = [],
) {
  const reserved = reservedIds(effects)
  for (const cut of cuts) reserved.add(cut.id)
  let n = 1
  while (reserved.has('opening' + String(n).padStart(2, '0'))) n++
  const cut: Opening = {
    id: 'opening' + String(n).padStart(2, '0'),
    enabled: true,
    width: Math.min(1, size.width * 0.6),
    height: Math.min(window ? 1.2 : 2.25, size.height * (window ? 0.4 : 0.75)),
    centerX: 0,
    bottom: window ? Math.min(0.9, size.height * 0.3) : 0,
  }
  // Keep a picked point on its wall. Without a pick, try the centre and
  // then the space on either side of each existing opening.
  const limit = Math.max(0, (size.width - cut.width) / 2 - 0.01)
  const centers =
    pickedX !== undefined
      ? [Math.max(-limit, Math.min(limit, Math.round(pickedX * 100) / 100))]
      : [
          0,
          ...cuts.flatMap((c) => {
            const step = (c.width + cut.width) / 2
            return [0.1, 0.002].flatMap((gap) => [
              c.centerX + step + gap,
              c.centerX - step - gap,
            ])
          }),
        ]
  for (const centerX of centers) {
    cut.centerX = centerX
    if (fits(size, [...cuts, cut])) break
  }
  return cut
}
function matches(value: unknown, shape: unknown): boolean {
  if (!shape || typeof shape !== 'object') return value === shape
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) !== Array.isArray(shape)
  )
    return false
  return (
    Object.keys(value).length === Object.keys(shape).length &&
    Object.entries(shape).every(([k, v]) =>
      matches((value as Record<string, unknown>)[k], v),
    )
  )
}
export function validPoints(points: Point[]) {
  return (
    Array.isArray(points) &&
    points.length >= 3 &&
    points.length <= 4096 &&
    points.every(
      (p) =>
        p &&
        typeof p.id === 'string' &&
        /^p[0-9]{1,12}$/.test(p.id) &&
        Number.isFinite(p.x) &&
        Number.isFinite(p.z) &&
        Math.max(Math.abs(p.x), Math.abs(p.z)) <= 10000,
    ) &&
    new Set(points.map((p) => p.id)).size === points.length
  )
}
type StoredDocument = {
  modifiers?: {kind?: string; asset?: {data?: unknown}}[]
  base?: {editableSource?: unknown; sources?: StoredSources}
}
type StoredSources = {
  parts?: {document?: unknown; sources?: StoredSources}[]
}

function measureDocument(document: string, data: StoredDocument) {
  let units = document.length
  let bytes = 0
  const documents = [data]
  const sources: StoredSources[] = []
  const queueDocument = (value: unknown) => {
    if (typeof value === 'string') documents.push(JSON.parse(value))
  }
  while (documents.length || sources.length) {
    const entry = documents.pop()
    if (entry) {
      if (Array.isArray(entry.modifiers)) {
        for (const effect of entry.modifiers) {
          const asset =
            effect?.kind === 'recipe' ? effect.asset?.data : undefined
          if (typeof asset === 'string') {
            bytes += importLength(effect.asset!) ?? assetBytes(asset)
            units -= asset.length
          }
        }
      }
      queueDocument(entry.base?.editableSource)
      if (entry.base?.sources) sources.push(entry.base.sources)
    } else {
      const source = sources.pop()
      if (Array.isArray(source?.parts)) {
        for (const part of source.parts) {
          queueDocument(part?.document)
          if (part?.sources) sources.push(part.sources)
        }
      }
    }
  }
  return {units, bytes}
}

export function remainingImportBytes(shape: Shape) {
  const modifiers = modifierStack(shape)
  const document = serialize(shape, false, modifiers)
  return Math.max(
    0,
    maxImportBytes -
      measureDocument(document, {...JSON.parse(document), modifiers}).bytes,
  )
}

export function documentUnits(document: string) {
  return measureDocument(document, JSON.parse(document)).units
}

export function withinDocumentBudget(document: string) {
  if (document.length > maxRuntimeDocumentUnits) return false
  try {
    const {units, bytes} = measureDocument(document, JSON.parse(document))
    return units <= maxDocumentUnits && bytes <= maxImportBytes
  } catch {
    return false
  }
}

// Round-trip only known fields. Never silently drop an unknown modifier.
export function decode(document: string): Shape | undefined {
  return parseDocument(document)
}

// Validate edits with an ephemeral, position-scoped resource table. Never
// resolve addresses in unrelated documents (including nested source stacks).
export function detachShape(shape: Shape) {
  const stack = modifierStack(shape)
  return parseDocument(serialize(shape, false, stack), stack)
}

function parseDocument(document: string, stack?: Stack): Shape | undefined {
  if (document === boxDocument) return box
  if (typeof document !== 'string' || document.length > maxRuntimeDocumentUnits)
    return
  try {
    const data = JSON.parse(document)
    if (stack) {
      for (const [i, m] of stack.entries()) {
        if (m.kind !== 'recipe' || !m.asset || !importLength(m.asset)) continue
        if (!matches(data.modifiers[i].asset, m.asset)) return
        data.modifiers[i].asset = m.asset
      }
    }
    const {units, bytes} = measureDocument(document, data)
    if (units > maxDocumentUnits || bytes > maxImportBytes) return
    if (!Array.isArray(data.modifiers)) return
    const first = data.modifiers.findIndex((m: Effect) =>
      [
        ...patternKinds,
        'recipe',
        'operation',
        'constraint',
        'boolean',
        'move',
        'rotate',
        'scale',
        'planeCut',
        'meshEdit',
        'split',
        'shell',
        'fillet',
        'duplicateFaces',
        'faceDetail',
        'facePaint',
        'edgeBevel',
        'bevelEdges',
        'loopCut',
        'weld',
        'bridge',
      ].includes(m.kind),
    )
    const effects: Effect[] = first < 0 ? [] : data.modifiers.slice(first)
    if (
      effects.length > maxEffects ||
      !effects.every((e) => validEffect(e)) ||
      new Set(effects.map((e) => e.id)).size !== effects.length
    )
      return
    const base = first < 0 ? data.modifiers : data.modifiers.slice(0, first)
    const last = base.at(-1)
    const bevel = last?.kind === 'chamfer' ? last.width : undefined
    if (bevel !== undefined && !validLength(bevel)) return
    const modifiers = bevel ? base.slice(0, -1) : base
    const offset = data.base.offset
    if (
      offset !== undefined &&
      (!offset ||
        Object.keys(offset).length !== 3 ||
        ![offset.x, offset.y, offset.z].every(
          (v) => Number.isFinite(v) && Math.abs(v) <= 10000,
        ))
    )
      return
    let shape: Shape
    if (data.base.kind === 'mesh') {
      if (base.length) return
      if (data.base.editable !== undefined) {
        if (!validTopology(data.base.editable) || data.base.wires !== undefined)
          return
        shape = {kind: 'mesh', data: [[], [], []], editable: data.base.editable}
        const source = data.base.editableSource
        if (source !== undefined) {
          if (
            typeof source !== 'string' ||
            JSON.parse(source)?.base?.editable !== undefined ||
            !decode(source)
          )
            return
          shape.editableSource = source
        }
      } else {
        if (!validMesh(data.base.data)) return
        shape = {kind: 'mesh', data: data.base.data}
      }
      if (data.base.sources !== undefined) {
        if (!validSources(data.base.sources, decode)) return
        shape.sources = data.base.sources
      }
    } else if (data.base.kind === 'profileExtrusion') {
      if (!validPoints(data.base.points)) return
      shape = {kind: 'profile', points: data.base.points}
    } else {
      if (modifiers.length > maxOpenings) return
      const openings: Opening[] = modifiers.map(
        ({id, enabled, width, height, centerX, bottom}: Opening) => ({
          id,
          enabled,
          width,
          height,
          centerX,
          bottom,
        }),
      )
      if (
        !openings.every(validOpening) ||
        new Set(openings.map((c) => c.id)).size !== openings.length
      )
        return
      shape = openings.length ? {kind: 'box', openings} : box
    }
    if (data.base.wires !== undefined) {
      if (!isWires(data.base.wires)) return
      shape = {...shape, wires: data.base.wires}
    }
    if (offset) shape = {...shape, offset}
    if (bevel) shape = {...shape, bevel}
    if (bevel && last.enabled === false) shape = {...shape, bevelDisabled: true}
    if (effects.length) shape = {...shape, effects}
    if (data.bindings !== undefined)
      shape = evaluateBindings({...shape, bindings: data.bindings})
    if (!matches(data, JSON.parse(serialize(shape, false)))) return
    for (const effect of shape.effects ?? []) {
      if (effect.kind === 'recipe' && effect.asset)
        effect.asset = restoreImport(effect.asset)
    }
    return shape
  } catch {
    return
  }
}

export type Solid = {shape: Shape; size: Dimensions}
export function resolveBindings(solid: Solid): Solid {
  if (solid.shape.bindings === undefined) return solid
  return {...solid, shape: evaluateBindings(solid.shape, solid.size)}
}
export function profile(points: Point[], height: number): Solid {
  const x = points.map((p) => p.x),
    z = points.map((p) => p.z)
  return {
    shape: {kind: 'profile', points},
    size: {
      width: Math.max(...x) - Math.min(...x),
      depth: Math.max(...z) - Math.min(...z),
      height,
    },
  }
}
