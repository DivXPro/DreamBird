import {configureAnchorIK} from '../../../packages/workbench/src/scene/collaboration/sampleAnchorWorld'
import {editCatalog} from './editCatalog'
import {seedAssetsManifest} from '../../../packages/workbench/src/scene/assetLibrary/seedAssetsManifest'
import {StaticCatalogSource} from '../../../packages/workbench/src/scene/assetLibrary/staticCatalogSource'
import {createProjectAnchorSampler} from '../../../packages/workbench/src/scene/collaboration/projectAnchorSampler'
import {prepareAnchorDecoder} from '../../../packages/workbench/src/scene/collaboration/anchorDecoder'
import type {SharedEdit} from '../../../packages/workbench/src/scene/collaboration/shared'

export async function browserEditCatalog() {
  await prepareAnchorDecoder()
  configureAnchorIK(await import('@dreamerbird/threeik'))
  const loaded = new Map<string, Uint8Array>()
  const catalog = editCatalog((id) => loaded.get(id))
  const assets = new StaticCatalogSource(
    import.meta.env.PROD
      ? {baseUrl: new URL('./catalog/', document.baseURI).href}
      : undefined,
  )
  const files = new Map<string, string>(
    seedAssetsManifest.animations.map((a) => [
      'seed-animation-' + a.contentHash,
      a.file,
    ]),
  )
  const models = new Map<string, string>(
    seedAssetsManifest.models
      .filter((m) => !m.boneCount)
      .map((m) => [m.entryId ?? 'seed-model-' + m.contentHash, m.file]),
  )
  const sampleAnchorWorld = createProjectAnchorSampler(
    {...catalog, models: catalog.registeredModels},
    (id) => loaded.get(id),
  )
  async function prepareEdit(state: unknown, edits: readonly SharedEdit[]) {
    // Materialize only the clips a synchronous authority could sample.
    if (
      !edits.some((e) =>
        /anchor_parent|aim_target|camera|paste_snapshot/.test(e.source),
      )
    )
      return
    const scene = (
      state as {
        sheetsById?: {
          Scene?: {
            staticOverrides?: {
              byObject?: Record<
                string,
                {
                  animation?: string
                  animationTracks?: string
                  animationRootMotion?: string
                  list?: string
                }
              >
            }
          }
        }
      }
    )?.sheetsById?.Scene
    const fields = Object.values(
      scene?.staticOverrides?.byObject ?? {},
    ).flatMap((p) => [p?.animation, p?.animationTracks, p?.animationRootMotion])
    const ids = new Set<string>()
    for (const source of [...fields, ...edits.map((e) => e.source)]) {
      if (typeof source === 'string')
        for (const id of source.match(/seed-animation-[\da-f]{16}/g) ?? [])
          if (files.has(id)) ids.add(id)
    }
    if (
      fields.some(
        (v) => typeof v === 'string' && /"surface"\s*:\s*"scene"/.test(v),
      )
    ) {
      const list = scene?.staticOverrides?.byObject?.Placements?.list ?? '[]'
      for (const entry of JSON.parse(list))
        if (models.has(entry.libraryEntryId)) ids.add(entry.libraryEntryId)
    }
    for (const id of loaded.keys()) if (!ids.has(id)) loaded.delete(id)
    for (const id of ids) {
      if (loaded.has(id)) continue
      const url = await assets.getBlobUrl(
        models.has(id)
          ? 'catalog:models/' + models.get(id)
          : 'catalog:animations/' + files.get(id),
      )
      // An unavailable clip on an unrelated character must not block a
      // camera edit. The sampler rejects missing clips it actually needs.
      try {
        const response = await fetch(url)
        if (response.ok)
          loaded.set(id, new Uint8Array(await response.arrayBuffer()))
      } catch {
        continue
      }
    }
  }
  return {
    ...catalog,
    animationCatalog: {...catalog.animationCatalog, sampleAnchorWorld},
    prepareEdit,
  }
}
