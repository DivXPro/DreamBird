import {encode, documentUnits, type Shape} from './document'
import {maxDocumentUnits, maxImportBytes, maxTriangles} from './limits'
import type {Packet} from './kernel'

export const geometryLimits = {
  maxDocumentUnits,
  maxTriangles,
  maxImportBytes,
} as const

export function modelingBudget(shape: Shape, packet: Packet) {
  return {
    ...geometryLimits,
    documentUnits: documentUnits(encode(shape)),
    triangles: packet.indices.length / 3,
  }
}

export type ModelingBudget = ReturnType<typeof modelingBudget>
