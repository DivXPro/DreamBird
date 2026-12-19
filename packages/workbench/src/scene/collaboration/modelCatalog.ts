import type {ModelEntry} from '../assetLibrary/types'
import {seedAssetsManifest} from '../assetLibrary/seedAssetsManifest'

const ids = new Set(
  seedAssetsManifest.models.map(
    (model) => model.entryId ?? 'seed-model-' + model.contentHash,
  ),
)

export function catalogModel(entry: ModelEntry) {
  const contentHash = entry.id.slice('model-'.length)
  const imported =
    /^model-[a-f0-9]{64}$/.test(entry.id) &&
    (entry.blobId === 'project:' + entry.id ||
      (entry.blobId === contentHash && entry.contentHash === contentHash))
  return (
    (ids.has(entry.id) && entry.blobId.startsWith('catalog:models/')) ||
    imported
  )
}
