export const dimensions = ['width', 'height', 'depth'] as const
export type Dimensions = Record<(typeof dimensions)[number], number>
export const initialSize: Dimensions = {width: 1, height: 1, depth: 1}
export type Point = {id: string; x: number; z: number}
export type Opening = {
  width: number
  height: number
  centerX: number
  bottom: number
  enabled: boolean
}
export type Shape =
  | {kind: 'box'; opening?: Opening}
  | {kind: 'profile'; points: Point[]}
export const box: Shape = {kind: 'box'}
const common = {
  schema: 1,
  semantics: 'solid-v1',
  unit: 'm',
  up: 'Y',
  pivot: [0, 0, 0],
}
const slots = [{id: 'body', label: 'Body'}]

export function encode(shape: Shape) {
  const base =
    shape.kind === 'box'
      ? {
          id: 'box',
          kind: 'box',
          size: dimensions.map((bind) => ({bind})),
          anchor: 'bottomCenter',
        }
      : {
          id: 'profile',
          kind: 'profileExtrusion',
          plane: 'XZ',
          height: {bind: 'height'},
          points: shape.points.map(({id, x, z}) => ({id, x, z})),
        }
  const cut = shape.kind === 'box' ? shape.opening : undefined
  const modifiers = cut
    ? [
        {
          id: 'opening01',
          kind: 'rectOpening',
          enabled: cut.enabled,
          face: {owner: 'box', role: 'front', cardinality: 'one'},
          centerX: cut.centerX,
          bottom: cut.bottom,
          width: cut.width,
          height: cut.height,
        },
      ]
    : []
  return JSON.stringify({...common, base, modifiers, slots})
}
export const boxDocument = encode(box)
export const validLength = (n: number) =>
  Number.isFinite(n) && n >= 0.001 && n <= 10000
export function validSize(size: Dimensions) {
  return !!size && dimensions.every((k) => validLength(size[k]))
}
export function validOpening(cut: Opening) {
  return (
    typeof cut.enabled === 'boolean' &&
    validLength(cut.width) &&
    validLength(cut.height) &&
    Number.isFinite(cut.centerX) &&
    Math.abs(cut.centerX) <= 10000 &&
    (cut.bottom === 0 || validLength(cut.bottom))
  )
}
export function fits(size: Dimensions, cut: Opening) {
  return (
    validOpening(cut) &&
    (!cut.enabled ||
      (Math.abs(cut.centerX) + cut.width / 2 <= size.width / 2 - 0.001 &&
        cut.bottom + cut.height <= size.height - 0.001))
  )
}
function matches(value: unknown, shape: unknown): boolean {
  if (!shape || typeof shape !== 'object') return value === shape
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) !== Array.isArray(shape)
  )
    return false
  return (
    Object.keys(value).length === Object.keys(shape).length &&
    Object.entries(shape).every(([k, v]) =>
      matches((value as Record<string, unknown>)[k], v),
    )
  )
}
export function validPoints(points: Point[]) {
  return (
    Array.isArray(points) &&
    points.length >= 3 &&
    points.length <= 4096 &&
    points.every(
      (p) =>
        p &&
        typeof p.id === 'string' &&
        /^p[0-9]{1,12}$/.test(p.id) &&
        Number.isFinite(p.x) &&
        Number.isFinite(p.z) &&
        Math.max(Math.abs(p.x), Math.abs(p.z)) <= 10000,
    ) &&
    new Set(points.map((p) => p.id)).size === points.length
  )
}
// Round-trip only known fields. Never silently drop an unknown modifier.
export function decode(document: string): Shape | undefined {
  if (document === boxDocument) return box
  if (typeof document !== 'string' || document.length > 262144) return
  try {
    const data = JSON.parse(document)
    let shape: Shape
    if (data.base.kind === 'profileExtrusion') {
      if (!validPoints(data.base.points)) return
      shape = {kind: 'profile', points: data.base.points}
    } else {
      const cut = data.modifiers[0]
      if (cut) {
        const {enabled, width, height, centerX, bottom} = cut
        const opening = {enabled, width, height, centerX, bottom}
        if (!validOpening(opening)) return
        shape = {kind: 'box', opening}
      } else shape = box
    }
    if (matches(data, JSON.parse(encode(shape)))) return shape
  } catch {
    return
  }
}

export type Solid = {shape: Shape; size: Dimensions}
export function profile(points: Point[], height: number): Solid {
  const x = points.map((p) => p.x),
    z = points.map((p) => p.z)
  return {
    shape: {kind: 'profile', points},
    size: {
      width: Math.max(...x) - Math.min(...x),
      depth: Math.max(...z) - Math.min(...z),
      height,
    },
  }
}
