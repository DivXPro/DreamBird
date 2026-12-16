import {getWorkbenchSync} from '@dreamerbird/core'
import {findPlacementObject} from '../PlacementManager'
import {moveMotionKey, readMotion, sampleMotion} from './trajectoryModel'
import {motionPathsVisible, setMotionPathsVisible} from './trajectoryVisibility'

export function trajectory(
  id: string,
  options: Record<string, unknown>,
  validateOnly: boolean,
) {
  const object = findPlacementObject(id)
  if (!object) throw new Error('Placement not found: ' + id)
  const action = options.action ?? 'inspect'
  const sequence = object.sheet.sequence
  const studio = getWorkbenchSync()
  const position = options.position
  switch (action) {
    case 'inspect':
      break
    case 'hide':
      if (!validateOnly) setMotionPathsVisible(false)
      break
    case 'move':
      if (typeof position !== 'number' || !Number.isFinite(position))
        throw new Error('Expected a keyframe position')
      moveMotionKey(object, position, options.value, validateOnly)
      break
    case 'select':
    case 'show':
      if (!studio) throw new Error('Workbench unavailable')
      if (
        action === 'select' &&
        !readMotion(object).some(({keys}) =>
          keys.some((key) => key.position === position),
        )
      )
        throw new Error('Position key not found')
      if (!validateOnly) {
        studio.setSelection([object])
        setMotionPathsVisible(true)
        if (action === 'select') sequence.position = position as number
      }
      break
    default:
      throw new Error('Unknown trajectory action')
  }
  return {
    visible: motionPathsVisible() && studio?.selection[0] === object,
    at: sequence.position,
    ...sampleMotion(readMotion(object)),
  }
}
