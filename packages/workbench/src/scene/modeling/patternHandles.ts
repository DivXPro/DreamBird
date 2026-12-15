import {Vector3} from 'three'
import {
  patternKinds,
  profileXZ,
  tiltAxes,
  withTilt,
  withCount,
  uniformKnots,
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
type OrientedStep = Extract<PatternStep, {axis: Axis}>
export type Parameter =
  | 'offset'
  | 'interval'
  | 'copies'
  | 'radius'
  | 'angleStep'
  | 'angle'
  | 'tilt0'
  | 'tilt1'
  | 'segments'
  | 'pathPoints'
  | 'degree'
  | 'weight'
  | 'knot'
  | 'section'
  | 'sx'
  | 'sz'
  | 'custom'

export function parameters(step: PatternStep): Parameter[] {
  switch (step.kind) {
    case 'mirror':
      return ['offset', 'tilt0', 'tilt1']
    case 'linearArray':
      return ['interval', 'copies', 'tilt0', 'tilt1']
    case 'radialArray':
      return ['radius', 'copies', 'angleStep', 'tilt0', 'tilt1']
    case 'revolve':
      return ['radius', 'angle', 'segments']
    case 'loft':
      return ['section', 'sx', 'sz', 'custom']
    case 'sweep':
      return ['pathPoints']
    case 'nurbsSweep': {
      const keys: Parameter[] = ['pathPoints', 'segments', 'weight', 'degree']
      // End knots are clamped. Only the strictly interior knots are editable.
      if (step.weights.length > step.degree + 1) keys.push('knot')
      return keys
    }
    default:
      return ['pathPoints', 'segments']
  }
}

const radians = Math.PI / 180
function frame(step: OrientedStep) {
  const [a, b] = tiltAxes(step.axis)
  const [first, second] = step.tilt ?? [0, 0]
  const rotate = (v: Vector3) =>
    v
      .clone()
      .applyAxisAngle(unit[a], first * radians)
      .applyAxisAngle(unit[b], second * radians)
  const direction = rotate(unit[step.axis])
  return {
    rotate,
    direction,
    axes: [unit[a].clone().applyAxisAngle(unit[b], second * radians), unit[b]],
  }
}

export type PatternHandle = {
  point: Vector3
  direction: Vector3
  value: number
  // Lengths use the projected local axis. Discrete and dimensionless
  // parameters instead use a stable number of screen pixels per unit.
  pixels?: number
  snap?: number
  integer?: boolean
  scale?: number
  change: (value: number) => PatternStep
}
export function movePattern(
  solid: Solid,
  handle: PatternHandle,
  delta: number,
  precise: boolean,
): Solid | undefined {
  if (!Number.isFinite(delta)) return
  const snap = (handle.snap ?? 0.1) / (precise && !handle.integer ? 10 : 1)
  const raw = delta * (handle.scale ?? 1)
  if (!Number.isFinite(raw)) return
  const amount = Math.round(raw * (1 / snap)) * snap
  if (!amount) return solid
  const next = handle.change(Number((handle.value + amount).toFixed(10)))
  return replacePattern(solid, next)
}

export function replacePattern(
  solid: Solid,
  next: PatternStep,
): Solid | undefined {
  const prior = patternStep(solid, next.id)
  if (!prior || prior.kind !== next.kind || !validEffect(next)) return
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
export function patternGuides(
  solid: Solid,
  step: PatternStep,
  axis: Axis,
  parameter: Parameter = parameters(step)[0],
  section = 0,
) {
  const {width, height, depth} = solid.size
  const guides: Vector3[][] = []
  const handles: PatternHandle[] = []
  const origin = new Vector3()
  const size = Math.max(width, height, depth)
  const discrete = {snap: 1, integer: true, pixels: 16}
  switch (step.kind) {
    case 'mirror': {
      const {direction, rotate} = frame(step)
      const center = direction.clone().multiplyScalar(step.offset)
      if (step.axis !== 'Y') center.addScaledVector(rotate(unit.Y), height / 2)
      const u = rotate(step.axis === 'X' ? unit.Z : unit.X)
      const v = rotate(step.axis === 'Y' ? unit.Z : unit.Y)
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
      const {direction} = frame(step)
      const point = direction.clone().multiplyScalar(step.spacing)
      const end = point.clone().multiplyScalar(step.count - 1)
      guides.push([origin, end])
      if (parameter === 'copies') {
        handles.push({
          ...discrete,
          point: end,
          direction: direction.clone().multiplyScalar(Math.sign(step.spacing)),
          value: step.count,
          change: (count) => withCount(step, count),
        })
        break
      }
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
      const {direction: normal, rotate} = frame(step)
      const direction = rotate(step.axis === 'X' ? unit.Z : unit.X)
      const pivot = direction.clone().multiplyScalar(step.radius)
      const arc = (step.step * (step.count - 1) * Math.PI) / 180
      guides.push(
        [origin, pivot],
        Array.from({length: 65}, (_, i) =>
          pivot
            .clone()
            .negate()
            .applyAxisAngle(normal, (arc * i) / 64)
            .add(pivot),
        ),
      )
      if (parameter === 'copies' || parameter === 'angleStep') {
        const countGrip = parameter === 'copies'
        const ray = pivot
          .clone()
          .negate()
          .applyAxisAngle(normal, countGrip ? arc : step.step * radians)
        const tangent = normal.clone().cross(ray).normalize()
        const point = ray.add(pivot)
        guides.push([pivot, point])
        handles.push(
          countGrip
            ? {
                ...discrete,
                point,
                direction: tangent.multiplyScalar(Math.sign(step.step)),
                value: step.count,
                change: (count) => withCount(step, count),
              }
            : {
                point,
                direction: tangent,
                value: step.step,
                pixels: 4,
                snap: 1,
                change: (value) => ({...step, step: value}),
              },
        )
        break
      }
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
        if (parameter === 'degree') {
          handles.length = 0
          handles.push({
            ...discrete,
            pixels: 40,
            value: degree,
            point: curve[64],
            direction: unit.Y,
            change: (value) => ({
              ...step,
              degree: value,
              knots: uniformKnots(weights.length, value),
            }),
          })
        } else if (parameter === 'weight') {
          handles.length = 0
          weights.forEach((weight, i) =>
            handles.push({
              point: path[i],
              direction: unit.Y,
              value: weight,
              pixels: 80,
              change: (value) => ({
                ...step,
                weights: weights.map((v, j) => (i === j ? value : v)),
              }),
            }),
          )
        } else if (parameter === 'knot') {
          handles.length = 0
          for (let i = degree + 1; i < weights.length; i++) {
            const sample = Math.round(knots[i] * 128)
            const tangent = curve[Math.min(128, sample + 1)]
              .clone()
              .sub(curve[Math.max(0, sample - 1)])
              .normalize()
            handles.push({
              point: curve[sample],
              direction: tangent,
              value: knots[i],
              pixels: 400,
              snap: 0.01,
              change: (value) => ({
                ...step,
                knots: knots.map((v, j) => (i === j ? value : v)),
              }),
            })
          }
        }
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
      if (parameter === 'angle') {
        const ray = unit.X.clone().applyAxisAngle(unit.Y, step.angle * radians)
        const point = ray.clone().multiplyScalar(step.radius + width / 2)
        guides.push([origin, point])
        handles.push({
          point,
          direction: unit.Y.clone().cross(ray),
          value: step.angle,
          snap: 1,
          pixels: 2,
          change: (angle) => ({...step, angle}),
        })
        break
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
      const centers = [origin]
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
        const center = new Vector3(level.x, level.y, level.z)
        centers.push(center)
        const patch = (change: Partial<typeof level>) => ({
          ...step,
          levels: step.levels.map((l, j) => (i === j ? {...l, ...change} : l)),
        })
        if (parameter === 'custom') {
          if (i !== section) continue
          const z = axis === 'Z'
          loop.forEach((point, j) => {
            const k = j * 2 + (z ? 1 : 0)
            handles.push({
              point,
              direction: z ? unit.Z : unit.X,
              value: points[k],
              scale: 1 / (z ? level.sz : level.sx),
              change: (value) =>
                patch({
                  points: points.map((v, index) => (index === k ? value : v)),
                }),
            })
          })
          continue
        }
        if (parameter === 'sx' || parameter === 'sz') {
          const z = parameter === 'sz'
          const direction = z ? unit.Z : unit.X
          const extent = points.reduce(
            (max, v, j) =>
              j % 2 === (z ? 1 : 0) ? Math.max(max, Math.abs(v)) : max,
            0,
          )
          const point = center
            .clone()
            .addScaledVector(direction, extent * level[parameter])
          guides.push([center, point])
          handles.push({
            point,
            direction,
            value: level[parameter],
            scale: 1 / extent,
            snap: 0.05,
            change: (value) => patch({[parameter]: value}),
          })
          continue
        }
        handles.push({
          point: center,
          direction: unit[axis],
          value: level[key],
          change: (value) => patch({[key]: value}),
        })
      }
      guides.push(centers)
      break
    }
  }
  if ('segments' in step && parameter === 'segments') {
    const curve = guides[step.kind === 'revolve' ? 1 : 0]
    handles.length = 0
    handles.push({
      ...discrete,
      pixels: 8,
      point: curve[Math.floor(curve.length / 2)],
      direction: unit.Y,
      value: step.segments,
      change: (segments) => ({...step, segments}),
    })
  }
  if ('axis' in step && (parameter === 'tilt0' || parameter === 'tilt1')) {
    const {direction, axes} = frame(step)
    const index = parameter === 'tilt0' ? 0 : 1
    const rotation = axes[index]
    // At a pole the normal itself has no angular lever arm.
    const ray =
      Math.abs(direction.dot(rotation)) > 0.99 ? unit[step.axis] : direction
    const point = ray.clone().multiplyScalar(size)
    guides.push(
      [origin, point],
      Array.from({length: 65}, (_, i) =>
        point.clone().applyAxisAngle(rotation, (i * Math.PI) / 32),
      ),
    )
    handles.length = 0
    handles.push({
      point,
      direction: rotation.clone().cross(ray).normalize(),
      value: step.tilt?.[index] ?? 0,
      snap: 1,
      pixels: 2,
      change: (value) => withTilt(step, index, value),
    })
  }
  return {guides, handles}
}
