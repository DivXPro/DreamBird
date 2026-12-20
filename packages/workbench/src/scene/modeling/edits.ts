import {isWires} from './wires'
import {importLength} from './importBytes'
import {maxRuntimeDocumentUnits} from './limits'
import {BindingError} from './expressions'
import {emptyTopology, topologyShape} from './editable'
import {
  primitiveKinds,
  defaultSegments,
  primitiveSolid,
  segmentRange,
  type PrimitiveKind,
} from './primitiveModel'
import type {OperationValue} from './recipes'
import type {Constraint} from './topology'
import {hashString} from '../assetLibrary/hash'
import {
  detachShape,
  booleanOps,
  type BooleanOp,
  faceEdit,
  dimensions,
  initialSize,
  encode,
  maxEffects,
  maxOpenings,
  modifierStack,
  modifyStack,
  patternKinds,
  profile,
  reservedIds,
  resolveBindings,
  withoutBinding,
  stackConflict,
  validEffect,
  validLength,
  validOpening,
  validPoints,
  validSize,
  type Effect,
  type Level,
  type Opening,
  type Point,
  type Shape,
  type Solid,
} from './document'
import {type ReferenceFrame, referenceSelection} from './references'

type CutterResolver = (input: {operand: string} | {source: string}) => {
  source: string
  triangles: number[]
}
type LinkResolver = (id: string) => Pick<Constraint, 'source' | 'bounds'>
type ConstraintInput = Omit<Constraint, 'source' | 'bounds'> & {
  relativeTo: string
}

export const maxBatch = 64
export const supportedModifiers = [
  'rectOpening',
  'chamfer',
  ...patternKinds,
  'recipe',
  'operation',
  'constraint',
  'shell',
  'fillet',
  'move',
  'rotate',
  'scale',
  'planeCut',
  'faceDetail',
  'duplicateFaces',
  'facePaint',
  'meshEdit',
  'edgeBevel',
  'bevelEdges',
  'loopCut',
  'weld',
  'bridge',
  'split',
] as const

export type ModelingBase =
  | {kind: 'mesh'}
  | {
      kind: 'primitive'
      primitive: PrimitiveKind
      size: number
      height: number
      segments?: number
      text?: string
    }
  | {
      id: 'box'
      kind: 'box'
      size: [number, number, number]
      anchor: 'bottomCenter'
    }
  | {
      id: 'profile'
      kind: 'profileExtrusion'
      points: Point[]
      height: number
      plane: 'XZ'
    }

type Modifier =
  | (Opening & {
      kind: 'rectOpening'
      face: {owner: 'box'; role: 'front'; cardinality: 'one'}
    })
  | {id: 'bevel'; kind: 'chamfer'; width: number; enabled?: boolean}
  | Exclude<Effect, {kind: 'boolean'}>

export type ModelingOp =
  | {op: 'duplicateModifier'; id: string; newId: string}
  | {
      op: 'boolean'
      id: string
      operand: string
      operation: BooleanOp
      linked: boolean
    }
  | {op: 'setBooleanOperand'; id: string; operand: string; linked: boolean}
  | {op: 'freeze'; id: string}
  | {op: 'wires'; vertices: number[][]; edges: number[][]}
  | {op: 'bindParam'; id: string; field: string; expression: string | null}
  | {op: 'append'; modifier: Modifier | ConstraintInput}
  | {
      op: 'setParam'
      id: string
      field: string
      value:
        | number
        | string
        | boolean
        | number[]
        | Point[]
        | Level[]
        | OperationValue[]
    }
  | {op: 'setEnabled'; id: string; enabled: boolean}
  | {op: 'move'; id: string; direction: 1 | -1}
  | {op: 'remove'; id: string}
  | {
      op: 'reselect'
      id: string
      anchors: number[]
      refs?: string[]
      selector?: string
      parts?: number[]
      firstSize?: number
    }

export class ModelingEditError extends Error {
  constructor(
    readonly details: {
      field: string
      reason: string
      nodeId?: string
      index?: number
    },
  ) {
    super(`Invalid modeling input (${details.field}): ${details.reason}`)
    this.name = 'ModelingEditError'
  }
}

