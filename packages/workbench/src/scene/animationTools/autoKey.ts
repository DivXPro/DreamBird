import type {ISheetObject} from '@dreamerbird/core'
import {getWorkbench} from '../../runtime'
import {findPlacementObject} from '../PlacementManager'
import {writePoseKeyframes} from '../poseMode/poseTrack'

import {getAutoKey, setAutoKey} from './autoKeyState'
export function pendingPoses(
  object: ISheetObject<any>,
): Record<string, string> {
  try {
    const value = JSON.parse(object.value.poseAdjustments || '{}')
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    return Object.fromEntries(
      Object.entries(value).filter(
        ([k, v]) => Number.isFinite(Number(k)) && typeof v === 'string',
      ),
    ) as Record<string, string>
  } catch {
    return {}
  }
}
export function autoKey(
  id: string,
  options: Record<string, unknown>,
  validateOnly: boolean,
) {
  const object = findPlacementObject(id)
  if (!object) throw new Error(`Placement not found: ${id}`)
  const action = options.action ?? 'status'
  if (
    !['status', 'enable', 'disable', 'jump', 'keyAll', 'discard'].includes(
      action as string,
    )
  )
    throw new Error('Invalid auto key action')
  const pending = pendingPoses(object)
  const positions = Object.keys(pending)
    .map(Number)
    .sort((a, b) => a - b)
  if (
    action === 'jump' &&
    (typeof options.position !== 'number' ||
      !positions.includes(options.position))
  )
    throw new Error('Pending position not found')
  if (!validateOnly) {
    if (action === 'enable' || action === 'disable')
      setAutoKey(action === 'enable')
    if (action === 'jump')
      object.sheet.sequence.position = options.position as number
    if (action === 'discard' && positions.length)
      getWorkbench()?.transaction(({set}) =>
        set(object.props.poseAdjustments, ''),
      )
    if (action === 'keyAll')
      writePoseKeyframes(
        object,
        positions.map((position) => ({position, json: pending[position]})),
      )
  }
  return {
    enabled:
      action === 'enable' && !validateOnly
        ? true
        : action === 'disable' && !validateOnly
          ? false
          : getAutoKey(),
    positions:
      !validateOnly && (action === 'keyAll' || action === 'discard')
        ? []
        : positions,
  }
}
