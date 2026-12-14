import {Vector3} from 'three'
import {
  patternKinds,
  profileXZ,
  validEffect,
  type Axis,
  type Effect,
  type Pattern,
  type Solid,
} from './document'

export type PatternStep = Extract<Effect, Pattern>
export function patternStep(solid: Solid, id: string) {
  return solid.shape.effects?.find(
    (e): e is PatternStep =>
      e.id === id && e.enabled && patternKinds.some((k) => k === e.kind),
  )
}

const unit = {
  X: new Vector3(1, 0, 0),
  Y: new Vector3(0, 1, 0),
  Z: new Vector3(0, 0, 1),
}
export type PatternHandle = {
  point: Vector3
  direction: Vector3
  value: number
  change: (value: number) => PatternStep
}
export function movePattern(
  solid: Solid,
  handle: PatternHandle,
  delta: number,
  precise: boolean,
): Solid | undefined {
  if (!Number.isFinite(delta)) return
  const scale = precise ? 100 : 10
  const amount = Math.round(delta * scale) / scale
  if (!amount) return solid
  const next = handle.change(Number((handle.value + amount).toFixed(10)))
  if (!validEffect(next)) return
  const {shape} = solid
  return {
    ...solid,
    shape: {
      ...shape,
      effects: shape.effects?.map((e) => (e.id === next.id ? next : e)),
    },
  }
}

