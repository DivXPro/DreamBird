import {validMesh, type IndexedMesh, type Shape} from './document'
import {isWires} from './wires'

export type EvaluationBuffers = {
  vertices?: Float64Array
  triangles?: Uint32Array
  wireVertices?: Float64Array
  wireEdges?: Uint32Array
  tools?: Map<number, Float64Array>
}

function flatten(
  rows: number[][],
  width: number,
  target: Float64Array | Uint32Array,
) {
  rows.forEach((row, i) => target.set(row, i * width))
}
function expand(buffer: Float64Array | Uint32Array, width: number) {
  return Array.from({length: buffer.length / width}, (_, i) =>
    Array.from(buffer.subarray(i * width, (i + 1) * width)),
  )
}

export function packEvaluation(input: Shape) {
  const shape = {...input}
  // Source archives are only consulted by restore operations on the main thread.
  delete shape.sources
  delete shape.editableSource
  const geometry: EvaluationBuffers = {}
  if (shape.kind === 'mesh' && !shape.editable && validMesh(shape.data)) {
    const [vertices, triangles, tags] = shape.data
    geometry.vertices = new Float64Array(vertices.length * 8)
    geometry.triangles = new Uint32Array(triangles.length * 4)
    flatten(vertices, 8, geometry.vertices)
    flatten(triangles, 4, geometry.triangles)
    shape.data = [[], [], tags]
  }
  if (shape.wires && isWires(shape.wires)) {
    const {vertices, edges} = shape.wires
    geometry.wireVertices = new Float64Array(vertices.length * 3)
    geometry.wireEdges = new Uint32Array(edges.length * 2)
    flatten(vertices, 3, geometry.wireVertices)
    flatten(edges, 2, geometry.wireEdges)
    delete shape.wires
  }
  if (shape.effects?.some((e) => e.kind === 'boolean')) {
    shape.effects = shape.effects.map((effect, i) => {
      if (
        effect.kind !== 'boolean' ||
        !Array.isArray(effect.triangles) ||
        !effect.triangles.every(Number.isFinite)
      )
        return effect
      geometry.tools ??= new Map()
      geometry.tools.set(i, new Float64Array(effect.triangles))
      return {...effect, triangles: []}
    })
  }
  const buffers = [
    geometry.vertices,
    geometry.triangles,
    geometry.wireVertices,
    geometry.wireEdges,
    ...(geometry.tools?.values() ?? []),
  ].filter((v) => v !== undefined)
  return {shape, geometry, buffers}
}

export function unpackEvaluation(
  input: Shape,
  geometry?: EvaluationBuffers,
): Shape {
  if (!geometry) return input
  const shape = {...input}
  if (shape.kind === 'mesh' && geometry.vertices && geometry.triangles) {
    shape.data = [
      expand(geometry.vertices, 8) as IndexedMesh[0],
      expand(geometry.triangles, 4) as IndexedMesh[1],
      shape.data[2],
    ]
  }
  if (geometry.wireVertices && geometry.wireEdges) {
    shape.wires = {
      vertices: expand(geometry.wireVertices, 3),
      edges: expand(geometry.wireEdges, 2),
    }
  }
  if (geometry.tools)
    shape.effects = shape.effects?.map((effect, i) => {
      const triangles = geometry.tools?.get(i)
      return effect.kind === 'boolean' && triangles
        ? {...effect, triangles: Array.from(triangles)}
        : effect
    })
  return shape
}
