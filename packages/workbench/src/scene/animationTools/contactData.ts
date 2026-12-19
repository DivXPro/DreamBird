export const limbs = ['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] as const
export type Limb = (typeof limbs)[number]
type Point = {x: number; y: number; z: number}
export type Contact = {
  contactId: string
  limb: Limb
  startMs: number
  endMs: number
  targetId?: string
  point: Point
  weight: number
  fadeMs: number
}
export function isPoint(value: unknown): value is Point {
  const p = value as Point | undefined
  return !!p && [p.x, p.y, p.z].every(Number.isFinite)
}

export function valid(c: Contact) {
  return (
    c &&
    typeof c.contactId === 'string' &&
    c.contactId.length > 0 &&
    limbs.includes(c.limb) &&
    isPoint(c.point) &&
    (c.targetId === undefined ||
      (typeof c.targetId === 'string' &&
        c.targetId.startsWith('model:') &&
        c.targetId.length > 6)) &&
    [c.startMs, c.endMs, c.weight, c.fadeMs].every(Number.isFinite) &&
    c.startMs >= 0 &&
    c.endMs > c.startMs &&
    c.weight >= 0 &&
    c.weight <= 1 &&
    c.fadeMs >= 0 &&
    c.fadeMs * 2 <= c.endMs - c.startMs
  )
}

export function parse(json: string): Contact[] | undefined {
  if (!json) return []
  try {
    const rows = JSON.parse(json)
    if (Array.isArray(rows) && rows.every(valid)) return rows
  } catch {
    /* An unreadable track must not break playback or be overwritten. */
  }
}
