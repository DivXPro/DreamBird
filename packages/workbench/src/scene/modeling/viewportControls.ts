import {type Box3, Matrix4, type Vector2, Vector3, type Camera} from 'three'
import {appendEffect, type Axis, type Solid} from './document'
import {
  deformDefaults,
  deformHandles,
  localToPipe,
  pipeToLocal,
} from './deformHandles'
import {validOperation, type Operation, type OperationValue} from './recipes'
import {unit} from './gesture'

export type ControlHandle<T> = {
  point: Vector3
  direction: Vector3
  value: number
  change: (value: number) => T
  field: string
  scale?: number
  step?: number
  index?: number
}
export type ControlModel<T> = {guides: Vector3[][]; handles: ControlHandle<T>[]}

export const deformTools = ['bend', 'twist', 'taper', 'curve', 'lattice']
export const solidTools = ['bisect', 'solidify', 'cut']

export function toolDefaults(op: string, box: Box3): Operation {
  const center = box.getCenter(new Vector3())
  const size = box.getSize(new Vector3())
  const thickness = Math.min(size.x, size.y, size.z) / 12
  if (op === 'bisect')
    return {
      kind: 'operation',
      op,
      params: {normal: [0, 0, 1], offset: center.y, clear: false},
    }
  if (op === 'solidify') return {kind: 'operation', op, params: {thickness}}
  if (op === 'cut') {
    return {
      kind: 'operation',
      op,
      params: {
        radius: thickness,
        height: size.y + 2 * thickness,
        positions: [localToPipe(center)],
      },
    }
  }
  return deformDefaults(op, box)
}

// Edit an existing modifier in place. Never replace its id, downstream
// references or the seed dimensions with values from a preview packet.
export function applyControl(
  base: Solid,
  effect: Operation,
  id?: string,
): Solid | undefined {
  if (!validOperation(effect)) return
  const {shape} = base
  if (!id) return {...base, shape: appendEffect(shape, effect)}
  const source = shape.effects?.find((e) => e.id === id && e.enabled)
  if (source?.kind !== 'operation' || source.op !== effect.op) return
  return {
    ...base,
    shape: {
      ...shape,
      effects: shape.effects!.map((e) =>
        e === source ? {...effect, id, enabled: true} : e,
      ),
    },
  }
}

export function patchOperation(
  effect: Operation,
  fields: Operation['params'],
): Operation {
  return {...effect, params: {...effect.params, ...fields}}
}

export function viewportRay(camera: Camera, matrix: Matrix4, rect: DOMRect) {
  const inverse = new Matrix4()
    .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    .multiply(matrix)
    .invert()
  return (p: Vector2, z = -1) =>
    new Vector3(
      (p.x * 2) / rect.width - 1,
      1 - (2 * p.y) / rect.height,
      z,
    ).applyMatrix4(inverse)
}

// The plane passes through both screen rays, including in orthographic views.
export function lineCut(
  effect: Operation,
  ray: ReturnType<typeof viewportRay>,
  a: Vector2,
  b: Vector2,
) {
  if (a.distanceTo(b) < 4) return
  const point = ray(a)
  const normal = ray(b).sub(point).cross(ray(a, 0).sub(point)).normalize()
  if (!normal.lengthSq()) return
  return patchOperation(effect, {
    normal: localToPipe(normal),
    offset: normal.dot(point),
  })
}

export function appendPoint(
  effect: Operation,
  ray: ReturnType<typeof viewportRay>,
  p: Vector2,
  axis: Axis,
) {
  const key = effect.op === 'curve' ? 'path' : 'positions'
  const list = effect.params[key] as OperationValue[]
  if (list.length >= 128) return
  const last = pipeToLocal(list[list.length - 1])
  const origin = ray(p)
  const direction = ray(p, 0).sub(origin).normalize()
  const n = unit(effect.op === 'cut' ? 'Y' : axis)
  const d = direction.dot(n)
  if (Math.abs(d) < 1e-6) return
  const t = last.sub(origin).dot(n) / d
  if (t <= 0) return
  return patchOperation(effect, {
    [key]: [...list, localToPipe(origin.addScaledVector(direction, t))],
  })
}