// Guides and handles are expressed in the original mesh's local frame,
// just like the inputs to the Rust operators. They never enter the scene.
export function patternGuides(solid: Solid, step: PatternStep, axis: Axis) {
  const {width, height, depth} = solid.size
  const guides: Vector3[][] = []
  const handles: PatternHandle[] = []
  const origin = new Vector3()
  switch (step.kind) {
    case 'mirror': {
      const direction = unit[step.axis]
      const center = direction.clone().multiplyScalar(step.offset)
      if (step.axis !== 'Y') center.y = height / 2
      const u = step.axis === 'X' ? unit.Z : unit.X
      const v = step.axis === 'Y' ? unit.Z : unit.Y
      const halfU = (step.axis === 'X' ? depth : width) * 0.6
      const halfV = (step.axis === 'Y' ? depth : height) * 0.6
      guides.push(
        [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
          [-1, -1],
        ].map(([a, b]) =>
          center
            .clone()
            .addScaledVector(u, a * halfU)
            .addScaledVector(v, b * halfV),
        ),
      )
      handles.push({
        point: center,
        direction,
        value: step.offset,
        change: (offset) => ({...step, offset}),
      })
      break
    }
    case 'linearArray': {
      const direction = unit[step.axis]
      const point = direction.clone().multiplyScalar(step.spacing)
      guides.push([origin, point.clone().multiplyScalar(step.count - 1)])
      handles.push({
        point,
        direction,
        value: step.spacing,
        change: (spacing) => ({...step, spacing}),
      })
      break
    }
    case 'radialArray': {
      // Rust offsets the pivot along +X, or +Z for a rotation about X.
      const direction = step.axis === 'X' ? unit.Z : unit.X
      const pivot = direction.clone().multiplyScalar(step.radius)
      const arc = (step.step * (step.count - 1) * Math.PI) / 180
      guides.push(
        [origin, pivot],
        Array.from({length: 65}, (_, i) =>
          pivot
            .clone()
            .negate()
            .applyAxisAngle(unit[step.axis], (arc * i) / 64)
            .add(pivot),
        ),
      )
      handles.push({
        point: pivot,
        direction,
        value: step.radius,
        change: (radius) => ({...step, radius}),
      })
      break
    }
    case 'sweep':
    case 'bezierSweep':
    case 'arcSweep':
    case 'nurbsSweep':
    case 'compositeSweep': {
      const path = [origin]
      for (let i = 0; i < step.path.length; i += 3) {
        const point = new Vector3().fromArray(step.path, i)
        const index = i + 'XYZ'.indexOf(axis)
        path.push(point)
        handles.push({
          point,
          direction: unit[axis],
          value: step.path[index],
          change: (value) => ({
            ...step,
            path: step.path.map((p, j) => (j === index ? value : p)),
          }),
        })
      }
      if (step.kind === 'nurbsSweep') {
        const {degree, knots, weights} = step
        const curve = Array.from({length: 129}, (_, sample) => {
          if (sample === 128) return path[path.length - 1].clone()
          const t = sample / 128
          let basis: number[] = Array.from(
            {length: knots.length - 1},
            (_, i) => (knots[i] <= t && t < knots[i + 1] ? 1 : 0),
          )
          for (let d = 1; d <= degree; d++) {
            basis = Array.from({length: basis.length - 1}, (_, i) => {
              const left = knots[i + d] - knots[i]
              const right = knots[i + d + 1] - knots[i + 1]
              return (
                (left ? ((t - knots[i]) / left) * basis[i] : 0) +
                (right ? ((knots[i + d + 1] - t) / right) * basis[i + 1] : 0)
              )
            })
          }
          const point = new Vector3()
          let denominator = 0
          path.forEach((p, i) => {
            const weight = basis[i] * weights[i]
            point.addScaledVector(p, weight)
            denominator += weight
          })
          return denominator
            ? point.multiplyScalar(1 / denominator)
            : origin.clone()
        })
        guides.push(curve, path)
      } else if (step.kind === 'compositeSweep') {
        const curve: Vector3[] = []
        for (let i = 0; i + 3 < path.length; i += 3) {
          const [a, b, c, d] = path.slice(i, i + 4)
          for (let j = i === 0 ? 0 : 1; j <= 32; j++) {
            const t = j / 32,
              u = 1 - t
            curve.push(
              a
                .clone()
                .multiplyScalar(u ** 3)
                .addScaledVector(b, 3 * u * u * t)
                .addScaledVector(c, 3 * u * t * t)
                .addScaledVector(d, t ** 3),
            )
          }
        }
        guides.push(curve, path)
      } else if (step.kind === 'bezierSweep' && path.length === 4) {
        const [a, b, c, d] = path
        guides.push(
          Array.from({length: 65}, (_, i) => {
            const t = i / 64,
              u = 1 - t
            return a
              .clone()
              .multiplyScalar(u ** 3)
              .addScaledVector(b, 3 * u * u * t)
              .addScaledVector(c, 3 * u * t * t)
              .addScaledVector(d, t ** 3)
          }),
          path,
        )
      } else if (step.kind === 'arcSweep' && path.length === 3) {
        const [, mid, end] = path
        const normal = mid.clone().cross(end)
        const n2 = normal.lengthSq()
        if (n2 <= 1e-18 * mid.lengthSq() * end.lengthSq()) {
          guides.push(path)
        } else {
          const center = end
            .clone()
            .cross(normal)
            .multiplyScalar(mid.lengthSq())
            .add(normal.clone().cross(mid).multiplyScalar(end.lengthSq()))
            .multiplyScalar(1 / (2 * n2))
          // Twice the exterior angle at the through point also covers major arcs.
          const sweep =
            2 * Math.atan2(Math.sqrt(n2), mid.dot(end.clone().sub(mid)))
          const forward = normal.normalize().cross(center).negate()
          guides.push(
            Array.from({length: 65}, (_, i) => {
              const theta = (sweep * i) / 64
              return center
                .clone()
                .multiplyScalar(2 * Math.sin(theta / 2) ** 2)
                .addScaledVector(forward, Math.sin(theta))
            }),
            path,
          )
        }
      } else guides.push(path)
      break
    }
    case 'revolve': {
      const point = new Vector3(step.radius, 0, 0)
      const profile = profileXZ(solid.shape, solid.size)
      guides.push([origin, point])
      const at = (i: number, j: number) => {
        const r = step.radius + profile[i]
        const theta = (((step.angle * Math.PI) / 180) * j) / step.segments
        return new Vector3(
          r * Math.cos(theta),
          profile[i + 1],
          -r * Math.sin(theta),
        )
      }
      // Bound SVG work for dense sketches, while keeping both profile outlines exact.
      const stride = 2 * Math.ceil(profile.length / 64)
      for (let i = 0; i < profile.length; i += stride) {
        guides.push(Array.from({length: step.segments + 1}, (_, j) => at(i, j)))
      }
      for (const j of step.angle === 360 ? [0] : [0, step.segments]) {
        guides.push(
          Array.from({length: profile.length / 2 + 1}, (_, i) =>
            at((2 * i) % profile.length, j),
          ),
        )
      }
      handles.push({
        point,
        direction: unit.X,
        value: step.radius,
        change: (radius) => ({...step, radius}),
      })
      break
    }
    case 'loft': {
      const base = profileXZ(solid.shape, solid.size)
      const key = {X: 'x', Y: 'y', Z: 'z'}[axis] as 'x' | 'y' | 'z'
      for (const [i, level] of step.levels.entries()) {
        const points = level.points ?? base
        const loop: Vector3[] = []
        for (let j = 0; j < points.length; j += 2)
          loop.push(
            new Vector3(
              level.x + points[j] * level.sx,
              level.y,
              level.z + points[j + 1] * level.sz,
            ),
          )
        guides.push([...loop, loop[0]])
        handles.push({
          point: new Vector3(level.x, level.y, level.z),
          direction: unit[axis],
          value: level[key],
          change: (value) => ({
            ...step,
            levels: step.levels.map((l, j) =>
              j === i ? {...l, [key]: value} : l,
            ),
          }),
        })
      }
      guides.push([origin, ...handles.map((h) => h.point)])
      break
    }
  }
  return {guides, handles}
}
