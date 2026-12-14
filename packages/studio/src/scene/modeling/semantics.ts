import type {Mesh} from 'three'
import type {Shape, Dimensions} from './document'
import {topologyOf} from './mesh'
import {referenceSelection} from './references'
import {patchStart, faceRolesFor, InvalidGeometry} from './kernel'

// Keep precise construction references where available. For generated
// surfaces only promote a complete, uniquely tagged patch to a selector.
export function semanticSelection(
  mesh: Mesh,
  shape: Shape,
  size: Dimensions,
  anchors: number[],
): {anchors: number[]; refs?: string[]; selector?: string} {
  const selection = referenceSelection(shape, size, anchors)
  const {geometry} = mesh
  const topology = topologyOf(geometry)
  const tags = topology?.tags
  if (selection.refs || !topology || !tags) return selection
  let id: number
  try {
    id = faceRolesFor(topology, anchors, [anchors.length / 3])[0]
  } catch (error) {
    if (error instanceof InvalidGeometry) return selection
    throw error
  }
  if (id < patchStart || !tags[id]) return selection
  const selector = tags[id].find(
    (name) =>
      /^[a-z][a-z0-9_]{0,47}$/.test(name) &&
      Object.values(tags).filter((list) => list.includes(name)).length === 1,
  )
  return selector ? {anchors, selector} : selection
}
