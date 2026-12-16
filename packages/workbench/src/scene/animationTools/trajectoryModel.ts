import type {ISheetObject, SequenceTrackId} from '@dreamerbird/core'
import {val} from '@dreamerbird/core'
import {getProjectUserEditing, getWorkbench} from '../../runtime'
import {findKeyframeAt} from '../agent/keyframeTracks'
import {axes, sampleNumericKeys} from '../animationStrips/transformKeys'

export type Axis = (typeof axes)[number]
export type Point = Record<Axis, number>
type Sample = {position: number; value: Point; jump?: boolean}
export type MotionKey = Sample & {axes: Axis[]}

export function readMotion(object: ISheetObject<any>) {
  return axes.map((axis) => {
    const pointer = object.props.position[axis]
    const keys = object.sheet.sequence.getKeyframes(pointer)
    return {axis, keys, fallback: keys.length ? 0 : Number(val(pointer))}
  })
}

// Evaluate each component independently. A hold jumps at its next key,
// so the overlay must not draw a diagonal across that discontinuity.
export function sampleMotion(
  curves: ReturnType<typeof readMotion>,
  preview?: {position: number; value: Partial<Point>},
) {
  const times = new Map<number, Axis[]>()
  const jumps = new Set<number>()
  const tracks = curves.map(({axis, keys: stored, fallback}) => {
    const value = preview?.value[axis]
    const keys =
      value === undefined
        ? stored
        : stored.map((key) =>
            key.position === preview?.position ? {...key, value} : key,
          )
    keys.forEach((key, index) => {
      const time = key.position
      const at = times.get(time) ?? []
      at.push(axis)
      times.set(time, at)
      const left = keys[index - 1]
      if (
        left &&
        (!left.connectedRight || left.type === 'hold') &&
        left.value !== key.value
      )
        jumps.add(time)
    })
    return {axis, fallback, keys}
  })
  function sample(position: number): Sample {
    const value = {} as Point
    for (const {axis, keys, fallback} of tracks)
      value[axis] = keys.length ? sampleNumericKeys(keys, position) : fallback
    return {position, value}
  }
  const keys: MotionKey[] = []
  const samples: Sample[] = []
  const steps = Math.min(24, Math.max(1, Math.floor(2048 / times.size)))
  for (const position of Array.from(times.keys()).sort((a, b) => a - b)) {
    const previous = keys[keys.length - 1]
    if (previous) {
      for (let i = 1; i < steps; i++)
        samples.push(
          sample(
            previous.position + ((position - previous.position) * i) / steps,
          ),
        )
    }
    const point = sample(position)
    if (jumps.has(position)) point.jump = true
    samples.push(point)
    keys.push({...point, axes: times.get(position)!})
  }
  return {keys, samples}
}

export function moveMotionKey(
  object: ISheetObject<any>,
  position: number,
  value: unknown,
  validateOnly = false,
) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !Object.keys(value).length
  )
    throw new Error('Expected position components in value')
  const edits = Object.entries(value).map(([name, component]) => {
    if (
      !axes.includes(name as Axis) ||
      typeof component !== 'number' ||
      !Number.isFinite(component)
    )
      throw new Error('Expected finite x, y or z coordinates')
    const target = findKeyframeAt(
      object.sheet,
      object,
      ['position', name],
      position,
    )
    if (!target) throw new Error('No position key on axis ' + name)
    return {trackId: target.trackId as SequenceTrackId, value: component}
  })
  if (getProjectUserEditing(object.address.projectId).readOnly)
    throw new Error('Project is read-only')
  if (validateOnly) return
  const studio = getWorkbench()
  if (!studio) throw new Error('Workbench unavailable')
  studio.transaction(({stateEditors}) => {
    for (const edit of edits)
      stateEditors.coreByProject.historic.sheetsById.sequence.setKeyframeAtPosition(
        {
          ...object.address,
          ...edit,
          position,
          snappingFunction: (time) => time,
        },
      )
  })
}
