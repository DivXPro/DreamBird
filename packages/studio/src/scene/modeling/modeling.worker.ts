import {bindKernel, InvalidGeometry, modelingProtocol} from './kernel'
import type {Dimensions, Shape} from './document'

let evaluate: ReturnType<typeof bindKernel> | undefined
self.onmessage = async ({
  data,
}: MessageEvent<{
  protocol: number
  id: number
  url: string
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
    const mesh = evaluate(size, data.shape)
    self.postMessage({id, protocol, mesh}, {transfer: [mesh.positions.buffer]})
  } catch (error) {
    self.postMessage({
      id,
      protocol,
      invalid: error instanceof InvalidGeometry,
      effectId: error instanceof InvalidGeometry ? error.effectId : undefined,
      crossing: error instanceof InvalidGeometry ? error.crossing : undefined,
      error: String(error),
    })
  }
}
