import * as ik from '@dreamerbird/threeik'
import {getWorkbenchSync, type ISheetObject} from '@dreamerbird/core'
import {Vector3, type Object3D} from 'three'
import {chain, solveContacts} from './contactSolver'
export {restoreContacts} from './contactSolver'
import {AgentApiError} from '../agent/errors'

import {
  limbs,
  parse,
  valid,
  isPoint,
  type Limb,
  type Contact,
} from './contactData'
export {limbs}
type Model = {object: ISheetObject<any>; instance: Object3D; group: Object3D}
const models = new Map<string, Model>()
export function registerContactModel(id: string, model: Model) {
  models.set(id, model)
  return () => {
    if (models.get(id) === model) models.delete(id)
  }
}

function targetGroup(model: Model, targetId: string) {
  const target = models.get(targetId.slice(6))
  if (target && target !== model && target.object.sheet === model.object.sheet)
    return target.group
}

let nextId = 0
export function contact(
  id: string,
  options: Record<string, unknown>,
  validateOnly: boolean,
) {
  const model = models.get(id)
  if (!model)
    throw new AgentApiError('OBJECT_NOT_FOUND', 'Model is not mounted')
  const {object} = model
  const rows = parse(object.value.animationContacts)
  if (!rows) throw new AgentApiError('INVALID_STATE', 'Invalid contact data')
  const {action = 'add', contactId} = options
  if (action === 'list') return {contacts: rows}
  if (action === 'remove') {
    const index = rows.findIndex((c) => c.contactId === contactId)
    if (index < 0)
      throw new AgentApiError('INVALID_ARGUMENT', 'Unknown contact')
    rows.splice(index, 1)
  } else if (action === 'add') {
    const {
      limb,
      targetId,
      point,
      startMs = object.sheet.sequence.position * 1000,
      weight = 1,
      fadeMs = 0,
    } = options
    if (!limbs.includes(limb as Limb))
      throw new AgentApiError('INVALID_ARGUMENT', 'Unknown contact limb')
    const bones = chain(ik, model.instance, limb as Limb)
    if (!bones)
      throw new AgentApiError('INVALID_STATE', 'Unsupported bone chain')
    if (
      targetId !== undefined &&
      (typeof targetId !== 'string' || !targetId.startsWith('model:'))
    )
      throw new AgentApiError('INVALID_ARGUMENT', 'Use a model: target')
    const target =
      typeof targetId === 'string' ? targetGroup(model, targetId) : undefined
    if (targetId && !target)
      throw new AgentApiError(
        'INVALID_ARGUMENT',
        'Choose another mounted target',
      )
    let value = point
    if (value === undefined) {
      const position = bones.end.getWorldPosition(new Vector3())
      if (target) {
        target.updateWorldMatrix(true, false)
        if (target.matrixWorld.determinant() === 0)
          throw new AgentApiError(
            'INVALID_STATE',
            'Target transform is singular',
          )
        target.worldToLocal(position)
      }
      value = position
    }
    if (!isPoint(value))
      throw new AgentApiError('INVALID_ARGUMENT', 'Expected finite x, y, z')
    const candidate = {
      contactId:
        contactId === undefined
          ? globalThis.crypto?.randomUUID?.() ??
            'contact-' + Date.now() + '-' + ++nextId
          : contactId,
      limb,
      startMs,
      endMs:
        options.endMs === undefined ? Number(startMs) + 1000 : options.endMs,
      ...(targetId ? {targetId} : {}),
      point: {x: value.x, y: value.y, z: value.z},
      weight,
      fadeMs,
    } as Contact
    if (!valid(candidate))
      throw new AgentApiError(
        'INVALID_ARGUMENT',
        'Invalid contact range, fade or weight',
      )
    if (
      rows.some(
        (c) =>
          c.contactId === candidate.contactId ||
          (c.limb === candidate.limb &&
            c.startMs < candidate.endMs &&
            c.endMs > candidate.startMs),
      )
    )
      throw new AgentApiError(
        'INVALID_ARGUMENT',
        'Duplicate or overlapping contact',
      )
    rows.push(candidate)
    rows.sort((a, b) => a.startMs - b.startMs)
  } else throw new AgentApiError('INVALID_ARGUMENT', 'Unknown contact action')

  if (!validateOnly) {
    const studio = getWorkbenchSync()
    if (!studio)
      throw new AgentApiError('API_NOT_READY', 'Workbench is unavailable')
    studio.transaction(({set}) =>
      set(
        object.props.animationContacts,
        rows.length ? JSON.stringify(rows) : '',
      ),
    )
  }
  return {contacts: rows}
}

/** Evaluate after all placements have sampled this frame, including export. */
export function solveAt(id: string, timeMs: number) {
  const model = models.get(id)
  if (!model) return
  const {instance, object} = model
  const source = object.value.animationContacts as string
  solveContacts(ik, instance, source, timeMs, (targetId) =>
    targetGroup(model, targetId),
  )
}
