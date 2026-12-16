import {getWorkbenchSync, val} from '@dreamerbird/core'
import {
  findPlacementObject,
  getPlacementInstanceForObject,
} from '../PlacementManager'
import {AgentApiError} from '../agent/errors'
import {registeredClip} from '../animationStrips/actionSession'
import {parseAnimationTracks} from '../animationStrips/model'
import type {AnimationTracksObject} from '../animationStrips/storage'
import {planTransition} from './transition'

export function align(
  id: string,
  options: Record<string, unknown>,
  validateOnly: boolean,
) {
  const object = findPlacementObject(id)
  if (!object)
    throw new AgentApiError('OBJECT_NOT_FOUND', 'Placement not found')
  return alignObject(object, options, validateOnly)
}

export function alignObject(
  object: AnimationTracksObject,
  options: Record<string, unknown>,
  validateOnly: boolean,
) {
  const model = getPlacementInstanceForObject(object)?.instance
  const state = parseAnimationTracks(val(object.props.animationTracks))
  if (!model || state.kind !== 'tracks')
    throw new AgentApiError('INVALID_STATE', 'Animation tracks unavailable')
  let plan: ReturnType<typeof planTransition>
  try {
    plan = planTransition(
      model,
      state.document,
      (id) => registeredClip(object, id),
      options,
    )
  } catch (error) {
    throw new AgentApiError(
      'INVALID_ARGUMENT',
      error instanceof Error ? error.message : 'Cannot align strips',
    )
  }
  if (
    plan.result.incomingEndMs >
    val(object.sheet.sequence.pointer.length) * 1000 + 1e-6
  )
    throw new AgentApiError(
      'INVALID_ARGUMENT',
      'Transition exceeds sequence length',
    )
  if (!validateOnly) {
    const studio = getWorkbenchSync()
    if (!studio)
      throw new AgentApiError('INVALID_STATE', 'Workbench unavailable')
    studio.transaction(({set}) => set(object.props.animationTracks, plan.raw))
  }
  return plan.result
}
