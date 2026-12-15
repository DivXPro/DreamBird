import type {EditableRequest} from './editable'
import {
  type GeometryRequest,
  bindKernel,
  bindTopology,
  InvalidGeometry,
  modelingProtocol,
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
  topology?: EditableRequest
  request?: GeometryRequest
  shape: Shape
  size: Dimensions
}>) => {
  const {id, protocol, url, size} = data
  try {
    if (protocol !== modelingProtocol)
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
      self.postMessage({id, protocol, result: edit(data.topology)})
      return
    }
    const mesh = evaluate(size, data.shape, data.request)
    self.postMessage(
      {id, protocol, mesh},
      {
        transfer: [
          mesh.positions.buffer,
          ...(mesh.artifact ? [mesh.artifact.buffer] : []),
        ],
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
