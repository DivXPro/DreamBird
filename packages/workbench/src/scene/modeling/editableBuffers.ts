import type {EditableRecord, EditableRequest, EditableResult} from './editable'

export type EditableMeshBuffers = Pick<
  EditableRecord,
  'version' | 'generation' | 'nextId'
> & {
  vertexIds: Uint32Array
  positions: Float64Array
  vertexColors?: Float64Array
  weights?: {offsets: Uint32Array; values: Float64Array; present: Uint8Array}
  edgeIds: Uint32Array
  edgeVertices: Uint32Array
  edgeAttributes?: Float64Array
  faceIds: Uint32Array
  faceOffsets: Uint32Array
  faceVertices: Uint32Array
  faceAttributes?: Float64Array
  faceTags?: Record<number, string[]>
  faceSources?: Record<number, string>
  uv?: Float64Array
  normals?: Float64Array
  colors?: Float64Array
}

export type EditableRequestBuffers = Omit<EditableRequest, 'mesh'> & {
  mesh: EditableMeshBuffers
}

export type EditableResultBuffers = Omit<
  EditableResult,
  'mesh' | 'triangles'
> & {
  mesh: EditableMeshBuffers
  triangles: Uint32Array
}

function optionalVector(
  data: Float64Array | undefined,
  length: number,
  offset: number,
  values: ArrayLike<number> | undefined,
) {
  if (values === undefined) return data
  data ??= new Float64Array(length).fill(NaN)
  data.set(values, offset)
  return data
}

function vector(data: Float64Array | undefined, offset: number, width: number) {
  if (data && !Number.isNaN(data[offset]))
    return Array.from(data.subarray(offset, offset + width))
}

function packWeights(vertices: EditableRecord['vertices']) {
  if (!vertices.some((vertex) => vertex.weights !== undefined)) return
  const offsets = new Uint32Array(vertices.length + 1)
  const present = new Uint8Array(vertices.length)
  const values = new Float64Array(
    vertices.reduce((size, vertex) => size + (vertex.weights?.length ?? 0), 0),
  )
  let offset = 0
  vertices.forEach(({weights}, index) => {
    offsets[index] = offset
    if (!weights) return
    present[index] = 1
    values.set(weights, offset)
    offset += weights.length
  })
  offsets[vertices.length] = offset
  return {offsets, values, present}
}

export function packEditableMesh(record: EditableRecord): EditableMeshBuffers {
  const {version, generation, nextId, vertices, edges, faces} = record
  const vertexIds = new Uint32Array(vertices.length)
  const positions = new Float64Array(vertices.length * 3)
  let vertexColors: Float64Array | undefined
  vertices.forEach(({id, position, color}, index) => {
    vertexIds[index] = id
    positions.set(position, index * 3)
    vertexColors = optionalVector(
      vertexColors,
      vertices.length * 4,
      index * 4,
      color,
    )
  })
  const edgeIds = new Uint32Array(edges.length)
  const edgeVertices = new Uint32Array(edges.length * 2)
  let edgeAttributes: Float64Array | undefined
  edges.forEach(({id, vertices, sharp, seam, crease}, index) => {
    edgeIds[index] = id
    edgeVertices.set(vertices, index * 2)
    if (sharp !== undefined || seam !== undefined || crease !== undefined)
      edgeAttributes = optionalVector(
        edgeAttributes,
        edges.length * 3,
        index * 3,
        [Number(sharp), Number(seam), crease ?? NaN],
      )
  })
  const faceIds = new Uint32Array(faces.length)
  const faceOffsets = new Uint32Array(faces.length + 1)
  const cornerCount = faces.reduce(
    (count, face) => count + face.vertices.length,
    0,
  )
  const faceVertices = new Uint32Array(cornerCount)
  let faceAttributes: Float64Array | undefined
  let faceTags: Record<number, string[]> | undefined
  let faceSources: Record<number, string> | undefined
  let uv: Float64Array | undefined
  let normals: Float64Array | undefined
  let colors: Float64Array | undefined
  faces.forEach((face, index) => {
    const begin = faceOffsets[index]
    const end = begin + face.vertices.length
    faceIds[index] = face.id
    faceOffsets[index + 1] = end
    faceVertices.set(face.vertices, begin)
    if (face.material !== undefined || face.smooth !== undefined)
      faceAttributes = optionalVector(
        faceAttributes,
        faces.length * 2,
        index * 2,
        [face.material ?? NaN, Number(face.smooth)],
      )
    if (face.tags) (faceTags ??= {})[index] = face.tags.slice()
    if (face.source !== undefined) (faceSources ??= {})[index] = face.source
    for (let i = begin; i < end; i++) {
      uv = optionalVector(uv, cornerCount * 2, i * 2, face.uv?.[i - begin])
      normals = optionalVector(
        normals,
        cornerCount * 3,
        i * 3,
        face.normals?.[i - begin],
      )
      colors = optionalVector(
        colors,
        cornerCount * 4,
        i * 4,
        face.colors?.[i - begin],
      )
    }
  })
  return {
    version,
    generation,
    nextId,
    vertexIds,
    positions,
    vertexColors,
    weights: packWeights(vertices),
    edgeIds,
    edgeVertices,
    edgeAttributes,
    faceIds,
    faceOffsets,
    faceVertices,
    faceAttributes,
    faceTags,
    faceSources,
    uv,
    normals,
    colors,
  }
}

