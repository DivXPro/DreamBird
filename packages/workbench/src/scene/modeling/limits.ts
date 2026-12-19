export const maxDocumentUnits = 4 * 1024 * 1024
export const maxTriangles = 65536
export const maxImportBytes = 4 * 1024 * 1024
export const maxModelAssetBytes = 128 * 1024 * 1024
export const maxRuntimeDocumentUnits = maxDocumentUnits + 4 * maxImportBytes
export const maxAssetUnits = 4 * Math.ceil(maxImportBytes / 3)

export function assetBytes(data: string) {
  if (data.startsWith('raw:')) return data.length - 4
  return (
    (data.length / 4) * 3 -
    (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0)
  )
}
