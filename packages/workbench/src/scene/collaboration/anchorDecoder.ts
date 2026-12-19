import {ensure} from './domainPipe'

type DracoAttribute = {num_components(): number; ptr: number}
type DracoMesh = {num_points(): number; num_faces(): number}
type DracoArray = {size(): number; GetValue(index: number): number}
type DecoderModule = {
  Decoder: new () => {
    DecodeArrayToMesh(
      data: Int8Array,
      length: number,
      mesh: DracoMesh,
    ): {ok(): boolean}
    GetFaceFromMesh(mesh: DracoMesh, index: number, values: DracoArray): boolean
    GetAttributeByUniqueId(mesh: DracoMesh, id: number): DracoAttribute
    GetAttributeFloatForAllPoints(
      mesh: DracoMesh,
      attr: DracoAttribute,
      values: DracoArray,
    ): boolean
  }
  Mesh: new () => DracoMesh
  DracoInt32Array: new () => DracoArray
  DracoFloat32Array: new () => DracoArray
  destroy(value: object): void
}
let moduleInstance: DecoderModule | undefined
let pending: Promise<void> | undefined

// Initialize in the host before synchronous edits. Never load decoder code
// from model URLs or use a client's proposed bounds or skin matrices.
export function prepareAnchorDecoder() {
  return (pending ??= import('draco3dgltf')
    .then(async ({default: draco}) => {
      moduleInstance = (await draco.createDecoderModule(
        typeof window === 'undefined'
          ? undefined
          : {locateFile: (name) => '/draco/' + name},
      )) as DecoderModule
    })
    .catch((error) => {
      pending = undefined
      throw error
    }))
}

export function decodeAttributes(
  data: Uint8Array,
  count: number,
  ids: Record<string, number>,
  indices?: Uint32Array,
) {
  const api = moduleInstance
  ensure(api, 'Missing geometry decoder')
  const decoder = new api.Decoder()
  const mesh = new api.Mesh()
  const values = new api.DracoFloat32Array()
  const result = new Map<string, Float32Array>()
  try {
    const status = decoder.DecodeArrayToMesh(
      new Int8Array(data.buffer, data.byteOffset, data.length),
      data.length,
      mesh,
    )
    ensure(
      status.ok() && mesh.num_points() === count,
      'Invalid compressed mesh',
    )
    for (const key of ['POSITION', 'JOINTS_0', 'WEIGHTS_0']) {
      const id = ids[key]
      if (id === undefined) continue
      ensure(
        Number.isSafeInteger(id) && id >= 0 && id <= 0xffffffff,
        'Invalid attribute ID',
      )
      const attribute = decoder.GetAttributeByUniqueId(mesh, id)
      const size = key === 'POSITION' ? 3 : 4
      ensure(
        attribute?.ptr &&
          attribute.num_components() === size &&
          decoder.GetAttributeFloatForAllPoints(mesh, attribute, values) &&
          values.size() === count * size,
        'Invalid compressed attribute',
      )
      const out = new Float32Array(count * size)
      for (let i = 0; i < out.length; i++) out[i] = values.GetValue(i)
      result.set(key, out)
    }
    if (indices) {
      ensure(
        mesh.num_faces() * 3 === indices.length,
        'Invalid compressed triangle count',
      )
      const face = new api.DracoInt32Array()
      try {
        for (let i = 0; i < mesh.num_faces(); i++) {
          ensure(
            decoder.GetFaceFromMesh(mesh, i, face) && face.size() === 3,
            'Invalid compressed triangle',
          )
          for (let j = 0; j < 3; j++) indices[i * 3 + j] = face.GetValue(j)
        }
      } finally {
        api.destroy(face)
      }
    }
    return result
  } finally {
    api.destroy(values)
    api.destroy(mesh)
    api.destroy(decoder)
  }
}
