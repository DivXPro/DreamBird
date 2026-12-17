import {Matrix3, Matrix4, Vector3} from 'three'
import type {ViewportSettings} from '../viewportSettings'
import type {Mode} from './topology'
import {
  editTopology,
  topologyShape,
  type EditableRecord,
  type EditableCommand,
  type Influence,
} from './editable'
import {centroid} from './gesturePivot'
import type {Gesture} from './gesture'
import type {appendEffect} from './document'

type Transform = Extract<
  Parameters<typeof appendEffect>[1],
  {kind: 'move' | 'rotate' | 'scale'}
>

export type Motion =
  | Transform
  | {kind: 'extrude'; depth: number}
  | {kind: 'slide'; factor: number}

// A pick triangle can have a different normal from the base polygon.
// Use the winding of its ordered persistent corners for the whole gesture.
export function polygonNormal(anchors: number[]) {
  const normal = new Vector3()
  const origin = new Vector3().fromArray(anchors)
  const a = new Vector3(),
    b = new Vector3()
  for (let i = 3; i + 5 < anchors.length; i += 3) {
    a.fromArray(anchors, i).sub(origin)
    b.fromArray(anchors, i + 3).sub(origin)
    normal.add(a.cross(b))
  }
  return normal.normalize()
}

// Freeze membership, including isolated vertices. Positions only determine
// centers. Two coincident vertices can belong to different islands.
export function editableSelection(
  mesh: EditableRecord,
  mode: Mode,
  ids: number[],
) {
  const vertices = new Map(mesh.vertices.map((v) => [v.id, v.position]))
  const elements = new Map(
    (mode === 'face' ? mesh.faces : mesh.edges).map((e) => [e.id, e.vertices]),
  )
  const parts = ids.map((id) =>
    mode === 'vertex' ? [id] : elements.get(id) ?? [],
  )
  if (
    !ids.length ||
    new Set(ids).size !== ids.length ||
    parts.some((p) => !p.length || p.some((id) => !vertices.has(id)))
  )
    return
  const selected = new Set(parts.flat())
  const points = (group: number[]) => group.flatMap((id) => vertices.get(id)!)
  const selection =
    mode === 'vertex'
      ? {vertices: ids}
      : mode === 'edge'
        ? {edges: ids}
        : {faces: ids}
  const anchors = points([...selected])
  const active = centroid(points(parts[parts.length - 1]))
  function islands() {
    const adjacency = new Map([...selected].map((id) => [id, [] as number[]]))
    const rings = mode === 'vertex' ? mesh.edges.map((e) => e.vertices) : parts
    for (const [a, ...rest] of rings) {
      if (!selected.has(a)) continue
      for (const b of rest)
        if (selected.has(b)) {
          adjacency.get(a)!.push(b)
          adjacency.get(b)!.push(a)
        }
    }
    const remaining = new Set(selected)
    const groups = []
    for (const start of remaining) {
      const group = [start]
      remaining.delete(start)
      for (const v of group)
        for (const n of adjacency.get(v)!)
          if (remaining.delete(n)) group.push(n)
      groups.push({
        selection: {vertices: group},
        center: centroid(points(group)),
      })
    }
    return groups
  }
  const normal =
    mode === 'face'
      ? parts
          .reduce(
            (sum, part) => sum.add(polygonNormal(points(part))),
            new Vector3(),
          )
          .normalize()
      : new Vector3()
  return {selection, selected, anchors, active, islands, normal}
}

export function editablePivot(
  pick: NonNullable<ReturnType<typeof editableSelection>>,
  inverse: Matrix4,
  settings: ViewportSettings,
) {
  const center =
    settings.pivot === 'cursor'
      ? new Vector3(...settings.cursor).applyMatrix4(inverse)
      : settings.pivot === 'active'
        ? pick.active
        : centroid(pick.anchors)
  return {center, selectionPivot: undefined}
}

// The view, local and world constraints use the same frozen basis as the
// legacy gesture solver. Rust receives a local affine matrix, never anchors.
function localMatrix(op: Transform, center: Vector3) {
  if (op.kind === 'move')
    return new Matrix4().makeTranslation(op.delta[0], op.delta[1], op.delta[2])
  const basis = new Matrix4()
  if (op.basis) basis.setFromMatrix3(new Matrix3().fromArray(op.basis))
  const scale = (axis: string) =>
    op.kind === 'scale' && op.axis.includes(axis) ? op.factor : 1
  const change =
    op.kind === 'rotate'
      ? new Matrix4().makeRotationAxis(
          new Vector3().setComponent('XYZ'.indexOf(op.axis), 1),
          (op.angle * Math.PI) / 180,
        )
      : new Matrix4().makeScale(scale('X'), scale('Y'), scale('Z'))
  return new Matrix4()
    .makeTranslation(center.x, center.y, center.z)
    .multiply(basis.clone().invert())
    .multiply(change)
    .multiply(basis)
    .multiply(new Matrix4().makeTranslation(-center.x, -center.y, -center.z))
}

function commandsFor(
  g: Gesture,
  motion: Motion,
  influence?: Influence,
): EditableCommand[] {
  const pick = g.editable!
  if (motion.kind === 'slide')
    return [{op: 'slide', selection: pick.selection, factor: motion.factor}]
  if (motion.kind === 'extrude')
    return [
      {
        op: 'extrude',
        faces: pick.selection.faces!,
        mode: 'region',
        delta: g.normal!.clone().multiplyScalar(motion.depth).toArray(),
      },
    ]
  const individual = g.settings.pivot === 'individual' && motion.kind !== 'move'
  const groups = individual
    ? pick.islands()
    : [{selection: pick.selection, center: g.center}]
  // Sequential proportional transforms would reweight already moved neighbors.
  if (motion.radius !== undefined && groups.length > 1)
    throw new Error('Overlapping proportional origins')
  return groups.map(({selection, center}) => {
    const matrix = localMatrix(motion, center).toArray()
    return g.duplicate
      ? {op: 'duplicate', selection, matrix}
      : {
          op: 'transform',
          selection,
          matrix,
          ...(motion.radius !== undefined
            ? {proportional: {...influence, radius: motion.radius}}
            : {}),
        }
  })
}

export async function resolveEditableGesture(
  g: Gesture,
  motion: Motion,
  options: {signal: AbortSignal; influence?: Influence} & Parameters<
    typeof editTopology
  >[3],
  run = editTopology,
) {
  const source = g.shape.editable!
  const {influence = g.settings.influence, ...workerOptions} = options
  const commands = commandsFor(g, motion, influence)
  const result = await run(source, commands, source.generation, workerOptions)
  options.signal.throwIfAborted()
  return {size: g.size, shape: topologyShape(result.mesh, g.shape)}
}
