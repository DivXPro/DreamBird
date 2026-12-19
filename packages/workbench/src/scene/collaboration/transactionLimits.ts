export const maxTransactionEdits = 1024
export const maxTransactionSourceUnits = 8 * 1024 * 1024
export const maxTransactionUploadBytes = 128 * 1024 * 1024
export const maxTransactionChunkEdits = 128
export const maxTransactionChunkBytes = 1024 * 1024
export const maxTransactionChunks = 32

export function transactionSourceUnits(edits: readonly {source: unknown}[]) {
  let units = 0
  for (const edit of edits)
    if (typeof edit?.source === 'string') units += edit.source.length
  return units
}

export function transactionUploadBytes(edits: readonly {upload?: unknown}[]) {
  let bytes = 0
  for (const edit of edits)
    if (edit?.upload instanceof Uint8Array) bytes += edit.upload.byteLength
  return bytes
}
