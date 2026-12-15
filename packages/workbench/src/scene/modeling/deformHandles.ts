import {type Box3, Vector3} from 'three'
import type {Axis} from './document'
import type {Operation, OperationValue} from './recipes'
import type {ControlModel} from './viewportControls'

// Same proper rotation as modeling-wasm/poly.rs. Pipe is Z-up.
export function pipeToLocal(point: OperationValue): Vector3 {
  const [x, y, z] = point as number[]
  return new Vector3(x, z, -y || 0)
}
export function localToPipe(point: Vector3): [number, number, number] {
  return [point.x, -point.z || 0, point.y]
}

const axes = {
  x: new Vector3(1, 0, 0),
  y: new Vector3(0, 0, -1),
  z: new Vector3(0, 1, 0),
}
type PipeAxis = keyof typeof axes

export function deformDefaults(op: string, bounds: Box3): Operation {
  const {x, y, z} = bounds.getSize(new Vector3())
  const axis = y >= Math.max(x, z) ? 'z' : x >= z ? 'x' : 'y'
  if (op === 'lattice') {
    // The low three bits select the upper end of each Pipe dimension.
    const corners = Array.from({length: 8}, (_, i) =>
      localToPipe(
        new Vector3(
          i & 1 ? bounds.max.x : bounds.min.x,
          i & 4 ? bounds.max.y : bounds.min.y,
          i & 2 ? bounds.min.z : bounds.max.z,
        ),
      ),
    )
    return {kind: 'operation', op, params: {corners}}
  }
  if (op === 'curve') {
    const center = bounds.getCenter(new Vector3())
    const span = Math.max(x, y, z)
    const path = [
      center.clone().addScaledVector(axes[axis], -span / 2),
      center,
      center
        .clone()
        .addScaledVector(axes[axis], span / 2)
        .addScaledVector(axis === 'z' ? axes.x : axes.z, span / 5),
    ].map(localToPipe)
    return {kind: 'operation', op, params: {axis, path}}
  }
  return {
    kind: 'operation',
    op,
    params: {axis, amount: op === 'taper' ? 0.5 : 45, segments: 8},
  }
}

function pointHandles(effect: Operation, axis: Axis): ControlModel<Operation> {
  const field = effect.op === 'curve' ? 'path' : 'corners'
  const values = effect.params[field] as OperationValue[]
  const points = values.map(pipeToLocal)
  const guides: Vector3[][] = []
  if (field === 'path') guides.push(points)
  else {
    // Adjacent corners differ by one bit. Draw each cage edge once.
    points.forEach((point, i) => {
      for (const bit of [1, 2, 4])
        if (!(i & bit)) guides.push([point, points[i | bit]])
    })
  }
  const key = {X: 'x', Y: 'y', Z: 'z'}[axis] as PipeAxis
  const direction = new Vector3()
  direction[key] = 1
  return {
    guides,
    handles: points.map((point, index) => ({
      point,
      direction,
      field,
      index,
      value: point[key],
      change: (v) => {
        const moved = point.clone()
        moved[key] = v
        const next = values.slice()
        next[index] = localToPipe(moved)
        return {...effect, params: {...effect.params, [field]: next}}
      },
    })),
  }
}

export function deformHandles(
  effect: Operation,
  bounds: Box3,
  axis: Axis,
): ControlModel<Operation> {
  const {op, params} = effect
  if (op === 'curve' || op === 'lattice') return pointHandles(effect, axis)
  const along = axes[params.axis as PipeAxis]
  const across = params.axis === 'z' ? axes.x : axes.z
  const side = new Vector3().crossVectors(along, across)
  const center = bounds.getCenter(new Vector3())
  const size = bounds.getSize(new Vector3())
  const span = Math.max(1e-6, Math.abs(size.dot(along)))
  const width = Math.abs(size.dot(across))
  const depth = Math.abs(size.dot(side))
  const amount = params.amount as number

  // Sample the bounding box rails using the kernel's centered twist and bend.
  // t is the signed fractional distance along the longitudinal axis.
  function sample(t: number, offset: number, lateral: number, value = amount) {
    const angle = (value * Math.PI) / 180
    const p = across
      .clone()
      .multiplyScalar(offset)
      .addScaledVector(side, lateral)
    if (op === 'bend' && Math.abs(angle) > 1e-5) {
      const radius = span / angle
      const r = radius - offset
      return center
        .clone()
        .addScaledVector(side, lateral)
        .addScaledVector(along, r * Math.sin(t * angle))
        .addScaledVector(across, radius - r * Math.cos(t * angle))
    }
    if (op === 'twist') p.applyAxisAngle(along, angle * t)
    if (op === 'taper')
      p.multiplyScalar(1 + (t + 0.5) * Math.max(-0.95, Math.min(4, value)))
    return p.addScaledVector(along, span * t).add(center)
  }
  const rails = [
    [1, 1],
    [-1, 1],
    [-1, -1],
    [1, -1],
  ].map(([u, v]) =>
    Array.from({length: 25}, (_, i) =>
      sample(i / 24 - 0.5, (u * width) / 2, (v * depth) / 2),
    ),
  )
  const guides = [
    ...rails,
    ...[0, 24].map((i) => [...rails, rails[0]].map((line) => line[i])),
  ]
  if (op === 'bend')
    guides.push(Array.from({length: 25}, (_, i) => sample(i / 24 - 0.5, 0, 0)))

  // Drag along the endpoint tangent. Its speed converts metres back to
  // degrees, including the change in bend radius as the angle varies.
  const end = (v: number) =>
    op === 'bend' ? sample(0.5, 0, 0, v) : sample(0.5, width / 2, depth / 2, v)
  const velocity =
    op === 'taper'
      ? end(1).sub(end(0))
      : end(amount + 0.01)
          .sub(end(amount - 0.01))
          .multiplyScalar(50)
  const scale = 1 / Math.max(velocity.length(), 1e-6)
  return {
    guides,
    handles: [
      {
        point: end(amount),
        direction: velocity.normalize(),
        scale,
        step: op === 'taper' ? 0.01 : 1,
        value: amount,
        field: 'amount',
        change: (v) => ({
          ...effect,
          params: {
            ...params,
            amount: op === 'taper' ? Math.max(-0.95, Math.min(4, v)) : v,
          },
        }),
      },
    ],
  }
}
