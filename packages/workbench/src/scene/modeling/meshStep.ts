import type {Mesh} from 'three'
import {appendEffect, type Shape} from './document'
import {topologyOf} from './mesh'
import type {Tool} from './operators'
import {referenceSelection} from './references'
import type {FaceSelection} from './selection'
import {semanticSelection} from './semantics'

type Pick = NonNullable<ReturnType<FaceSelection['read']>>

// A shared boundary can appear in two selected faces. Preserve the order
// within each patch for extrusion, bridging and edge treatments only.
export function meshReferences(mesh: Mesh, pick: Pick, tool: Tool) {
  const anchors = 'VBEIF'.includes(tool)
    ? pick.parts!.flat()
    : pick.anchors ?? []
  return 'EIH'.includes(tool) && pick.count === 1
    ? semanticSelection(mesh, anchors, pick.role)
    : referenceSelection(topologyOf(mesh.geometry), anchors)
}

export type MeshStep =
  | {tool: 'E' | 'I'; inset: number; depth: number}
  | {tool: 'G'; delta: number[]; radius?: number}
  | {tool: 'H'; thickness: number}
  | {tool: 'B'; radius: number; segments: number}
  | {tool: 'V'; width: number}
  | {tool: 'L'; ratio: number}
  | {tool: 'T' | 'F' | 'J'}

// The gesture resolves the input once before the first preview changes
// topology. Numeric entry in the inspector uses the same document operation.
export function applyMeshStep(
  shape: Shape,
  pick: Pick,
  refs: ReturnType<typeof meshReferences>,
  step: MeshStep,
): Shape {
  if (shape.editable) return shape
  switch (step.tool) {
    case 'E':
    case 'I':
      return appendEffect(shape, {
        kind: 'faceDetail',
        ...refs,
        ...(pick.count === 1
          ? {}
          : {parts: pick.parts!.map((p) => p.length / 3)}),
        inset: step.inset,
        depth: step.depth,
      })
    case 'G':
      return appendEffect(shape, {
        kind: 'move',
        ...refs,
        delta: step.delta,
        ...(step.radius !== undefined ? {radius: step.radius} : {}),
      })
    case 'H':
      return appendEffect(shape, {
        kind: 'shell',
        ...refs,
        thickness: step.thickness,
      })
    case 'B':
      return appendEffect(shape, {
        kind: 'fillet',
        ...refs,
        radius: step.radius,
        segments: step.segments,
      })
    case 'V':
      return appendEffect(shape, {
        kind: pick.count === 1 ? 'edgeBevel' : 'bevelEdges',
        ...refs,
        width: step.width,
      })
    case 'L':
      return appendEffect(shape, {kind: 'loopCut', ...refs, ratio: step.ratio})
    case 'T':
      return appendEffect(shape, {kind: 'split', ...refs})
    case 'F':
      return appendEffect(shape, {
        kind: 'bridge',
        ...refs,
        firstSize: pick.parts![0].length / 3,
      })
    case 'J':
      return appendEffect(shape, {kind: 'weld', ...refs})
  }
}