function corners(
  data: Float64Array | undefined,
  begin: number,
  end: number,
  width: number,
) {
  if (!data || Number.isNaN(data[begin * width])) return
  return Array.from({length: end - begin}, (_, i) =>
    Array.from(data.subarray((begin + i) * width, (begin + i + 1) * width)),
  )
}

export function unpackEditableMesh(mesh: EditableMeshBuffers): EditableRecord {
  const {version, generation, nextId, weights} = mesh
  // Preserve the kernel's sorted JSON keys so the document hash survives a Worker round trip.
  return {
    edges: Array.from(mesh.edgeIds, (id, index) => {
      const [sharp, seam, crease] =
        mesh.edgeAttributes?.subarray(index * 3, index * 3 + 3) ?? []
      return {
        ...(Number.isFinite(crease) ? {crease} : {}),
        id,
        ...(Number.isFinite(seam) ? {seam: !!seam} : {}),
        ...(Number.isFinite(sharp) ? {sharp: !!sharp} : {}),
        vertices: Array.from(
          mesh.edgeVertices.subarray(index * 2, index * 2 + 2),
        ),
      }
    }),
    faces: Array.from(mesh.faceIds, (id, index) => {
      const begin = mesh.faceOffsets[index]
      const end = mesh.faceOffsets[index + 1]
      const [material, smooth] =
        mesh.faceAttributes?.subarray(index * 2, index * 2 + 2) ?? []
      const tags = mesh.faceTags?.[index]
      const source = mesh.faceSources?.[index]
      const uv = corners(mesh.uv, begin, end, 2)
      const normals = corners(mesh.normals, begin, end, 3)
      const colors = corners(mesh.colors, begin, end, 4)
      return {
        ...(colors ? {colors} : {}),
        id,
        ...(Number.isFinite(material) ? {material} : {}),
        ...(normals ? {normals} : {}),
        ...(Number.isFinite(smooth) ? {smooth: !!smooth} : {}),
        ...(source !== undefined ? {source} : {}),
        ...(tags ? {tags: Array.from(tags)} : {}),
        ...(uv ? {uv} : {}),
        vertices: Array.from(mesh.faceVertices.subarray(begin, end)),
      }
    }),
    generation,
    nextId,
    version,
    vertices: Array.from(mesh.vertexIds, (id, index) => {
      const position = Array.from(
        mesh.positions.subarray(index * 3, index * 3 + 3),
      )
      const color = vector(mesh.vertexColors, index * 4, 4)
      return {
        ...(color ? {color} : {}),
        id,
        position,
        ...(weights?.present[index]
          ? {
              weights: Array.from(
                weights.values.subarray(
                  weights.offsets[index],
                  weights.offsets[index + 1],
                ),
              ),
            }
          : {}),
      }
    }),
  }
}

export function isEditableMeshBuffers(
  mesh: EditableRecord | EditableMeshBuffers | undefined,
): mesh is EditableMeshBuffers {
  return (
    mesh !== undefined &&
    mesh !== null &&
    'vertexIds' in mesh &&
    ArrayBuffer.isView(mesh.vertexIds) &&
    Object.prototype.toString.call(mesh.vertexIds) === '[object Uint32Array]'
  )
}

export function packEditableResult(
  result: EditableResult,
): EditableResultBuffers {
  const triangles = new Uint32Array(result.triangles.length * 4)
  result.triangles.forEach((triangle, index) =>
    triangles.set(triangle, index * 4),
  )
  return {...result, mesh: packEditableMesh(result.mesh), triangles}
}

export function unpackEditableResult(
  result: EditableResult | EditableResultBuffers,
): EditableResult {
  const packed = (value: typeof result): value is EditableResultBuffers =>
    isEditableMeshBuffers(value.mesh)
  if (!packed(result)) return result
  const {mesh, triangles} = result
  if (!ArrayBuffer.isView(triangles) || triangles.length % 4)
    throw new Error('Invalid topology result')
  return {
    ...result,
    mesh: unpackEditableMesh(mesh),
    triangles: Array.from({length: triangles.length / 4}, (_, index) =>
      Array.from(triangles.subarray(index * 4, index * 4 + 4)),
    ),
  }
}

export function editableBuffers(mesh: EditableMeshBuffers) {
  return [
    mesh.vertexIds,
    mesh.positions,
    mesh.vertexColors,
    mesh.weights?.offsets,
    mesh.weights?.values,
    mesh.weights?.present,
    mesh.edgeIds,
    mesh.edgeVertices,
    mesh.edgeAttributes,
    mesh.faceIds,
    mesh.faceOffsets,
    mesh.faceVertices,
    mesh.faceAttributes,
    mesh.uv,
    mesh.normals,
    mesh.colors,
  ]
}

export function transferableBuffers(views: (ArrayBufferView | undefined)[]) {
  const buffers = new Set<ArrayBuffer>()
  for (const view of views) {
    if (view?.buffer instanceof ArrayBuffer) buffers.add(view.buffer)
  }
  return [...buffers]
}