function check(
  ok: unknown,
  field: string,
  nodeId?: string,
  reason = 'invalid value',
): asserts ok {
  if (!ok) throw new ModelingEditError({field, nodeId, reason})
}

// Both the in-process API and the JSON bridge accept only bounded, plain data.
// Copy inputs without invoking getters, exposing live arrays or executing toJSON.
export function copyInput(input: unknown) {
  let remaining = maxRuntimeDocumentUnits
  function copy(value: unknown, depth: number): unknown {
    check(
      depth <= 8 && --remaining >= 0,
      'input',
      undefined,
      'input too large or nested',
    )
    if (typeof value === 'string') {
      remaining -= value.length
      check(remaining >= 0, 'input', undefined, 'input too large')
      return value
    }
    if (typeof value === 'boolean' || Number.isFinite(value)) return value
    check(value && typeof value === 'object', 'input')
    if (importLength(value)) return value
    const array = Array.isArray(value)
    const proto = Object.getPrototypeOf(value)
    check(
      array
        ? proto === Array.prototype
        : proto === Object.prototype || proto === null,
      'input',
    )
    const keys = Object.keys(value)
    check(
      keys.length <= remaining && (!array || keys.length === value.length),
      'input',
    )
    const entries = keys.map((key, i) => {
      check(
        array ? key === String(i) : /^[a-zA-Z][a-zA-Z0-9]{0,31}$/.test(key),
        'input',
      )
      const prop = Object.getOwnPropertyDescriptor(value, key)
      check(prop && 'value' in prop, 'input')
      // Only bindParam has an explicit null (detach) operation.
      if (
        key === 'expression' &&
        prop.value === null &&
        Object.getOwnPropertyDescriptor(value, 'op')?.value === 'bindParam'
      )
        return [key, null] as const
      return [key, copy(prop.value, depth + 1)] as const
    })
    return array ? entries.map((e) => e[1]) : Object.fromEntries(entries)
  }
  return copy(input, 0)
}

function fields(value: unknown, required: string[], optional: string[] = []) {
  check(value && typeof value === 'object' && !Array.isArray(value), 'input')
  const keys = Object.keys(value)
  for (const k of required)
    check(keys.includes(k), k, undefined, 'missing field')
  for (const k of keys)
    check(
      required.includes(k) || optional.includes(k),
      k,
      undefined,
      'unexpected field',
    )
}

function fromProfile(points: Point[], height: number) {
  check(validPoints(points), 'points', 'profile')
  for (const p of points) fields(p, ['id', 'x', 'z'])
  const solid = profile(points, height)
  check(validSize(solid.size), 'size', 'profile')
  return solid
}

export function createSolid(input: unknown): Solid {
  const base = copyInput(input) as ModelingBase
  if (base.kind === 'mesh') {
    fields(base, ['kind'])
    return {size: {...initialSize}, shape: topologyShape(emptyTopology())}
  }
  if (base.kind === 'primitive') {
    const kind = base.primitive
    check(primitiveKinds.includes(kind), 'primitive')
    fields(
      base,
      ['kind', 'primitive', 'size', 'height'],
      kind === 'text3d' ? ['text'] : ['segments'],
    )
    const segments = base.segments ?? defaultSegments(kind)
    const {minSegments, maxSegments} = segmentRange(kind)
    check(
      Number.isInteger(segments) &&
        segments >= minSegments &&
        segments <= maxSegments,
      'segments',
    )
    if (base.text !== undefined)
      check(typeof base.text === 'string' && base.text.length > 0, 'text')
    try {
      return primitiveSolid(
        kind,
        {width: base.size, depth: base.size, height: base.height},
        segments,
        base.text,
      )
    } catch {
      throw new ModelingEditError({
        field: 'base',
        reason: 'invalid primitive parameters',
      })
    }
  }
  if (base.kind === 'box') {
    fields(base, ['id', 'kind', 'anchor', 'size'])
    check(base.id === 'box', 'id')
    check(base.anchor === 'bottomCenter', 'anchor', 'box')
    check(Array.isArray(base.size) && base.size.length === 3, 'size', 'box')
    const [width, height, depth] = base.size
    const size = {width, height, depth}
    check(validSize(size), 'size', 'box')
    return {shape: {kind: 'box'}, size}
  }
  check(base.kind === 'profileExtrusion', 'kind')
  fields(base, ['id', 'kind', 'height', 'points', 'plane'])
  check(base.id === 'profile', 'id')
  check(base.plane === 'XZ', 'plane', 'profile')
  return fromProfile(base.points, base.height)
}

