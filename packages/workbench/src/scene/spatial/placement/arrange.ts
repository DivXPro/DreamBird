import {Box3, Matrix4, Vector3} from 'three'
import {SpatialError} from '../types'
import type {Budget, SpatialIndex} from '../types'
import {epsilon, exactBounds} from './contact'
import {placementSubjects} from './subject'
import type {PlacementSubject, TransformTarget} from './subject'
import {
  axisVector,
  checkedPoint,
  displacement,
  nonnegative,
  parentWorld,
} from './transforms'
import type {Axis} from './transforms'

export interface ArrangementOptions extends Budget {
  fixedIds?: readonly string[]
  space?: 'world' | 'local'
  referenceId?: string
  exclude?: readonly string[]
  clearance?: number
  includeHidden?: boolean
}

export interface AlignmentOptions extends ArrangementOptions {
  axis: Axis
  anchor?: 'min' | 'center' | 'max'
}

export interface DistributionOptions extends ArrangementOptions {
  axis: Axis
  mode?: 'center' | 'edge'
}

export interface SpacingOptions extends ArrangementOptions {
  axis: Axis
  spacing: number
  mode?: 'center' | 'edge'
}

export interface GridOptions extends ArrangementOptions {
  columns: number
  axes?: readonly [Axis, Axis]
  spacing?: Vector3
  cellSize?: Vector3
  origin?: Vector3
}

export type Arrangement = Map<TransformTarget, Matrix4>
export type ArrangementTick = (cost: number) => void

interface Entry {
  object: TransformTarget
  box: Box3
  fixed: boolean
}

function layout(
  index: SpatialIndex,
  objectIds: readonly string[],
  options: ArrangementOptions,
  tick: ArrangementTick,
) {
  const ids = [...new Set(objectIds)]
  const selected = new Set(ids)
  if (options.referenceId !== undefined) selected.add(options.referenceId)
  const groups = placementSubjects(
    index,
    selected,
    options.includeHidden ?? false,
    tick,
    true,
  )
  const reference =
    options.referenceId === undefined
      ? undefined
      : groups.get(options.referenceId)?.target
  const basis = reference ?? groups.get(ids[0])?.target
  const frame =
    options.space === 'local' && basis
      ? parentWorld(basis).invert()
      : new Matrix4()
  const boundsOf = (subject: PlacementSubject) => {
    const own = subject.parts.find((part) => part.id === subject.target.id)
    return exactBounds(own ? [own] : subject.parts, frame, tick)
  }
  const entries = ids.map((id) => {
    const subject = groups.get(id)!
    return {
      object: subject.target,
      box: boundsOf(subject),
      fixed: id === options.referenceId || !!options.fixedIds?.includes(id),
    }
  })
  const referenceBounds =
    reference &&
    (entries.find(({object}) => object.id === reference.id)?.box ??
      boundsOf(groups.get(reference.id)!))
  const inverse = frame.clone().invert()
  const position = (entry: Entry, delta: Vector3) => {
    const origin = new Vector3().setFromMatrixPosition(entry.object.world)
    const target = origin
      .clone()
      .applyMatrix4(frame)
      .add(delta)
      .applyMatrix4(inverse)
    return displacement(entry.object.world, target.sub(origin))
  }
  const externalReference =
    reference && referenceBounds && !ids.includes(reference.id)
      ? {object: reference, box: referenceBounds, fixed: true}
      : undefined
  return {entries, referenceBounds, externalReference, position}
}

function centerOf(box: Box3, axis: Axis): number {
  return (box.min[axis] + box.max[axis]) / 2
}

export function align(
  index: SpatialIndex,
  objectIds: readonly string[],
  options: AlignmentOptions,
  tick: ArrangementTick,
): Arrangement {
  const {entries, referenceBounds, position} = layout(
    index,
    objectIds,
    options,
    tick,
  )
  const {axis, anchor = 'center'} = options
  const bounds =
    referenceBounds ??
    entries.reduce((box, entry) => box.union(entry.box), new Box3())
  const coordinate = (box: Box3) =>
    anchor === 'center' ? centerOf(box, axis) : box[anchor][axis]
  const target = coordinate(bounds)

  return new Map(
    entries.map((entry) => [
      entry.object,
      position(
        entry,
        axisVector(axis).multiplyScalar(
          entry.fixed ? 0 : target - coordinate(entry.box),
        ),
      ),
    ]),
  )
}

interface AxisEntry extends Entry {
  min: number
  max: number
  center: number
  size: number
}

function alongAxis(entries: Entry[], axis: Axis): AxisEntry[] {
  return entries
    .map((entry) => ({
      ...entry,
      min: entry.box.min[axis],
      max: entry.box.max[axis],
      center: centerOf(entry.box, axis),
      size: entry.box.max[axis] - entry.box.min[axis],
    }))
    .sort((a, b) => a.center - b.center)
}

