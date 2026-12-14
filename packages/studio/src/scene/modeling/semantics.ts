import type {Mesh} from 'three'
import {topologyOf} from './mesh'
import {referenceSelection} from './references'
import {patchStart} from './kernel'

// Keep precise construction references where available. For generated
// surfaces only promote a complete, uniquely tagged patch to a selector.
export function semanticSelection(
  mesh: Mesh,
  anchors: number[],
  id: number | undefined,
): {anchors: number[]; refs?: string[]; selector?: string} {
  const {geometry} = mesh
  const topology = topologyOf(geometry)
  const selection = referenceSelection(topology, anchors)
  const tags = topology?.tags
  if (selection.refs || !topology || !tags) return selection
  if (id === undefined || id < patchStart || !tags[id]) return selection
  const selector = tags[id].find(
    (name) =>
      /^[a-z][a-z0-9_]{0,47}$/.test(name) &&
      Object.values(tags).filter((list) => list.includes(name)).length === 1,
  )
  return selector ? {anchors, selector} : selection
}