export function inspectBase({
  shape,
  size: {width, height, depth},
}: Solid): ModelingBase | {id: 'mesh'; kind: 'mesh'; triangles: number} {
  if (shape.kind === 'mesh')
    return {
      id: 'mesh',
      kind: 'mesh',
      triangles:
        shape.editable?.faces.reduce((n, f) => n + f.vertices.length - 2, 0) ??
        shape.data[1].length,
    }
  return shape.kind === 'box'
    ? {
        kind: 'box',
        id: 'box',
        size: [width, height, depth],
        anchor: 'bottomCenter',
      }
    : {
        kind: 'profileExtrusion',
        id: 'profile',
        plane: 'XZ',
        height,
        points: shape.points.map((p) => ({...p})),
      }
}

// Use the persisted representation. Sort object fields recursively, preserving
// stack and point order. JSON normalizes -0 to 0 just as project storage does.
export function inputHash({shape, size}: Solid) {
  const canonical = JSON.stringify(
    [JSON.parse(encode(shape)), dimensions.map((k) => size[k])],
    (_, value: unknown) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(
            Object.entries(value).sort(([a], [b]) =>
              a < b ? -1 : a > b ? 1 : 0,
            ),
          )
        : value,
  )
  return hashString(canonical)
}

type Item = ReturnType<typeof modifierStack>[number]
const paramFields = [
  'code',
  'color',
  'material',
  'tilt',
  'width',
  'height',
  'centerX',
  'bottom',
  'axis',
  'offset',
  'keep',
  'spacing',
  'count',
  'radius',
  'amount',
  'step',
  'path',
  'segments',
  'knots',
  'weights',
  'degree',
  'angle',
  'levels',
  'thickness',
  'delta',
  'factor',
  'depth',
  'inset',
  'ratio',
  'operation',
]

function update<T extends {id: string}>(list: T[] = [], item: T) {
  return list.some((m) => m.id === item.id)
    ? list.map((m) => (m.id === item.id ? item : m))
    : [...list, item]
}

function put({shape}: Solid, item: Item): Shape {
  const {id} = item
  if (item.kind === 'chamfer') {
    fields(item, ['id', 'kind', 'width'], ['enabled'])
    check(id === 'bevel', 'id', id)
    check(
      item.enabled === undefined || typeof item.enabled === 'boolean',
      'enabled',
      id,
    )
    check(validLength(item.width), 'width', id)
    return {...shape, bevel: item.width, bevelDisabled: item.enabled === false}
  }
  if (item.kind === 'rectOpening') {
    check(shape.kind === 'box', 'kind', id)
    const {face, kind, ...opening} = item
    fields(face, ['owner', 'role', 'cardinality'])
    check(
      face.owner === 'box' &&
        face.role === 'front' &&
        face.cardinality === 'one',
      'face',
      id,
    )
    fields(opening, ['id', 'width', 'height', 'centerX', 'bottom', 'enabled'])
    check(validOpening(opening), 'modifier', id)
    const openings = update(shape.openings, opening)
    check(openings.length <= maxOpenings, 'modifier', id, 'too many openings')
    return {...shape, openings}
  }
  check(validEffect(item), 'modifier', id)
  const effects = update(shape.effects, item)
  check(effects.length <= maxEffects, 'modifier', id, 'too many effects')
  return {...shape, effects}
}

