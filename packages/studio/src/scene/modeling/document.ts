export const dimensions = ['width', 'height', 'depth'] as const
export type Dimensions = Record<(typeof dimensions)[number], number>
export const initialSize: Dimensions = {width: 1, height: 1, depth: 1}
export type Point = {id: string; x: number; z: number}
export type Opening = {
  id: string
  width: number
  height: number
  centerX: number
  bottom: number
  enabled: boolean
}
export type Offset = {x: number; y: number; z: number}
export type Shape = {offset?: Offset; bevel?: number} & (
  | {kind: 'box'; openings?: Opening[]}
  | {kind: 'profile'; points: Point[]}
)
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
  const modifiers = (shape.kind === 'box' ? shape.openings ?? [] : []).map(
    (cut) => ({
      id: cut.id,
      kind: 'rectOpening',
      enabled: cut.enabled,
      face: {owner: 'box', role: 'front', cardinality: 'one'},
      centerX: cut.centerX,
      bottom: cut.bottom,
      width: cut.width,
      height: cut.height,
    }),
  )
  return JSON.stringify({
    ...common,
    base: {...base, offset: shape.offset},
    modifiers: shape.bevel
      ? [...modifiers, {id: 'bevel', kind: 'chamfer', width: shape.bevel}]
      : modifiers,
    slots,
  })
}
export const boxDocument = encode(box)
export const validLength = (n: number) =>
  Number.isFinite(n) && n >= 0.001 && n <= 10000
export function validSize(size: Dimensions) {
  return !!size && dimensions.every((k) => validLength(size[k]))
}
export function validOpening(cut: Opening) {
  return (
    typeof cut.id === 'string' &&
    /^opening[0-9]{2,12}$/.test(cut.id) &&
    typeof cut.enabled === 'boolean' &&
    validLength(cut.width) &&
    validLength(cut.height) &&
    Number.isFinite(cut.centerX) &&
    Math.abs(cut.centerX) <= 10000 &&
    (cut.bottom === 0 || validLength(cut.bottom))
  )
}
export const maxOpenings = 64
export function fits(size: Dimensions, cuts: Opening[]) {
  if (cuts.length > maxOpenings) return false
  return cuts.every((cut, i) => {
    if (!validOpening(cut)) return false
    if (!cut.enabled) return true
    const left = cut.centerX - cut.width / 2,
      right = cut.centerX + cut.width / 2
    if (
      left < -size.width / 2 + 0.001 ||
      right > size.width / 2 - 0.001 ||
      cut.bottom + cut.height > size.height - 0.001
    )
      return false
    return cuts
      .slice(0, i)
      .every(
        (other) =>
          !other.enabled ||
          right + 0.001 <= other.centerX - other.width / 2 ||
          other.centerX + other.width / 2 + 0.001 <= left ||
          cut.bottom + cut.height + 0.001 <= other.bottom ||
          other.bottom + other.height + 0.001 <= cut.bottom,
      )
  })
}

export function addOpening(
  size: Dimensions,
  cuts: Opening[],
  window: boolean,
  pickedX?: number,
) {
  let n = 1
  while (cuts.some((c) => c.id === 'opening' + String(n).padStart(2, '0'))) n++
  const cut: Opening = {
    id: 'opening' + String(n).padStart(2, '0'),
    enabled: true,
    width: Math.min(1, size.width * 0.6),
    height: Math.min(window ? 1.2 : 2.25, size.height * (window ? 0.4 : 0.75)),
    centerX: 0,
    bottom: window ? Math.min(0.9, size.height * 0.3) : 0,
  }
  // Keep a picked point on its wall. Without a pick, try the centre and
  // then the space on either side of each existing opening.
  const limit = Math.max(0, (size.width - cut.width) / 2 - 0.01)
  const centers =
    pickedX !== undefined
      ? [Math.max(-limit, Math.min(limit, Math.round(pickedX * 100) / 100))]
      : [
          0,
          ...cuts.flatMap((c) => {
            const step = (c.width + cut.width) / 2
            return [0.1, 0.002].flatMap((gap) => [
              c.centerX + step + gap,
              c.centerX - step - gap,
            ])
          }),
        ]
  for (const centerX of centers) {
    cut.centerX = centerX
    if (fits(size, [...cuts, cut])) break
  }
  return cut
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
    if (!Array.isArray(data.modifiers)) return
    const last = data.modifiers.at(-1)
    const bevel = last?.kind === 'chamfer' ? last.width : undefined
    if (bevel !== undefined && !validLength(bevel)) return
    const modifiers = bevel ? data.modifiers.slice(0, -1) : data.modifiers
    const offset = data.base.offset
    if (
      offset !== undefined &&
      (!offset ||
        Object.keys(offset).length !== 3 ||
        ![offset.x, offset.y, offset.z].every(
          (v) => Number.isFinite(v) && Math.abs(v) <= 10000,
        ))
    )
      return
    let shape: Shape
    if (data.base.kind === 'profileExtrusion') {
      if (!validPoints(data.base.points)) return
      shape = {kind: 'profile', points: data.base.points}
    } else {
      if (modifiers.length > maxOpenings) return
      const openings: Opening[] = modifiers.map(
        ({id, enabled, width, height, centerX, bottom}: Opening) => ({
          id,
          enabled,
          width,
          height,
          centerX,
          bottom,
        }),
      )
      if (
        !openings.every(validOpening) ||
        new Set(openings.map((c) => c.id)).size !== openings.length
      )
        return
      shape = openings.length ? {kind: 'box', openings} : box
    }
    if (offset) shape = {...shape, offset}
    if (bevel) shape = {...shape, bevel}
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
