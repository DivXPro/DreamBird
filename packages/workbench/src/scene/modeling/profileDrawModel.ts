import {
  Plane,
  Raycaster,
  Vector2,
  Vector3,
  type Camera,
  type Matrix4,
} from 'three'
import {
  appendEffect,
  profileXZ,
  stackConflict,
  uniformKnots,
  validEffect,
  type Effect,
  type Solid,
} from './document'

export const drawTools = [
  'extrude2d',
  'loft',
  'sweep',
  'bezierSweep',
  'nurbsSweep',
] as const
export type DrawTool = (typeof drawTools)[number]
export type Section = {y: number; points: Vector3[]}
export type DrawDraft = {
  tool: DrawTool
  id?: string
  sections: Section[]
  path: Vector3[]
  height: number
  closed: boolean
  angle: number
  scaleEnd: number
  segments: number
  degree: number
  weights: number[]
  knots: number[]
}

// Keep all interactive coordinates in the object's Y-up frame. Sculta's
// operation fields are Z-up while native path generators already use Y-up.
function section(points: number[][], y = 0): Section {
  return {y, points: points.map(([x, v]) => new Vector3(x, y, -v))}
}
function profile({points}: Section) {
  return points.map((p) => [p.x, -p.z])
}

export function startDrawing(
  {shape, size}: Solid,
  tool?: DrawTool,
  editId?: string,
): DrawDraft {
  const edit = shape.effects
    ?.slice()
    .reverse()
    .find(
      (e) =>
        e.enabled &&
        (!editId || e.id === editId) &&
        (e.kind === 'bezierSweep' ||
          e.kind === 'nurbsSweep' ||
          (e.kind === 'operation' &&
            ['extrude2d', 'loft', 'sweep'].includes(e.op))),
    )
  const base = profileXZ(shape, size)
  const draft: DrawDraft = {
    tool: tool ?? 'extrude2d',
    id: edit?.id,
    sections: [
      {
        y: 0,
        points: Array.from(
          {length: base.length / 2},
          (_, i) => new Vector3(base[2 * i], 0, base[2 * i + 1]),
        ),
      },
    ],
    path: [new Vector3()],
    height: size.height,
    closed: false,
    angle: 0,
    scaleEnd: 1,
    segments: 24,
    degree: 2,
    weights: [1],
    knots: [],
  }
  if (edit?.kind === 'operation' && (!tool || tool === edit.op)) {
    const p = edit.params
    if (edit.op === 'loft') {
      draft.tool = 'loft'
      draft.sections = (p.sections as [number, number[][]][]).map(
        ([y, points]) => section(points, y),
      )
      draft.segments = p.segments as number
    } else {
      draft.sections = [section(p.profile as number[][])]
      if (edit.op === 'extrude2d') {
        draft.height = p.height as number
        draft.sections.push(
          ...(p.holes as number[][][]).map((points) => section(points)),
        )
      } else {
        draft.tool = 'sweep'
        draft.path = (p.path as number[][]).map(
          ([x, v, y]) => new Vector3(x, y, -v),
        )
        draft.angle = p.angle as number
        draft.scaleEnd = p.scaleEnd as number
        draft.closed = p.closed as boolean
      }
    }
  } else if (
    (edit?.kind === 'bezierSweep' || edit?.kind === 'nurbsSweep') &&
    (!tool || tool === edit.kind)
  ) {
    draft.tool = edit.kind
    draft.segments = edit.segments
    for (let i = 0; i < edit.path.length; i += 3)
      draft.path.push(new Vector3().fromArray(edit.path, i))
    if (edit.kind === 'nurbsSweep') {
      draft.degree = edit.degree
      draft.weights = edit.weights
      draft.knots = edit.knots
    }
  } else if (tool === 'loft') {
    draft.sections.push({y: size.height, points: []})
  }
  return draft
}

// Ctrl points and weights move together. A count or degree change requires
// a new clamped vector, but dragging must preserve authored nonuniform knots.
export function splicePath(
  d: DrawDraft,
  index: number,
  count: number,
  point?: Vector3,
): DrawDraft {
  const path = d.path.slice()
  const weights = d.weights.slice()
  path.splice(index, count, ...(point ? [point] : []))
  weights.splice(index, count, ...(point ? [1] : []))
  return {...d, path, weights, knots: uniformKnots(path.length, d.degree)}
}

function drawEffect(d: DrawDraft): Parameters<typeof appendEffect>[1] {
  const {
    tool,
    sections,
    height,
    path,
    segments,
    angle,
    scaleEnd,
    closed,
    weights,
    degree,
    knots,
  } = d
  switch (tool) {
    case 'extrude2d':
      return {
        kind: 'operation',
        op: tool,
        params: {
          profile: profile(sections[0]),
          height,
          holes: sections.slice(1).map(profile),
        },
      }
    case 'loft':
      return {
        kind: 'operation',
        op: tool,
        params: {sections: sections.map((s) => [s.y, profile(s)]), segments},
      }
    case 'sweep':
      return {
        kind: 'operation',
        op: tool,
        params: {
          profile: profile(sections[0]),
          path: path.map((p) => [p.x, -p.z, p.y]),
          angle,
          scaleEnd,
          closed,
        },
      }
    case 'bezierSweep':
    case 'nurbsSweep': {
      // The native operator supplies the fixed first control at the origin.
      const controls = path.slice(1).flatMap((p) => p.toArray())
      return tool === 'bezierSweep'
        ? {kind: tool, path: controls, segments}
        : {kind: tool, path: controls, segments, weights, degree, knots}
    }
  }
}

export function drawSolid(initial: Solid, d: DrawDraft): Solid | undefined {
  if (d.id && !initial.shape.effects?.some((e) => e.id === d.id)) return
  if (
    d.tool === 'sweep' &&
    ((d.closed && d.path.length < 3) || d.scaleEnd < 0.05 || d.scaleEnd > 10)
  )
    return
  const value = drawEffect(d)
  const next: Effect = {...value, id: d.id ?? 'op1', enabled: true}
  if (!validEffect(next)) return
  const shape = d.id
    ? {
        ...initial.shape,
        effects: initial.shape.effects?.map((e) => (e.id === d.id ? next : e)),
      }
    : appendEffect(initial.shape, value)
  if (stackConflict(shape)) return
  return {size: initial.size, shape}
}

export type Normal = 'x' | 'y' | 'z'
export function drawHit(
  camera: Camera,
  matrix: Matrix4,
  rect: DOMRect,
  cursor: Vector2,
  axis: Normal,
  offset: number,
) {
  const ray = new Raycaster()
  ray.setFromCamera(
    new Vector2(
      (cursor.x * 2) / rect.width - 1,
      1 - (cursor.y * 2) / rect.height,
    ),
    camera,
  )
  ray.ray.applyMatrix4(matrix.clone().invert())
  if (Math.abs(ray.ray.direction[axis]) < 1e-6) return
  const normal = new Vector3()
  normal[axis] = 1
  const point = ray.ray.intersectPlane(
    new Plane(normal, -offset),
    new Vector3(),
  )
  if (point && point.toArray().every((v) => Math.abs(v) <= 10000)) return point
}