function applyOne(
  solid: Solid,
  op: ModelingOp,
  reserved: Set<string>,
  link?: LinkResolver,
  cutter?: CutterResolver,
): Solid {
  const {shape, size} = solid
  if (op.op === 'wires') {
    fields(op, ['op', 'vertices', 'edges'])
    const {vertices, edges} = op
    check(
      !shape.editable && Array.isArray(vertices) && Array.isArray(edges),
      'wires',
    )
    if (!vertices.length && !edges.length)
      return {shape: {...shape, wires: undefined}, size}
    const wires = {vertices, edges}
    check(isWires(wires), 'wires')
    return {shape: {...shape, wires}, size}
  }
  if (op.op === 'append') {
    fields(op, ['op', 'modifier'])
    let item = op.modifier
    check(item && typeof item.id === 'string', 'modifier')
    if ('relativeTo' in item) {
      const {relativeTo, ...rest} = item
      check(
        link &&
          item.kind === 'constraint' &&
          typeof relativeTo === 'string' &&
          !('bounds' in item) &&
          !('source' in item),
        'relativeTo',
        item.id,
      )
      item = {...rest, ...link(relativeTo)}
    }
    check(
      !reserved.has(item.id),
      'id',
      item.id,
      'id is already used or reserved',
    )
    check(
      supportedModifiers.some((kind) => kind === item.kind),
      'kind',
      item.id,
    )
    reserved.add(item.id)
    return {size, shape: put(solid, item)}
  }

  const {id} = op
  check(typeof id === 'string', 'id')
  if (op.op === 'boolean' || op.op === 'setBooleanOperand') {
    const create = op.op === 'boolean'
    fields(
      op,
      create
        ? ['op', 'id', 'operand', 'operation', 'linked']
        : ['op', 'id', 'operand', 'linked'],
    )
    check(
      cutter && typeof op.operand === 'string' && op.operand.trim(),
      'operand',
      id,
    )
    check(typeof op.linked === 'boolean', 'linked', id)
    const old = shape.effects?.find((e) => e.id === id)
    if (create) {
      check(!reserved.has(id), 'id', id, 'id is already used or reserved')
      check(booleanOps.includes(op.operation), 'operation', id)
      reserved.add(id)
    } else check(old?.kind === 'boolean', 'id', id)
    const {source, triangles} = cutter({operand: op.operand})
    const item = create ? {operation: op.operation, enabled: true} : old
    check(item && 'operation' in item, 'id', id)
    return {
      size,
      shape: put(solid, {
        kind: 'boolean',
        id,
        operation: item.operation,
        enabled: item.enabled,
        triangles,
        ...(op.linked ? {source} : {}),
      }),
    }
  }
  if (op.op === 'bindParam') {
    fields(op, ['op', 'id', 'field', 'expression'])
    const {field, expression} = op
    check(typeof field === 'string', 'field', id)
    check(
      expression === null || typeof expression === 'string',
      'expression',
      id,
    )
    if (expression === null) {
      // Freeze the value at the current frame, even on a freshly loaded shape.
      const current = resolveBindings(solid).shape
      const detached = withoutBinding(current, id, field)
      check(detached !== current, field, id, 'parameter is not bound')
      return {size, shape: detached}
    }
    const bindings = [...(shape.bindings ?? [])]
    const index = bindings.findIndex((b) => b.id === id && b.field === field)
    bindings[index < 0 ? bindings.length : index] = {id, field, expression}
    return {size, shape: {...shape, bindings}}
  }
  if (op.op === 'setParam') {
    fields(op, ['op', 'id', 'field', 'value'])
    const {field, value} = op
    check(typeof field === 'string', 'field', id)
    if (id === shape.kind && shape.kind !== 'mesh') {
      if (shape.kind === 'profile' && field === 'points') {
        const result = fromProfile(value as Point[], size.height)
        const points = value as Point[]
        const current = new Set(shape.points.map((p) => p.id))
        for (const p of points) {
          check(
            current.has(p.id) || !reserved.has(p.id),
            'points',
            p.id,
            'point id is reserved',
          )
          reserved.add(p.id)
        }
        return {shape: {...shape, points}, size: result.size}
      }
      check(
        field === 'height' ||
          (shape.kind === 'box' && (field === 'width' || field === 'depth')),
        'field',
        id,
      )
      check(typeof value === 'number' && validLength(value), field, id)
      return {shape, size: {...size, [field]: value}}
    }
  }
  const stack = modifierStack(shape)
  const item = stack.find((m) => m.id === id)
  check(item, 'id', id, 'unknown modifier')
  switch (op.op) {
    case 'duplicateModifier': {
      fields(op, ['op', 'id', 'newId'])
      check(item.kind !== 'rectOpening' && item.kind !== 'chamfer', 'id', id)
      check(
        typeof op.newId === 'string' && !reserved.has(op.newId),
        'newId',
        id,
      )
      reserved.add(op.newId)
      return {size, shape: put(solid, {...item, id: op.newId, enabled: false})}
    }
    case 'freeze': {
      fields(op, ['op', 'id'])
      check(
        cutter && item.kind === 'boolean' && item.source,
        'id',
        id,
        'expected a linked boolean',
      )
      const {source, ...rest} = item
      const result = cutter({source})
      check(result.source === source, 'source', id, 'tool identity changed')
      return {size, shape: put(solid, {...rest, triangles: result.triangles})}
    }
    case 'setParam': {
      const {field, value} = op
      if (item.kind === 'constraint') {
        if (field === 'relativeTo') {
          check(link && typeof value === 'string', 'relativeTo', id)
          return {size, shape: put(solid, {...item, ...link(value)})}
        }
        check(
          ['gap', 'axis', 'mode'].includes(field),
          'field',
          id,
          'not a parameter of this modifier',
        )
        return {size, shape: put(solid, {...item, [field]: value})}
      }
      if (item.kind === 'operation') {
        check(
          Object.prototype.hasOwnProperty.call(item.params, field),
          'field',
          id,
          'not a parameter of this modifier',
        )
        return {
          size,
          shape: put(solid, {
            ...item,
            params: {...item.params, [field]: value as OperationValue},
          }),
        }
      }
      check(
        paramFields.includes(field) &&
          (Object.prototype.hasOwnProperty.call(item, field) ||
            (field === 'tilt' &&
              (item.kind === 'mirror' ||
                item.kind === 'linearArray' ||
                item.kind === 'radialArray'))),
        'field',
        id,
        'not a parameter of this modifier',
      )
      return {size, shape: put(solid, {...item, [field]: value})}
    }
    case 'setEnabled':
      fields(op, ['op', 'id', 'enabled'])
      check(typeof op.enabled === 'boolean', 'enabled', id)
      return (item.enabled ?? true) === op.enabled
        ? solid
        : {size, shape: modifyStack(shape, id, 'toggle')}
    case 'move': {
      fields(op, ['op', 'id', 'direction'])
      check(op.direction === 1 || op.direction === -1, 'direction', id)
      const moved = modifyStack(shape, id, op.direction)
      check(
        modifierStack(moved)[stack.indexOf(item) + op.direction]?.id === id,
        'direction',
        id,
        'outside modifier phase',
      )
      return {size, shape: moved}
    }
    case 'remove':
      fields(op, ['op', 'id'])
      return {size, shape: modifyStack(shape, id, 'delete')}
    case 'reselect': {
      check('anchors' in item, 'id', id, 'modifier has no selection')
      fields(
        op,
        ['op', 'id', 'anchors'],
        ['refs', 'parts', 'firstSize', 'selector'],
      )
      check(
        !('selector' in op) ||
          item.kind === 'faceDetail' ||
          item.kind === 'shell',
        'selector',
        id,
      )
      check(
        !('parts' in op) ||
          item.kind === 'faceDetail' ||
          item.kind === 'duplicateFaces' ||
          item.kind === 'facePaint' ||
          (item.kind === 'meshEdit' && faceEdit(item.op)),
        'parts',
        id,
      )
      if (
        item.kind === 'duplicateFaces' ||
        item.kind === 'facePaint' ||
        (item.kind === 'meshEdit' && faceEdit(item.op))
      )
        check('parts' in op, 'parts', id)
      check(!('firstSize' in op) || item.kind === 'bridge', 'firstSize', id)
      const {op: action, ...selection} = op
      const changed = {...item}
      delete changed.refs
      if (changed.kind === 'shell' || changed.kind === 'faceDetail')
        delete changed.selector
      if (changed.kind === 'faceDetail') delete changed.parts
      return {size, shape: put(solid, {...changed, ...selection})}
    }
    default:
      throw new ModelingEditError({field: 'op', reason: 'unknown operation'})
  }
}

