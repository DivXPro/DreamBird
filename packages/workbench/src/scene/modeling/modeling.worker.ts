import {unpackEvaluation, type EvaluationBuffers} from './evaluationBuffers'
import type {EditableRequest} from './editable'
import {
  editableBuffers,
  packEditableResult,
  transferableBuffers,
  unpackEditableMesh,
  type EditableMeshBuffers,
  type EditableRequestBuffers,
} from './editableBuffers'
import {
  type GeometryRequest,
  bindKernel,
  bindTopology,
  InvalidGeometry,
  modelingWorkerProtocol,
} from './kernel'
import type {Dimensions, Shape} from './document'

let edit: ReturnType<typeof bindTopology> | undefined
let evaluate: ReturnType<typeof bindKernel> | undefined
self.onmessage = async ({
  data,
}: MessageEvent<{
  protocol: number
  id: number
  url: string
  topology?: EditableRequest | EditableRequestBuffers
  editableMesh?: EditableMeshBuffers
  imports?: Map<string, Uint8Array>
  request?: GeometryRequest
  geometry?: EvaluationBuffers
  shape: Shape
  size: Dimensions
}>) => {
  const {id, protocol, url, size} = data
  try {
    if (protocol !== modelingWorkerProtocol)
      throw new Error('Unsupported modeling protocol')
    if (!evaluate) {
      const response = await fetch(url)
      if (!response.ok) throw new Error('Cannot load modeling kernel')
      const {instance} = await WebAssembly.instantiate(
        await response.arrayBuffer(),
      )
      evaluate = bindKernel(instance)
      edit = bindTopology(instance)
    }
    if (data.topology && edit) {
      const result = packEditableResult(edit(data.topology))
      self.postMessage(
        {id, protocol, result},
        {
          transfer: transferableBuffers([
            ...editableBuffers(result.mesh),
            result.triangles,
          ]),
        },
      )
      return
    }
    const shape = data.editableMesh
      ? {...data.shape, editable: unpackEditableMesh(data.editableMesh)}
      : data.shape
    const mesh = evaluate(
      size,
      unpackEvaluation(shape, data.geometry),
      data.request,
      data.imports,
    )
    self.postMessage(
      {id, protocol, mesh},
      {
        transfer: transferableBuffers([
          mesh.positions,
          mesh.normals,
          mesh.uv,
          mesh.colors,
          mesh.vertexIds,
          mesh.edgeIds,
          mesh.indices,
          mesh.triangleToFace,
          mesh.edgeEndpoints,
          mesh.wires?.isolated,
          mesh.artifact,
          ...(mesh.editable
            ? [...editableBuffers(mesh.editable.mesh), mesh.editable.triangles]
            : []),
        ]),
      },
    )
  } catch (error) {
    self.postMessage({
      id,
      protocol,
      invalid: error instanceof InvalidGeometry,
      detail: error instanceof InvalidGeometry ? error.detail : undefined,
      effectId: error instanceof InvalidGeometry ? error.effectId : undefined,
      crossing: error instanceof InvalidGeometry ? error.crossing : undefined,
      error: String(error),
    })
  }
}
