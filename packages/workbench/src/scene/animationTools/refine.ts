import {findPlacementObject} from '../PlacementManager'
import type {Refinement} from '../actionEditor/refine'
import {prepareActionSession} from '../animationStrips/actionSession'
import type {AnimationTracksObject} from '../animationStrips/storage'

function settings(options: Record<string, unknown>): Refinement {
  function number(key: string, fallback: number) {
    const value = options[key]
    if (value === undefined) return fallback
    if (typeof value !== 'number' || !Number.isFinite(value))
      throw new RangeError('Expected finite ' + key)
    return value
  }
  const {operation} = options
  switch (operation) {
    case 'simplify':
      return {operation, tolerance: number('tolerance', 0.01)}
    case 'smooth':
      return {operation, strength: number('strength', 0.5)}
    case 'remap':
      return {operation, exponent: number('exponent', 2)}
    case 'loop':
      return {operation}
    default:
      throw new RangeError('Expected simplify, smooth, remap or loop')
  }
}

export async function refine(
  id: string,
  options: Record<string, unknown>,
  validateOnly: boolean,
  guard?: () => void,
) {
  const {stripId, boneName} = options
  if (typeof stripId !== 'string' || !stripId.trim())
    throw new RangeError('Expected stripId')
  if (
    boneName !== undefined &&
    (typeof boneName !== 'string' || !boneName.trim())
  )
    throw new RangeError('Expected boneName')
  const config = settings(options)
  const object = findPlacementObject(id)
  if (!object || typeof object.value.animationTracks !== 'string')
    throw new Error('Missing animated placement')
  const original = object.value.animationTracks
  const create = await prepareActionSession(
    object as AnimationTracksObject,
    stripId,
  )
  guard?.()
  if (
    findPlacementObject(id) !== object ||
    object.value.animationTracks !== original
  )
    throw new Error('Placement changed while loading the action')
  const session = create()
  if (boneName !== undefined && !session.boneNames.includes(boneName))
    throw new RangeError('Unknown bone')
  const result = session.refine(config, boneName)
  if (validateOnly) session.cancel()
  else if (!session.apply()) throw new Error('Unable to apply action')
  return {stripId, operation: config.operation, ...result}
}