// Bind each selection to the actual frame immediately preceding its step.
// Inspector supplies the displayed prefix. Batched Agent edits can suspend
// here while the Worker evaluates a prefix that has never been mounted.
export function* editSteps(
  original: Solid,
  input: unknown,
  link?: LinkResolver,
  observeStep?: (shape: Shape) => void,
  cutter?: CutterResolver,
): Generator<Solid, Solid, ReferenceFrame | undefined> {
  check(
    Array.isArray(input) && input.length > 0 && input.length <= maxBatch,
    'ops',
    undefined,
    'expected 1 to 64 operations',
  )
  const ops = copyInput(input) as ModelingOp[]
  const {shape} = original
  const reserved = reservedIds(shape.effects ?? [])
  for (const item of modifierStack(shape)) reserved.add(item.id)
  if (shape.kind === 'profile') for (const p of shape.points) reserved.add(p.id)
  let solid = original
  for (const [index, op] of ops.entries()) {
    try {
      solid = applyOne(solid, op, reserved, link, cutter)
      if (op.op === 'setParam' && solid.shape.bindings)
        solid = {...solid, shape: withoutBinding(solid.shape, op.id, op.field)}
      solid = resolveBindings(solid)
      // Preflight must see dependencies even if a later step removes them.
      observeStep?.(solid.shape)
      if (op.op === 'append' || op.op === 'reselect') {
        const id = op.op === 'append' ? op.modifier.id : op.id
        const effects = solid.shape.effects ?? []
        const i = effects.findIndex((e) => e.id === id)
        const item = effects[i]
        if (
          item &&
          'anchors' in item &&
          !(item.kind === 'meshEdit' && item.op === 'knife') &&
          !('selector' in item && item.selector)
        ) {
          const frame = yield {
            size: solid.size,
            shape: {...solid.shape, effects: effects.slice(0, i)},
          }
          const {refs} = referenceSelection(frame, item.anchors)
          if (item.refs)
            check(
              item.refs.every((ref, j) => refs?.[j] === ref),
              'refs',
              id,
              'reference does not match anchor',
            )
          if (refs)
            solid = {
              ...solid,
              shape: {
                ...solid.shape,
                effects: update(effects, {...item, refs}),
              },
            }
        }
      }
    } catch (error) {
      if (error instanceof BindingError)
        throw new ModelingEditError({
          field: error.field,
          nodeId: error.id,
          index,
          reason: error.message,
        })
      if (error instanceof ModelingEditError) error.details.index = index
      throw error
    }
  }

  // A batch can repair dependencies after moving or removing a source.
  // Check the final stack before returning a detached, persistable document.
  const next = detachShape(solid.shape)
  check(next, 'ops', undefined, 'document exceeds storage limits or is invalid')
  const conflict = stackConflict(next)
  check(!conflict, 'ops', conflict, 'incompatible generator order')
  // Reject deleted/reordered dependencies without evaluating geometry.
  // The kernel verifies every path (including copy/ring identity) on replay.
  const prefix: string[] = []
  for (const effect of next.effects ?? []) {
    if (!effect.enabled) continue
    if ('refs' in effect && effect.refs) {
      check(
        effect.refs.every((key) => {
          const path = key.split('/').slice(1)
          return (
            path.length === prefix.length &&
            path.every((part, i) => part.startsWith(prefix[i] + ':'))
          )
        }),
        'refs',
        effect.id,
        'missing or ambiguous reference',
      )
    }
    // Paint changes only attributes, and forwards the exact vertex paths.
    if (effect.kind !== 'facePaint') prefix.push(effect.id)
  }
  return {shape: next, size: {...solid.size}}
}

export function applyEdits(
  original: Solid,
  input: unknown,
  frame?: (prefix: Solid) => ReferenceFrame | undefined,
  link?: LinkResolver,
  cutter?: CutterResolver,
): Solid {
  const edits = editSteps(original, input, link, undefined, cutter)
  let step = edits.next()
  while (!step.done) step = edits.next(frame?.(step.value))
  return step.value
}
