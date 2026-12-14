import {bindKernel} from './kernel'
import type {Dimensions} from './document'

let evaluate: ReturnType<typeof bindKernel> | undefined
self.onmessage = async ({
  data,
}: MessageEvent<{
  protocol: number
  id: number
  url: string
  size: Dimensions
}>) => {
  const {id, protocol, url, size} = data
  try {
    if (protocol !== 1) throw new Error('Unsupported modeling protocol')
    if (!evaluate) {
      const response = await fetch(url)
      if (!response.ok) throw new Error('Cannot load modeling kernel')
      const {instance} = await WebAssembly.instantiate(
        await response.arrayBuffer(),
      )
      evaluate = bindKernel(instance)
    }
    const mesh = evaluate(size)
    self.postMessage({id, protocol, mesh}, {transfer: [mesh.positions.buffer]})
  } catch (error) {
    self.postMessage({id, protocol, error: String(error)})
  }
}
