import type {Packet} from './kernel'

export type ReferenceFrame = Pick<Packet, 'positions' | 'origins'>

// The kernel exports one representative vertex per unambiguous path. A
// missing corner invalidates the whole binding, never snap to a nearby one.
export function referenceSelection(
  frame: ReferenceFrame | undefined,
  anchors: number[],
): {anchors: number[]; refs?: string[]} {
  if (!frame?.origins) return {anchors}
  const index = new Map<string, string>()
  for (const [i, path] of Object.entries(frame.origins)) {
    const start = Number(i) * 3
    index.set(frame.positions.subarray(start, start + 3).join(), path)
  }
  const refs: string[] = []
  for (let i = 0; i < anchors.length; i += 3) {
    const id = index.get(anchors.slice(i, i + 3).join())
    if (!id) return {anchors}
    refs.push(id)
  }
  return {anchors, refs}
}
