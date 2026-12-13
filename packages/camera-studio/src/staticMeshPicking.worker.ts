import {BufferAttribute, BufferGeometry} from 'three'
import type {TypedArray} from 'three'
import {MeshBVH} from 'three-mesh-bvh'

export type MeshBuffers = {position: Float32Array; index?: TypedArray}

self.onmessage = ({data}: MessageEvent<MeshBuffers>) => {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(data.position, 3))
  if (data.index) geometry.setIndex(new BufferAttribute(data.index, 1))
  const options = {indirect: true, setBoundingBox: false}
  const tree = new MeshBVH(geometry, options)
  const serialized = MeshBVH.serialize(tree, {cloneBuffers: false})
  const {indirectBuffer} = serialized as typeof serialized & {
    indirectBuffer: Uint16Array | Uint32Array
  }
  self.postMessage(
    {roots: serialized.roots, indirectBuffer},
    {transfer: [...serialized.roots, indirectBuffer.buffer]},
  )
}
