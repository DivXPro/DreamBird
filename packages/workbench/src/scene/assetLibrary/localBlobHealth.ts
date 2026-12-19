import type {AssetCode} from '../collaboration/assetValidation'
import {hashBytes} from './hash'
import type {LibraryEntry} from './types'

export type LocalBinary = Exclude<LibraryEntry, {kind: 'pose'}>

export function hasLocalDigest(entry: LocalBinary) {
  return (
    (entry.kind === 'model' || entry.kind === 'animation') &&
    /^[a-f0-9]{16}$/.test(entry.contentHash) &&
    entry.blobId === entry.contentHash
  )
}

export async function localBlobFailure(
  entry: LocalBinary,
  blob: Blob | undefined,
): Promise<AssetCode | undefined> {
  if (!hasLocalDigest(entry)) return 'INVALID_METADATA'
  if (!blob) return 'MISSING'
  if (!blob.size) return 'INVALID_BYTES'
  const bytes = new Uint8Array(await blob.arrayBuffer())
  if (hashBytes(bytes) !== entry.contentHash) return 'DIGEST_MISMATCH'
  const {validateGlb} = await import('../collaboration/domainAssets')
  try {
    validateGlb(bytes, entry.kind === 'animation')
  } catch (error) {
    return error instanceof Error && error.message === 'Unsafe model resource'
      ? 'UNSAFE_RESOURCE'
      : 'INVALID_GLB'
  }
}
