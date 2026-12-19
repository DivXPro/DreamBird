import {geometryId} from '../../../packages/workbench/src/scene/modeling/geometryId'

export function identifyTexture(bytes: Uint8Array) {
  if (bytes.length > 4 * 1024 * 1024 || bytes.length < 12)
    throw new Error('Invalid image size')
  const header = (...values: number[]) =>
    values.every((value, i) => bytes[i] === value)
  const type = header(137, 80, 78, 71, 13, 10, 26, 10)
    ? 'image/png'
    : header(255, 216, 255)
      ? 'image/jpeg'
      : header(82, 73, 70, 70) &&
          String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP'
        ? 'image/webp'
        : undefined
  if (!type) throw new Error('Unsupported image')
  return {id: 'texture-' + geometryId(bytes), type}
}

export function isTextureKey(id: string) {
  return /^texture-[0-9a-f]{64}$/.test(id)
}

export const fileMime = 'application/octet-stream'

export function isFileKey(id: string) {
  return /^file-[0-9a-f]{64}$/.test(id)
}

function identifyFile(bytes: Uint8Array) {
  if (!bytes.length || bytes.length > 4 * 1024 * 1024)
    throw new Error('Invalid file size')
  return {id: 'file-' + geometryId(bytes), type: fileMime}
}

export function identifyBlock(id: string, bytes: Uint8Array) {
  return isFileKey(id) ? identifyFile(bytes) : identifyTexture(bytes)
}

export async function textureAssets(
  token: string,
  local?: Map<string, Uint8Array>,
) {
  if ((token === 'local') !== !!local) throw new Error('Invalid texture store')
  const ids = new Set<string>()
  const files = new Set<string>()
  for (const id of local?.keys() ?? []) {
    if (isTextureKey(id)) ids.add(id)
    if (isFileKey(id)) files.add(id)
  }
  const request = async (id: string, file?: Blob) => {
    const response = await fetch('/collaboration/texture/' + id, {
      method: file ? 'POST' : 'GET',
      body: file,
      headers: {Authorization: 'Bearer ' + token},
    })
    if (!response.ok) throw new Error('Texture request failed')
    return response
  }
  return {
    ids,
    files,
    async uploadFile(file: File) {
      if (file.size > 4 * 1024 * 1024) throw new Error('File too large')
      const bytes = new Uint8Array(await file.arrayBuffer())
      const {id} = identifyFile(bytes)
      if (local) local.set(id, bytes)
      else await request(id, new Blob([bytes], {type: fileMime}))
      files.add(id)
      return id
    },
    async upload(file: File) {
      if (file.size > 4 * 1024 * 1024) throw new Error('Texture too large')
      const bytes = new Uint8Array(await file.arrayBuffer())
      const {id} = identifyTexture(bytes)
      const image = await createImageBitmap(file)
      image.close()
      // Stage in this editor only. The local scene commit publishes bound
      // textures and undo/redo references in the same IndexedDB transaction.
      if (local) local.set(id, bytes)
      else await request(id, file)
      ids.add(id)
      return id
    },
    async read(id: string) {
      if (!isTextureKey(id) && !isFileKey(id))
        throw new Error('Invalid texture ID')
      if (local) {
        const bytes = local.get(id)
        if (!bytes) throw new Error('Missing texture')
        const info = identifyBlock(id, bytes)
        if (info.id !== id) throw new Error('Corrupt texture')
        return new Blob([new Uint8Array(bytes)], {type: info.type})
      }
      const response = await request(id)
      if (!response) throw new Error('Missing texture')
      const blob = await response.blob()
      if (identifyBlock(id, new Uint8Array(await blob.arrayBuffer())).id !== id)
        throw new Error('Corrupt texture')
      return isFileKey(id) ? blob.slice(0, blob.size, fileMime) : blob
    },
  }
}
