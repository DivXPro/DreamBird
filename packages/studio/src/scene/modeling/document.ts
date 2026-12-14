export const dimensions = ['width', 'height', 'depth'] as const
export type Dimensions = Record<(typeof dimensions)[number], number>
export const initialSize: Dimensions = {width: 1, height: 1, depth: 1}
export const boxDocument = JSON.stringify({
  schema: 1,
  semantics: 'solid-v1',
  unit: 'm',
  up: 'Y',
  pivot: [0, 0, 0],
  base: {
    id: 'box',
    kind: 'box',
    size: dimensions.map((bind) => ({bind})),
    anchor: 'bottomCenter',
  },
  modifiers: [],
  slots: [{id: 'body', label: 'Body'}],
})

export function validSize(size: Dimensions): boolean {
  return (
    !!size &&
    dimensions.every(
      (k) => Number.isFinite(size[k]) && size[k] >= 0.001 && size[k] <= 10000,
    )
  )
}

// Only the exact v1 box grammar is editable. Ignore JSON key order, never
// discard unknown fields, modifiers or versions by rewriting a future document.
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
    Object.entries(shape).every(([key, item]) =>
      matches((value as Record<string, unknown>)[key], item),
    )
  )
}
const schema = JSON.parse(boxDocument)
export function supportsBox(document: string): boolean {
  if (typeof document !== 'string' || document.length > 256 * 1024) return false
  try {
    return matches(JSON.parse(document), schema)
  } catch {
    return false
  }
}
