import type {ISheetObject} from '@dreamerbird/core'
import {
  sharedUiEditing,
  type SharedUiEdit,
} from '../collaboration/sharedUiEditing'
import {decode, dimensions, encode, modifierStack, type Solid} from './document'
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

export function modifierEdit(
  object: ISheetObject<any>,
  before: Solid,
  after: Solid,
): SharedUiEdit | undefined {
  const previous = modifierStack(before.shape)
  const next = modifierStack(after.shape)
  const ops: ModelingOp[] = []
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
    if (
      item.kind === 'boolean' ||
      item.kind === 'constraint' ||
      (item.kind === 'recipe' && (!item.asset || item.code !== 'result = base'))
    )
      return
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
    const value = after.size[field]
    if (value !== before.size[field])
      ops.push({op: 'setParam', id: before.shape.kind, field, value})
  }
  if (!ops.length) return
  const serialized = JSON.stringify(ops)
  try {
    const result = applyEdits(before, JSON.parse(serialized))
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
  )
  if (!edit) return false
  const ok = await shared.submit([edit], base)
  if (!ok && controller.revision() === revision) controller.cancel()
  return ok
}
