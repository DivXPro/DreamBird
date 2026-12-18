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
  bindTopologyFrame,
  InvalidGeometry,
  modelingWorkerProtocol,
} from './kernel'
import type {Dimensions, Shape} from './document'

// Retain only the last successful evaluation's inputs in this dedicated
// worker. A new worker starts without any previously acknowledged digests.
let retained = new Map<string, Uint8Array>()
let edit: ReturnType<typeof bindTopology> | undefined
let editFrame: ReturnType<typeof bindTopologyFrame> | undefined
let evaluate: ReturnType<typeof bindKernel> | undefined
self.onmessage = async ({
  data,
}: MessageEvent<{
  protocol: number
  id: number
  url: string
  topologyFrame?: Uint8Array
  topology?: EditableRequest | EditableRequestBuffers
  editableMesh?: EditableMeshBuffers
  reuse?: string[]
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
      editFrame = bindTopologyFrame(instance)
    }
    if (data.topologyFrame && editFrame) {
      const resultFrame = editFrame(data.topologyFrame)
      self.postMessage(
        {id, protocol, resultFrame},
        {transfer: [resultFrame.buffer]},
      )
      return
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
    const imports = new Map(data.imports)
    for (const id of data.reuse ?? []) {
      const bytes = retained.get(id)
      if (!bytes || imports.has(id))
        throw new Error('Missing or duplicate import')
      imports.set(id, bytes)
    }
    const mesh = evaluate(
      size,
      unpackEvaluation(shape, data.geometry),
      data.request,
      imports,
    )
    retained = imports
    self.postMessage(
      {id, protocol, mesh, retained: Array.from(retained.keys())},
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
