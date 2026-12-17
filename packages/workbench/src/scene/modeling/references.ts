import type {Packet} from './kernel'

export type ReferenceFrame = Pick<Packet, 'positions' | 'origins'>

type Binding = {anchors: number[]; refs?: string[]}

// Build this once per packet, even when querying many edges or faces.
export function referenceBinder(frame: ReferenceFrame | undefined) {
  const index = new Map<string, string>()
  if (frame?.origins) {
    for (const [i, path] of Object.entries(frame.origins)) {
      const start = Number(i) * 3
      index.set(frame.positions.subarray(start, start + 3).join(), path)
    }
  }
  // The kernel exports one representative vertex per unambiguous path. A
  // missing corner invalidates the whole binding, never snap to a nearby one.
  return (anchors: number[]): Binding => {
    if (!index.size) return {anchors}
    const refs: string[] = []
    for (let i = 0; i < anchors.length; i += 3) {
      const id = index.get(anchors.slice(i, i + 3).join())
      if (!id) return {anchors}
      refs.push(id)
    }
    return {anchors, refs}
  }
}

export function referenceSelection(
  frame: ReferenceFrame | undefined,
  anchors: number[],
): Binding {
  return referenceBinder(frame)(anchors)
}
