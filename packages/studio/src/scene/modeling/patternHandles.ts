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
    case 'sweep': {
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
      guides.push(path)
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
