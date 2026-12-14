import {topologyOf} from './mesh'
import {semanticSelection} from './semantics'
import {Vector2, Vector3, type Camera} from 'three'
import {appendEffect, maxEffects, type Axis, type Solid} from './document'
import type {SolidController} from './commands'
import {localProjection} from './ground'
import {toolsFor, type Tool} from './operators'
import {referenceSelection} from './references'
import type {FaceSelection} from './selection'
import {pushFace} from './operations'

export const axes: Axis[] = ['X', 'Y', 'Z']
export const unit = (axis: Axis) =>
  new Vector3().setComponent(axes.indexOf(axis), 1)
export function centroid(anchors: number[]) {
  const center = new Vector3()
  for (let i = 0; i < anchors.length; i += 3)
    center.add(new Vector3().fromArray(anchors, i))
  return center.multiplyScalar(3 / anchors.length)
}

export function beginGesture(
  tool: Tool,
  controller: SolidController,
  faces: FaceSelection,
  canvas: HTMLCanvasElement,
  camera: Camera,
  mouse?: Vector2,
) {
  const pick = faces.read()
  if (!pick || !toolsFor(pick).includes(tool) || !controller.isExact()) return
  const {shape, size} = controller.read()
  if (tool !== 'P' && (shape.effects?.length ?? 0) >= maxEffects) return
  const mesh = faces.mesh
  mesh.updateWorldMatrix(true, false)
  camera.updateWorldMatrix(true, false)
  const rect = canvas.getBoundingClientRect()
  const matrix = mesh.matrixWorld.clone()
  const proj = localProjection(camera, matrix, rect)
  const center =
    tool === 'K'
      ? mesh.geometry.boundingBox!.getCenter(new Vector3())
      : centroid(pick.anchors!)
  const pivot = proj.project(center)
  const start = mouse?.clone() ?? pivot.clone().add(new Vector2(80, 0))
  const world = center.clone().applyMatrix4(matrix)
  const ndc = world.clone().project(camera)
  const inverse = matrix.clone().invert()
  const selected = 'VBEIF'.includes(tool)
    ? pick.parts!.flat()
    : pick.anchors ?? []
  const refs =
    'EIH'.includes(tool) && pick.count === 1
      ? semanticSelection(mesh, selected, pick.role)
      : referenceSelection(topologyOf(mesh.geometry), selected)
  const normal = pick.normal && new Vector3().fromArray(pick.normal)
  const axis =
    tool === 'R'
      ? axes.reduce((a, b) =>
          Math.abs(proj.eye.clone().sub(center).dot(unit(a))) >=
          Math.abs(proj.eye.clone().sub(center).dot(unit(b)))
            ? a
            : b,
        )
      : tool === 'K'
        ? 'X'
        : undefined
  const packet = controller.packet()!
  const targets = new Map<string, {point: Vector3; screen: Vector2}>()
  if (tool === 'G') {
    const skip = new Set<string>()
    for (let i = 0; i < selected.length; i += 3)
      skip.add(selected.slice(i, i + 3).join())
    for (const i of packet.edgeEndpoints) {
      const point = new Vector3().fromArray(packet.positions, 3 * i)
      const key = point.toArray().join()
      if (!skip.has(key) && !targets.has(key))
        targets.set(key, {point, screen: proj.project(point)})
    }
  }
  return {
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
    targets,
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
export type Gesture = NonNullable<ReturnType<typeof beginGesture>>
export type GestureInput = {
  axis?: Axis
  plane?: Axis
  cursor: Vector2
  digits: string
  snap: boolean
  fine: boolean
  segments?: number
  companion?: number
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
    direct ? Number(digits) : snap ? Math.round(n / step) * step : n
  const meters = (v: Vector3) => proj.axisDrag(center, v).distance(d)
  const update = (effect: Parameters<typeof appendEffect>[1]): Solid => ({
    size,
    shape: appendEffect(shape, effect),
  })
  const result = (solid: Solid, value: string, target?: Vector2) => ({
    solid,
    value,
    target,
  })
  const format = (n: number, suffix = 'm') =>
    (direct ? digits : Number(n.toFixed(4))) + ' ' + suffix
  const line = axis ? unit(axis) : undefined
  const dx = (d.x - d.y) * 0.005
  if (tool === 'G') {
    const delta = line
      ? line.clone().multiplyScalar(direct ? Number(digits) : meters(line))
      : g.screenDelta(d)
    const excluded = input.plane && unit(input.plane)
    if (excluded) delta.projectOnPlane(excluded)
    let target: Vector2 | undefined
    if (!line && direct) {
      if (!delta.lengthSq()) delta.setComponent(input.plane === 'X' ? 1 : 0, 1)
      delta.setLength(Number(digits))
    } else if (snap && !direct) {
      let best = 12
      const destination = proj.project(center.clone().add(delta))
      for (const t of g.targets.values()) {
        const dist = destination.distanceTo(t.screen)
        if (dist >= best) continue
        // A target close in screen space can be far behind the constrained
        // point. Never advertise a vertex that the selected axis cannot reach.
        if (line && t.point.clone().sub(center).cross(line).lengthSq() > 1e-12)
          continue
        if (
          excluded &&
          Math.abs(t.point.clone().sub(center).dot(excluded)) > 1e-6
        )
          continue
        best = dist
        delta.copy(t.point).sub(center)
        if (line) delta.projectOnVector(line)
        if (excluded) delta.projectOnPlane(excluded)
        target = proj.project(center.clone().add(delta))
      }
      if (!target)
        delta.toArray().forEach((n, i) => delta.setComponent(i, scalar(n)))
    }
    return result(
      update({kind: 'move', ...refs, delta: delta.toArray()}),
      direct
        ? format(Number(digits))
        : delta
            .toArray()
            .map((x) => Number(x.toFixed(4)))
            .join(' / ') + ' m',
      target,
    )
  }
  if (tool === 'R') {
    const a = start.clone().sub(pivot),
      b = a.clone().add(d)
    const sign = proj.eye.clone().sub(center).dot(line!) >= 0 ? 1 : -1
    const angle = scalar(
      a.length() < 8
        ? d.x
        : (-sign * Math.atan2(a.cross(b), a.dot(b)) * 180) / Math.PI,
      5,
    )
    return result(
      update({kind: 'rotate', ...refs, axis: axis!, angle}),
      format(angle, '°'),
    )
  }
  if (tool === 'S') {
    const radius = start.distanceTo(pivot)
    const factor = scalar(
      radius < 8 ? 1 + dx : start.clone().add(d).distanceTo(pivot) / radius,
    )
    return result(
      update({
        kind: 'scale',
        ...refs,
        axis: input.plane
          ? ({X: 'YZ', Y: 'XZ', Z: 'XY'} as const)[input.plane]
          : axis ?? 'XYZ',
        factor,
      }),
      format(factor, '×'),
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
    return result(
      update({kind: 'loopCut', ...refs, ratio: pct / 100}),
      format(pct, '%'),
    )
  }
  if (tool === 'T') return result(update({kind: 'split', ...refs}), '')
  if (tool === 'J') return result(update({kind: 'weld', ...refs}), '')
  if (tool === 'F')
    return result(
      update({kind: 'bridge', ...refs, firstSize: pick.parts![0].length / 3}),
      '',
    )
  if (tool === 'B') {
    const radius = scalar(Math.abs(dx), 0.01)
    const segments = input.segments ?? 4
    return result(
      update({kind: 'fillet', ...refs, radius, segments}),
      format(radius),
    )
  }
  if (tool === 'H') {
    const thickness = scalar(Math.abs(normal ? meters(normal) : dx), 0.01)
    return result(
      update({kind: 'shell', ...refs, thickness}),
      format(thickness),
    )
  }
  if (tool === 'V') {
    const width = scalar(Math.abs(dx), 0.01)
    return result(
      update({
        kind: pick.count === 1 ? 'edgeBevel' : 'bevelEdges',
        ...refs,
        width,
      }),
      format(width),
    )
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
    update({
      kind: 'faceDetail',
      ...refs,
      ...(pick.count === 1
        ? {}
        : {parts: pick.parts!.map((p) => p.length / 3)}),
      inset: tool === 'I' ? amount : input.companion ?? 0,
      depth: tool === 'E' ? amount : input.companion ?? 0,
    }),
    format(amount),
  )
}
