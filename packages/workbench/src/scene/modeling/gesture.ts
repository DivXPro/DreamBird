import {
  editableSelection,
  editablePivot,
  polygonNormal,
  type Motion,
} from './editableGesture'
import {duplicateSelection, selectedWires} from './duplicate'
import {meshReferences, applyMeshStep, type MeshStep} from './meshStep'
import {Matrix3, Vector2, Vector3, type Camera} from 'three'
import {readSettings} from '../viewportSettings'
import {constrain, roundStep} from '../modalTransform'
import {centroid, selectionPivot} from './gesturePivot'
import {gestureTargets} from './gestureSnap'
import {appendEffect, maxEffects, type Axis, type Solid} from './document'
import type {SolidController} from './commands'
import {localProjection} from './ground'
import {toolsFor, type Tool} from './operators'
import type {FaceSelection} from './selection'
import {pushFace} from './operations'

export const axes: Axis[] = ['X', 'Y', 'Z']
export const unit = (axis: Axis) =>
  new Vector3().setComponent(axes.indexOf(axis), 1)
export {centroid}

export function beginGesture(
  tool: Tool,
  controller: SolidController,
  faces: FaceSelection,
  canvas: HTMLCanvasElement,
  camera: Camera,
  mouse?: Vector2,
  sharedCenter?: Vector3,
  sharedSnap?: ReturnType<typeof gestureTargets>,
) {
  const pick = faces.read()
  const settings = readSettings(canvas)
  if (
    !pick ||
    !toolsFor(pick, !!sharedCenter || settings.pivot === 'cursor').includes(
      tool,
    ) ||
    !controller.isExact()
  )
    return
  const {shape, size} = controller.read()
  if (
    !shape.editable &&
    tool !== 'P' &&
    (shape.effects?.length ?? 0) >= maxEffects
  )
    return
  const editable =
    shape.editable &&
    editableSelection(shape.editable, pick.mode, faces.selectedElementIds())
  if (shape.editable && (!editable || !'GRSE'.includes(tool))) return
  if (editable && tool === 'E' && editable.selection.faces?.length !== 1) return
  const mesh = faces.mesh
  mesh.updateWorldMatrix(true, false)
  camera.updateWorldMatrix(true, false)
  const rect = canvas.getBoundingClientRect()
  const matrix = mesh.matrixWorld.clone()
  const proj = localProjection(camera, matrix, rect)
  const transform = 'GRS'.includes(tool)
  const inverse = matrix.clone().invert()
  const basis = new Matrix3().setFromMatrix4(matrix)
  if (transform && !basis.determinant()) return
  const view = new Matrix3()
    .setFromMatrix4(camera.matrixWorldInverse)
    .multiply(basis)
  const packet = controller.packet()!
  // A downstream modifier may discard element identities. Never substitute
  // its render offsets for a missing persistent handle on the editable base.
  if (editable && !packet.editable) return
  const selection = editable
    ? tool === 'E'
      ? {center: editable.active, selectionPivot: undefined}
      : editablePivot(editable, inverse, settings)
    : transform
      ? selectionPivot(
          pick.anchors!,
          pick.parts ?? [],
          inverse,
          settings,
          pick.mode === 'vertex' ? packet : undefined,
        )
      : {
          center:
            tool === 'K'
              ? mesh.geometry.boundingBox!.getCenter(new Vector3())
              : centroid(pick.anchors!),
          selectionPivot: undefined,
        }
  const center = sharedCenter?.clone().applyMatrix4(inverse) ?? selection.center
  const origin =
    sharedCenter && settings.pivot !== 'individual'
      ? {kind: 'cursor' as const, values: center.toArray()}
      : selection.selectionPivot
  const pivot = proj.project(center)
  const start = mouse?.clone() ?? pivot.clone().add(new Vector2(80, 0))
  const world = center.clone().applyMatrix4(matrix)
  const ndc = world.clone().project(camera)
  const refs = editable
    ? {anchors: editable.anchors}
    : meshReferences(mesh, pick, tool)
  const normal =
    editable && tool === 'E'
      ? polygonNormal(editable.anchors)
      : pick.normal && new Vector3().fromArray(pick.normal)
  if (tool === 'E' && !normal?.lengthSq()) return
  const axis: Axis | undefined = tool === 'K' ? 'X' : undefined
  sharedSnap?.addSource(mesh, matrix, packet, refs.anchors, editable?.selected)
  const {targets, surface, addSource} =
    sharedSnap ??
    gestureTargets(
      tool === 'G' ? settings.snapTarget : 'increment',
      mesh,
      matrix,
      packet,
      refs.anchors,
      proj.project,
      camera,
      canvas,
      editable?.selected,
    )
  return {
    matrix,
    packet,
    editable,
    wirePick:
      !editable && packet?.wires
        ? selectedWires(packet, faces.capture())
        : undefined,
    canvas,
    settings,
    transform,
    origin,
    basis,
    view,
    targets,
    surface,
    addSource,
    tool,
    controller,
    faces,
    pick,
    shape,
    size,
    center,
    pivot,
    start,
    axis,
    normal,
    proj,
    rect,
    refs,
    revision: controller.revision(),
    restore: faces.snapshot(),
    stamp: controller.linkStamp(),
    time: controller.object.sheet.sequence.position,
    screenDelta(d: Vector2) {
      const p = ndc.clone()
      p.x += (2 * d.x) / rect.width
      p.y -= (2 * d.y) / rect.height
      return p.unproject(camera).applyMatrix4(inverse).sub(center)
    },
  }
}
export type Gesture = NonNullable<ReturnType<typeof beginGesture>> & {
  duplicate?: boolean
}
export type GestureInput = {
  axis?: Axis
  local?: boolean
  plane?: Axis
  cursor: Vector2
  digits: string
  snap: boolean
  fine: boolean
  slide?: Vector2
  radius?: number
  influence?: Gesture['settings']['influence']
  segments?: number
  companion?: number
}
export function constrainGesture(
  g: Gesture,
  input: GestureInput,
  axis: Axis,
  plane: boolean,
): GestureInput {
  if (!g.transform) return {...input, axis}
  const current = input.plane ?? input.axis
  const local = g.settings.orientation === 'local'
  const next = constrain(
    current
      ? {
          axis: axes.indexOf(current),
          plane: !!input.plane,
          local: input.local ?? local,
        }
      : undefined,
    axes.indexOf(axis),
    plane,
    local,
  )
  return {
    ...input,
    axis: next && !next.plane ? axis : undefined,
    plane: next?.plane ? axis : undefined,
    local: next?.local,
    fine: plane ? false : input.fine,
  }
}
export function gestureBasis(g: Gesture, input: GestureInput) {
  if (!g.transform) return new Matrix3()
  if (g.tool === 'R' && !input.axis && !input.plane) return g.view
  return input.local ?? g.settings.orientation === 'local'
    ? new Matrix3()
    : g.basis
}
export function solveGesture(g: Gesture, input: GestureInput) {
  const {tool, shape, size, center, proj, pick, refs, start, normal, pivot} = g
  const {axis, cursor, digits, snap, fine} = input
  const d = cursor
    .clone()
    .sub(start)
    .multiplyScalar(fine ? 0.1 : 1)
  const direct = digits.length > 0
  const scalar = (n: number, step = 0.1) =>
    direct
      ? Number(digits)
      : snap
        ? roundStep(n, step * (fine && g.transform ? 0.1 : 1))
        : n
  const meters = (v: Vector3) => proj.axisDrag(center, v).distance(d)
  const update = (
    effect: Parameters<typeof appendEffect>[1],
  ): Solid & {motion?: Motion} => {
    if (g.editable && (effect.kind === 'rotate' || effect.kind === 'scale'))
      return {size, shape, motion: effect}
    return {size, shape: appendEffect(shape, effect)}
  }
  const meshStep = (step: MeshStep) => {
    if (g.editable && step.tool === 'G')
      return {
        step,
        size,
        shape,
        motion: {
          kind: 'move' as const,
          anchors: [],
          delta: step.delta,
          radius: step.radius,
        },
      }
    if (g.editable && step.tool === 'E')
      return {
        step,
        size,
        shape,
        motion: {kind: 'extrude' as const, depth: step.depth},
      }
    return {
      step,
      size,
      shape:
        g.duplicate && step.tool === 'G'
          ? duplicateSelection(g, step.delta)
          : applyMeshStep(shape, pick, refs, step),
    }
  }
  const result = (
    {step, motion, ...solid}: Solid & {step?: MeshStep; motion?: Motion},
    value: string,
    target?: Vector2,
    statusValue = value,
  ) => ({
    solid,
    motion,
    step,
    value,
    statusValue,
    target,
    influence: input.influence,
  })
  const format = (n: number, suffix = 'm') =>
    (direct ? digits : Number(n.toFixed(4))) + ' ' + suffix
  const display = (value: number) => digits || String(Number(value.toFixed(3)))
  const basis = gestureBasis(g, input)
  const inverse = basis.clone().invert()
  const line = axis ? unit(axis) : undefined
  const dx = (d.x - d.y) * 0.005
  const falloff =
    g.settings.proportional && !g.duplicate
      ? {radius: input.radius ?? g.settings.radius ?? 1}
      : {}
  if (tool === 'G' && input.slide && g.editable) {
    const distance = (cursor.x - input.slide.x) / (fine ? 2000 : 200)
    const factor = direct
      ? Number(digits)
      : Math.max(-0.999, Math.min(0.999, scalar(0.25 + distance)))
    return result(
      {size, shape, motion: {kind: 'slide', factor}},
      display(factor),
    )
  }
  if (tool === 'G') {
    const delta = line
      ? line
          .clone()
          .multiplyScalar(
            direct
              ? Number(digits)
              : meters(line.clone().applyMatrix3(inverse)),
          )
      : g.screenDelta(d).applyMatrix3(basis)
    const excluded = input.plane && unit(input.plane)
    if (excluded) delta.projectOnPlane(excluded)
    let target: Vector2 | undefined
    if (!line && direct) {
      if (delta.lengthSq() < 1e-18)
        delta.setComponent(input.plane === 'X' ? 1 : 0, 1)
      delta.setLength(Number(digits))
    } else if (snap && !direct) {
      if (g.settings.snapTarget === 'increment') {
        delta
          .toArray()
          .forEach((n, i) => delta.setComponent(i, scalar(n, g.settings.step)))
      } else {
        let best = 14
        function consider(point: Vector3, screen: Vector2) {
          const distance = cursor.distanceTo(screen)
          if (distance >= best) return
          const candidate = point.clone().sub(center).applyMatrix3(basis)
          // A point at the same pixel can still be unreachable on this axis.
          if (line && candidate.clone().cross(line).lengthSq() > 1e-12) return
          if (excluded && Math.abs(candidate.dot(excluded)) > 1e-6) return
          best = distance
          delta.copy(candidate)
          if (line) delta.projectOnVector(line)
          if (excluded) delta.projectOnPlane(excluded)
          target = screen
        }
        const hit = g.surface(cursor)
        if (hit) consider(hit, proj.project(hit))
        for (const t of g.targets.values()) consider(t.point, t.screen)
      }
    }
    return result(
      meshStep({
        tool,
        delta: delta.clone().applyMatrix3(inverse).toArray(),
        ...falloff,
      }),
      direct
        ? format(Number(digits))
        : delta
            .toArray()
            .map((x) => Number(x.toFixed(4)))
            .join(' / ') + ' m',
      target,
      digits ||
        (line
          ? display(delta.dot(line))
          : delta.toArray().map(display).join(', ')),
    )
  }
  const frame = {
    ...refs,
    ...falloff,
    ...(g.origin ? {pivot: g.origin} : {}),
    ...(basis.equals(new Matrix3()) ? {} : {basis: basis.toArray()}),
  }
  if (tool === 'R') {
    const a = start.clone().sub(pivot),
      b = cursor.clone().sub(pivot)
    const normal = unit(axis ?? input.plane ?? 'Z')
      .applyMatrix3(inverse)
      .applyMatrix3(g.view)
    const sign = normal.z >= 0 ? 1 : -1
    const angle = scalar(
      (a.length() < 8
        ? cursor.x - start.x
        : (-sign * Math.atan2(a.cross(b), a.dot(b)) * 180) / Math.PI) *
        (fine ? 0.1 : 1),
      5,
    )
    return result(
      update({
        kind: 'rotate',
        ...frame,
        axis: axis ?? input.plane ?? 'Z',
        angle,
      }),
      format(angle, '°'),
      undefined,
      display(angle) + '°',
    )
  }
  if (tool === 'S') {
    const radius = start.distanceTo(pivot)
    const factor = scalar(
      radius < 8
        ? 1 + dx
        : 1 + (cursor.distanceTo(pivot) / radius - 1) * (fine ? 0.1 : 1),
    )
    return result(
      update({
        kind: 'scale',
        ...frame,
        axis: input.plane
          ? ({X: 'YZ', Y: 'XZ', Z: 'XY'} as const)[input.plane]
          : axis ?? 'XYZ',
        factor,
      }),
      format(factor, '×'),
      undefined,
      display(factor) + '×',
    )
  }
  if (tool === 'K') {
    const offset = scalar(center.dot(line!) + meters(line!))
    return result(
      update({kind: 'planeCut', axis: axis!, offset}),
      format(offset),
    )
  }
  if (tool === 'L') {
    const pct = scalar(50 + d.x / 3, 5)
    return result(meshStep({tool, ratio: pct / 100}), format(pct, '%'))
  }
  if (tool === 'T' || tool === 'J' || tool === 'F')
    return result(meshStep({tool}), '')
  if (tool === 'B') {
    const radius = scalar(Math.abs(dx), 0.01)
    const segments = input.segments ?? 4
    return result(meshStep({tool, radius, segments}), format(radius))
  }
  if (tool === 'H') {
    const thickness = scalar(Math.abs(normal ? meters(normal) : dx), 0.01)
    return result(meshStep({tool, thickness}), format(thickness))
  }
  if (tool === 'V') {
    const width = scalar(Math.abs(dx), 0.01)
    return result(meshStep({tool, width}), format(width))
  }
  const amount = scalar(tool === 'I' ? Math.abs(dx) : meters(normal!), 0.01)
  if (tool === 'P')
    return result(
      pushFace(
        {size, shape},
        {role: pick.role!, normal: pick.normal!, point: pick.point!},
        amount,
      ),
      format(amount),
    )
  return result(
    meshStep({
      tool,
      inset: tool === 'I' ? amount : input.companion ?? 0,
      depth: tool === 'E' ? amount : input.companion ?? 0,
    }),
    format(amount),
  )
}