export function distribute(
  index: SpatialIndex,
  objectIds: readonly string[],
  options: DistributionOptions,
  tick: ArrangementTick,
): Arrangement {
  const {entries, externalReference, position} = layout(
    index,
    objectIds,
    options,
    tick,
  )
  const {axis, mode = 'edge'} = options
  const ordered = alongAxis(
    externalReference ? [...entries, externalReference] : entries,
    axis,
  )
  const result: Arrangement = new Map(
    entries.map(({object}) => [object, object.world.clone()]),
  )
  const anchors = ordered.flatMap((entry, i) =>
    entry.fixed || i === 0 || i === ordered.length - 1 ? [i] : [],
  )
  for (let k = 1; k < anchors.length; k++) {
    const a = anchors[k - 1]
    const b = anchors[k]
    const left = ordered[a]
    const right = ordered[b]
    const between = ordered.slice(a + 1, b)
    const size = between.reduce((sum, entry) => sum + entry.size, 0)
    const gap =
      mode === 'center'
        ? (right.center - left.center) / (b - a)
        : (right.min - left.max - size) / (b - a)
    let current = mode === 'center' ? left.center : left.max
    for (const entry of between) {
      const delta =
        current + gap - (mode === 'center' ? entry.center : entry.min)
      result.set(
        entry.object,
        position(entry, axisVector(axis).multiplyScalar(delta)),
      )
      current += gap + (mode === 'center' ? 0 : entry.size)
    }
  }
  return result
}

export function space(
  index: SpatialIndex,
  objectIds: readonly string[],
  options: SpacingOptions,
  tick: ArrangementTick,
): {transforms: Arrangement; constrainedIds: Set<string>} {
  const {entries, externalReference, position} = layout(
    index,
    objectIds,
    options,
    tick,
  )
  const {axis, mode = 'edge'} = options
  const spacing = nonnegative(options.spacing, 0)
  const ordered = alongAxis(
    externalReference ? [...entries, externalReference] : entries,
    axis,
  )
  const transforms: Arrangement = new Map()
  const constrainedIds = new Set<string>()
  const firstFixed = Math.max(
    0,
    ordered.findIndex(({fixed}) => fixed),
  )
  const anchor = ordered[firstFixed]
  if (!anchor) return {transforms, constrainedIds}

  const measurements = new Map<AxisEntry, number>([[anchor, 0]])
  const distance = (left: AxisEntry, right: AxisEntry) =>
    spacing + (mode === 'center' ? 0 : (left.size + right.size) / 2)
  let current = anchor.center
  for (let i = firstFixed - 1; i >= 0; i--) {
    const entry = ordered[i]
    current -= distance(entry, ordered[i + 1])
    measurements.set(entry, current - entry.center)
  }
  current = anchor.center
  let fixedIndex = firstFixed
  for (let i = firstFixed + 1; i < ordered.length; i++) {
    const entry = ordered[i]
    current += distance(ordered[i - 1], entry)
    if (entry.fixed) {
      if (Math.abs(current - entry.center) > epsilon) {
        for (let j = fixedIndex; j <= i; j++)
          constrainedIds.add(ordered[j].object.id)
      }
      current = entry.center
      fixedIndex = i
    }
    measurements.set(entry, current - entry.center)
  }
  const adjusted = new Map(
    ordered.map((entry) => [entry.object, measurements.get(entry) ?? 0]),
  )
  for (const entry of entries) {
    transforms.set(
      entry.object,
      position(
        entry,
        axisVector(axis).multiplyScalar(adjusted.get(entry.object) ?? 0),
      ),
    )
  }
  return {transforms, constrainedIds}
}

export function arrange(
  index: SpatialIndex,
  objectIds: readonly string[],
  options: GridOptions,
  tick: ArrangementTick,
): Arrangement {
  const {entries, referenceBounds, position} = layout(
    index,
    objectIds,
    options,
    tick,
  )
  const {columns, axes = ['x', 'z'], spacing, cellSize} = options
  const [across, down] = axes
  if (!Number.isSafeInteger(columns) || columns < 1 || across === down) {
    throw new SpatialError('INVALID_INPUT', '网格需要正整数列数和两个不同的轴')
  }
  const aggregate = entries.reduce(
    (box, entry) => box.union(entry.box),
    new Box3(),
  )
  const origin = options.origin
    ? checkedPoint(options.origin)
    : referenceBounds
      ? referenceBounds.getCenter(new Vector3())
      : aggregate.min
  const width = Math.max(
    0,
    ...entries.map(({box}) => box.max[across] - box.min[across]),
  )
  const height = Math.max(
    0,
    ...entries.map(({box}) => box.max[down] - box.min[down]),
  )
  const stepAcross =
    nonnegative(cellSize?.[across], width) + nonnegative(spacing?.[across], 0)
  const stepDown =
    nonnegative(cellSize?.[down], height) + nonnegative(spacing?.[down], 0)
  return new Map(
    entries.map((entry, i) => {
      const delta = new Vector3()
      if (!entry.fixed) {
        delta[across] =
          origin[across] + (i % columns) * stepAcross - entry.box.min[across]
        delta[down] =
          origin[down] +
          Math.floor(i / columns) * stepDown -
          entry.box.min[down]
      }
      return [entry.object, position(entry, delta)]
    }),
  )
}
