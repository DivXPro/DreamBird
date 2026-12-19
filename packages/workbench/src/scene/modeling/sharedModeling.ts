import type {ISheetObject} from '@dreamerbird/core'
import {
  sharedUiEditing,
  type SharedUiEdit,
  type SharedUiEditing,
} from '../collaboration/sharedUiEditing'
import {
  appendEffect,
  decode,
  dimensions,
  encode,
  modifierStack,
  type Solid,
  type Shape,
  type BooleanOp,
} from './document'
import type {SolidController} from './commands'
import type {EditableCommand} from './editable'
import {applyEdits, type ModelingOp} from './edits'

export function topologyEdit(
  object: ISheetObject<any>,
  commands: EditableCommand[],
  generation: number,
): SharedUiEdit {
  return {
    object,
    operation: 'meshEdit',
    args: [JSON.stringify(commands)],
    options: {generation},
  }
}

// A snapshot preview does not persist its cutter ID. Retain that identity
// only for this draft so the authority can recompute the triangles itself.
const cutters = new WeakMap<Shape, string>()
export function booleanDraft(
  shape: Shape,
  operation: BooleanOp,
  triangles: number[],
  id: string,
  linked: boolean,
) {
  const next = appendEffect(shape, {
    kind: 'boolean',
    operation,
    triangles,
    ...(linked ? {source: id} : {}),
  })
  cutters.set(next, id)
  return next
}

