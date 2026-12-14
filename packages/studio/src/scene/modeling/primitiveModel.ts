import {box, validSize, type Dimensions, type Solid} from './document'
import {validOperation, segmentedPrimitives, type Operation} from './recipes'

/** Sculta primitives exposed by the creation tool. */
export const primitiveKinds = [
  'cyl',
  'cone',
  'sphere',
  'icosphere',
  'torus',
  'pipe',
  'gear',
  'thread',
  'text3d',
] as const
export type PrimitiveKind = (typeof primitiveKinds)[number]

/** Create an editable operation, rather than baking a transient preview mesh. */
export function primitiveSolid(
  kind: PrimitiveKind,
  size: Dimensions,
  segments = 16,
  text = 'TEXT',
): Solid {
  if (!validSize(size) || !Number.isFinite(segments))
    throw new Error('Invalid primitive dimensions')
  const radius = Math.min(size.width, size.depth) / 2
  const count = Math.max(1, Math.min(128, Math.round(segments)))
  const params: Record<PrimitiveKind, Operation['params']> = {
    cyl: {radius, height: size.height},
    cone: {radius, top: 0, height: size.height},
    sphere: {radius},
    icosphere: {radius, levels: Math.max(0, Math.min(4, Math.round(segments)))},
    torus: {radius: radius * 0.8, tube: radius * 0.2},
    pipe: {outer: radius, inner: radius * 0.8, height: size.height},
    gear: {
      teeth: Math.max(3, count),
      module: (2 * radius) / Math.max(3, count),
      height: size.height,
      bore: radius * 0.2,
    },
    thread: {
      inner: radius * 0.8,
      outer: radius,
      pitch: size.height / count,
      turns: count,
    },
    text3d: {text, height: size.height, depth: size.depth},
  }
  if (segmentedPrimitives.includes(kind))
    params[kind].segments = Math.max(3, count)
  const operation: Operation = {
    kind: 'operation',
    op: kind,
    params: params[kind],
  }
  if (!validOperation(operation))
    throw new Error('Invalid primitive dimensions')
  return {
    size: {...size},
    shape: {...box, effects: [{...operation, id: 'op1', enabled: true}]},
  }
}
