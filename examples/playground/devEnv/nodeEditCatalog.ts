import {configureAnchorIK} from '../../../packages/workbench/src/scene/collaboration/sampleAnchorWorld'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {prepareAnchorDecoder} from '../../../packages/workbench/src/scene/collaboration/anchorDecoder'
import {seedAssetsManifest} from '../../../packages/workbench/src/scene/assetLibrary/seedAssetsManifest'
import {editCatalog} from '../src/editCatalog'
import {createProjectAnchorSampler} from '../../../packages/workbench/src/scene/collaboration/projectAnchorSampler'

export async function nodeEditCatalog() {
  await prepareAnchorDecoder()
  configureAnchorIK(await import('@dreamerbird/threeik'))
  const models = new Map<string, string>(
    seedAssetsManifest.models.map((m) => [
      m.entryId ?? 'seed-model-' + m.contentHash,
      m.file,
    ]),
  )
  const catalog = editCatalog((id) => {
    const file = models.get(id)
    if (file)
      return new Uint8Array(
        readFileSync(
          resolve(__dirname, '../../../packages/workbench/assets/models', file),
        ),
      )
  })
  const files = new Map<string, string>(
    seedAssetsManifest.animations.map(
      (entry) => ['seed-animation-' + entry.contentHash, entry.file] as const,
    ),
  )
  const sampleAnchorWorld = createProjectAnchorSampler(
    {...catalog, models: catalog.registeredModels},
    (id) => {
      const file = files.get(id)
      if (file)
        return new Uint8Array(
          readFileSync(
            resolve(
              __dirname,
              '../../../packages/workbench/assets/animations',
              file,
            ),
          ),
        )
    },
  )
  return {
    ...catalog,
    animationCatalog: {...catalog.animationCatalog, sampleAnchorWorld},
  }
}
