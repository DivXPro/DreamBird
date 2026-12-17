import {encode, maxDocumentUnits, type Shape} from './document'
import type {Packet} from './kernel'

export const geometryLimits = {
  maxDocumentUnits,
  maxTriangles: 16384,
  maxImportBytes: 180 * 1024,
} as const

export function modelingBudget(shape: Shape, packet: Packet) {
  return {
    ...geometryLimits,
    documentUnits: encode(shape).length,
    triangles: packet.indices.length / 3,
  }
}

export type ModelingBudget = ReturnType<typeof modelingBudget>
