import {
  type GeometryRequest,
  bindKernel,
  InvalidGeometry,
  modelingProtocol,
} from './kernel'
import type {Dimensions, Shape} from './document'

let evaluate: ReturnType<typeof bindKernel> | undefined
self.onmessage = async ({
  data,
}: MessageEvent<{
  protocol: number
  id: number
  url: string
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