export function modifierEdit(
  object: ISheetObject<any>,
  before: Solid,
  after: Solid,
  frame?: ReturnType<SolidController['packet']>,
): SharedUiEdit | undefined {
  const cutter = cutters.get(after.shape)
  if (cutter) {
    const effect = after.shape.effects?.at(-1)
    if (effect?.kind !== 'boolean') return
    const [, uid] = JSON.parse(cutter)
    return {
      object,
      operation: 'boolean',
      args: [uid, effect.operation],
      options: {linked: !!effect.source},
    }
  }
  const previous = modifierStack(before.shape)
  const next = modifierStack(after.shape)
  const ops: ModelingOp[] = []
  if (JSON.stringify(before.shape.wires) !== JSON.stringify(after.shape.wires))
    ops.push({
      op: 'wires',
      vertices: after.shape.wires?.vertices ?? [],
      edges: after.shape.wires?.edges ?? [],
    })
  if (
    before.shape.kind === 'profile' &&
    after.shape.kind === 'profile' &&
    JSON.stringify(before.shape.points) !== JSON.stringify(after.shape.points)
  )
    ops.push({
      op: 'setParam',
      id: 'profile',
      field: 'points',
      value: after.shape.points,
    })
  const previousById = new Map(previous.map((item) => [item.id, item]))
  const nextIds = new Set(next.map((item) => item.id))
  for (const item of previous)
    if (!nextIds.has(item.id)) ops.push({op: 'remove', id: item.id})
  for (const item of next) {
    const old = previousById.get(item.id)
    if (
      item.kind === 'boolean' &&
      !item.source &&
      old?.kind === 'boolean' &&
      JSON.stringify(old) === JSON.stringify(item)
    )
      continue
    if (item.kind === 'boolean') {
      if (old?.kind !== 'boolean') return
      if (old.source && !item.source)
        return {
          object,
          operation: 'modeling',
          args: [JSON.stringify([{op: 'freeze', id: item.id}])],
        }
    }
    if (item.kind === 'constraint' && !old) {
      const {source, bounds, ...base} = item
      if (!source) return
      const [, relativeTo] = JSON.parse(source)
      ops.push({op: 'append', modifier: {...base, relativeTo}})
      continue
    }
    if (
      item.kind === 'constraint' &&
      old?.kind === 'constraint' &&
      (item.source !== old.source ||
        JSON.stringify(item.bounds) !== JSON.stringify(old.bounds))
    ) {
      const [, uid] = JSON.parse(item.source)
      ops.push({op: 'setParam', id: item.id, field: 'relativeTo', value: uid})
    }
    if (!old) {
      ops.push({
        op: 'append',
        modifier: item as Extract<ModelingOp, {op: 'append'}>['modifier'],
      })
      continue
    }
    const fields: Record<string, unknown> =
      item.kind === 'operation' ? item.params : item
    const values = (old.kind === 'operation' ? old.params : old) as Record<
      string,
      unknown
    >
    if (item.kind !== old.kind) return
    if ((item.enabled ?? true) !== (old.enabled ?? true))
      ops.push({op: 'setEnabled', id: item.id, enabled: item.enabled ?? true})
    for (const [field, value] of Object.entries(fields)) {
      if (
        (item.kind === 'constraint' &&
          (field === 'source' || field === 'bounds')) ||
        (item.kind !== 'operation' &&
          ['id', 'kind', 'enabled'].includes(field)) ||
        JSON.stringify(value) === JSON.stringify(values[field])
      )
        continue
      ops.push({
        op: 'setParam',
        id: item.id,
        field,
        value: value as Extract<ModelingOp, {op: 'setParam'}>['value'],
      })
    }
  }
  const intermediate = [
    ...previous.filter(({id}) => nextIds.has(id)),
    ...next.filter(({id}) => !previousById.has(id)),
  ]
  const remaining = [
    ...intermediate.filter(({kind}) => kind === 'rectOpening'),
    ...intermediate.filter(({kind}) => kind === 'chamfer'),
    ...intermediate.filter(
      ({kind}) => kind !== 'rectOpening' && kind !== 'chamfer',
    ),
  ].map(({id}) => id)
  const reordered = next.map(({id}) => id)
  for (const [index, id] of reordered.entries()) {
    const from = remaining.indexOf(id)
    for (let i = from; i > index; i--) ops.push({op: 'move', id, direction: -1})
    remaining.splice(from, 1)
    remaining.splice(index, 0, id)
  }
  for (const field of dimensions) {
    if (after.shape.kind === 'profile' && field !== 'height') continue
    const value = after.size[field]
    if (value !== before.size[field])
      ops.push({op: 'setParam', id: before.shape.kind, field, value})
  }
  const bindings = after.shape.bindings ?? []
  for (const {id, field} of before.shape.bindings ?? [])
    if (
      !bindings.some((b) => b.id === id && b.field === field) &&
      (nextIds.has(id) || id === after.shape.kind)
    )
      ops.push({op: 'bindParam', id, field, expression: null})
  for (const {id, field, expression} of bindings)
    if (
      !before.shape.bindings?.some(
        (b) => b.id === id && b.field === field && b.expression === expression,
      )
    )
      ops.push({op: 'bindParam', id, field, expression})
  if (!ops.length) return
  const serialized = JSON.stringify(ops)
  try {
    const result = applyEdits(
      before,
      JSON.parse(serialized),
      () => frame,
      (id) => {
        for (const effect of next) {
          if (
            effect.kind === 'constraint' &&
            effect.source &&
            JSON.parse(effect.source)[1] === id
          )
            return {source: effect.source, bounds: effect.bounds}
        }
        throw new Error('Missing constraint')
      },
    )
    const expected = decode(encode(after.shape))
    if (
      !expected ||
      encode(result.shape) !== encode(expected) ||
      dimensions.some((field) => result.size[field] !== after.size[field])
    )
      return
  } catch {
    return
  }
  return {object, operation: 'modeling', args: [serialized]}
}

export async function submitModeling(
  shared: SharedUiEditing,
  commands: SharedUiEdit[],
  base: number,
  changes: {controller: SolidController; solid: Solid}[],
) {
  const callbacks = changes.map(
    ({controller, solid}) => controller.captureAuthorship?.(solid),
  )
  if (!(await shared.submit(commands, base))) return false
  const batch = {count: changes.length}
  if (shared.revision() === base + 1)
    callbacks.forEach((record) => record?.(batch))
  return true
}

export async function changeModeling(
  controller: SolidController,
  solid: Solid,
  revision: string,
  base: number | undefined,
) {
  const shared = sharedUiEditing(controller.object)
  if (!shared) return controller.change(solid, true, revision)
  if (base === undefined || controller.revision() !== revision) return false
  const {modelingDocument, modelingParams} = controller.object.value
  const shape = decode(modelingDocument)
  if (!shape) return false
  const edit = modifierEdit(
    controller.object,
    {shape, size: modelingParams},
    solid,
    controller.packet?.(),
  )
  if (!edit) return false
  const ok = await submitModeling(shared, [edit], base, [{controller, solid}])
  if (!ok && controller.revision() === revision) controller.cancel()
  return ok
}
