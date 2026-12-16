import {
  ArrowsOutLineVertical,
  BoundingBox,
  CornersOut,
  Intersect,
  Unite,
  DotOutline,
  LineSegment,
  Polygon,
  Square,
  Stack,
  Swatches,
  WaveSine,
} from '@phosphor-icons/react'

export const selectionIcons = {
  vertex: DotOutline,
  edge: LineSegment,
  face: Square,
}
export const groupIcons = {
  profile: Polygon,
  modify: Stack,
  deform: WaveSine,
  surface: Swatches,
}

export const quickIcons: Record<string, typeof Square> = {
  'mesh.extrude': ArrowsOutLineVertical,
  'mesh.inset': BoundingBox,
  'mesh.bevel': CornersOut,
  'mesh.loopcut': LineSegment,
  'mesh.bridge_faces': Unite,
  'mesh.bridge': Unite,
  'mesh.merge_center': Intersect,
}
