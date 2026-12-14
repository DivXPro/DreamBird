import type {FaceSelection} from './selection'
import {bevelStart} from './kernel'

// Tool is a stable gesture discriminator, not a keyboard binding. The same
// descriptor drives search, the toolbar, context menu and keyboard dispatch.
type Descriptor = {id: string; label: string; chord?: string}
export const meshOperators = {
  G: {id: 'transform.translate', label: 'translate', chord: 'G'},
  R: {id: 'transform.rotate', label: 'rotate', chord: 'R'},
  S: {id: 'transform.resize', label: 'scale', chord: 'S'},
  P: {id: 'mesh.push_pull', label: 'push', chord: 'P'},
  E: {id: 'mesh.extrude', label: 'faceDetail', chord: 'E'},
  I: {id: 'mesh.inset', label: 'inset', chord: 'I'},
  V: {id: 'mesh.chamfer', label: 'edgeBevel'},
  L: {id: 'mesh.loopcut', label: 'loopCut', chord: 'Ctrl+R'},
  K: {id: 'mesh.plane_cut', label: 'planeCut', chord: 'K'},
  B: {id: 'mesh.bevel', label: 'fillet', chord: 'Ctrl+B'},
  H: {id: 'mesh.shell', label: 'shell'},
  T: {id: 'mesh.subdivide', label: 'split'},
  J: {id: 'mesh.merge_center', label: 'weld', chord: 'M'},
  F: {id: 'mesh.bridge_faces', label: 'bridge'},
} as const
export type Tool = keyof typeof meshOperators
export function operator(tool: Tool): Descriptor {
  return meshOperators[tool]
}
type Pick = NonNullable<ReturnType<FaceSelection['read']>>
export function toolsFor(pick: Pick | null): Tool[] {
  if (!pick) return []
  const tools: Tool[] = []
  if (pick.pinned && pick.anchors?.length) {
    tools.push('G')
    if (pick.anchors.length >= 6) tools.push('R', 'S')
    if (pick.mode === 'vertex' && pick.count === 2) tools.push('J')
    if (pick.mode === 'face') {
      if (pick.count === 1) tools.push('H')
      if (pick.count === 2) tools.push('F')
      if (
        pick.count === 1 &&
        pick.normal &&
        pick.role !== undefined &&
        pick.role < bevelStart
      )
        tools.push('P')
      if (pick.count! <= 64) tools.push('E', 'I')
    }
    if (pick.mode === 'edge') {
      if (pick.count! <= 64) tools.push('V', 'B')
      if (pick.count === 1) tools.push('L', 'T')
    }
  }
  return [...tools, 'K']
}
export const groupTools = ['profile', 'modify', 'deform', 'surface'] as const
export type GroupTool = (typeof groupTools)[number]
export const creationTools = ['box', 'primitive', 'sketch'] as const
export type CreationTool = (typeof creationTools)[number]