export function operationHandles(
  effect: Operation,
  box: Box3,
  axis: Axis,
): ControlModel<Operation> {
  const {op, params: p} = effect
  if (deformTools.includes(op)) return deformHandles(effect, box, axis)
  const handles: ControlHandle<Operation>[] = []
  const guides: Vector3[][] = []
  const center = box.getCenter(new Vector3())
  const size = box.getSize(new Vector3())
  const span = Math.max(0.001, size.length() / 2)
  const add = (
    field: string,
    point: Vector3,
    direction: Vector3,
    scale = 1,
    step = 0.01,
  ) => {
    const value = p[field]
    if (typeof value !== 'number') return
    handles.push({
      field,
      point,
      direction,
      scale,
      step,
      value,
      change: (v) => patchOperation(effect, {[field]: v}),
    })
  }
  const up = unit('Y'),
    right = unit('X')
  if (op === 'bisect') {
    const normal = pipeToLocal(p.normal).normalize()
    const anchor = center
      .clone()
      .addScaledVector(normal, Number(p.offset) - center.dot(normal))
    const u = normal
      .clone()
      .cross(Math.abs(normal.y) < 0.95 ? up : right)
      .normalize()
    const v = normal.clone().cross(u)
    const ring = [
      [-1, -1],
      [-1, 1],
      [1, 1],
      [1, -1],
      [-1, -1],
    ].map(([a, b]) =>
      anchor
        .clone()
        .addScaledVector(u, a * span)
        .addScaledVector(v, b * span),
    )
    guides.push(ring, [
      anchor,
      anchor.clone().addScaledVector(normal, span / 2),
    ])
    add('offset', anchor, normal)
    for (const [i, dir] of [u, v].entries()) {
      const pivot = dir.clone().cross(normal).normalize()
      const tip = anchor.clone().addScaledVector(dir, span)
      guides.push([anchor, tip])
      handles.push({
        field: 'normal',
        index: i,
        point: tip,
        direction: normal,
        value: 0,
        scale: 180 / Math.PI / span,
        step: 1,
        change: (degrees) => {
          const rotated = normal
            .clone()
            .applyAxisAngle(pivot, (degrees * Math.PI) / 180)
          return patchOperation(effect, {
            normal: localToPipe(rotated),
            offset: rotated.dot(anchor),
          })
        },
      })
    }
  } else if (op === 'solidify') {
    const start = center.clone().setY(box.max.y)
    const end = start.clone().addScaledVector(up, Number(p.thickness))
    guides.push([start, end])
    add('thickness', end, up)
  } else if (op === 'cut') {
    const radius = Number(p.radius),
      height = Number(p.height)
    const values = p.positions as OperationValue[]
    values.forEach((value, index) => {
      const point = pipeToLocal(value)
      const top = point.clone().addScaledVector(up, height / 2)
      const bottom = point.clone().addScaledVector(up, -height / 2)
      const rim = top.clone().addScaledVector(right, radius)
      guides.push(
        [bottom, top],
        Array.from({length: 33}, (_, i) =>
          top
            .clone()
            .add(
              new Vector3(
                Math.cos((i * Math.PI) / 16) * radius,
                0,
                Math.sin((i * Math.PI) / 16) * radius,
              ),
            ),
        ),
      )
      const direction = unit(axis)
      handles.push({
        field: 'positions',
        index,
        point: top,
        direction,
        value: point.dot(direction),
        change: (v) => {
          const next = values.slice()
          next[index] = localToPipe(
            point.clone().addScaledVector(direction, v - point.dot(direction)),
          )
          return patchOperation(effect, {positions: next})
        },
      })
      if (index === 0) {
        add('radius', rim, right)
        add('height', bottom, up.clone().negate(), 2)
      }
    })
  } else {
    // Dimensions of primitive operations are in the construction frame.
    const radius = Number(
      p.radius ?? p.outer ?? (Number(p.module || 0) * Number(p.teeth || 0)) / 2,
    )
    const height = Number(
      p.height ?? Number(p.pitch || 0) * Number(p.turns || 0),
    )
    const base = new Vector3()
    const top = base.clone().setY(height / 2)
    const at = (x: number, y = 0) => new Vector3(x, y, 0)
    add('radius', at(radius), right)
    add('outer', at(radius), right)
    add('height', top, up, 2)
    add('depth', new Vector3(0, 0, -Number(p.depth)), unit('Z').negate())
    add('top', at(Number(p.top), height / 2), right)
    add('inner', new Vector3(0, 0, Number(p.inner)), unit('Z'))
    add('tube', at(radius, Number(p.tube)), up)
    add('pitch', at(radius, Number(p.pitch)), up)
    add('module', at(radius), right, 2 / Number(p.teeth), 0.001)
    add('bore', at(Number(p.bore)), right)
    for (const handle of handles) guides.push([base, handle.point])
  }
  return {guides, handles}
}
