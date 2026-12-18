import type {ISheetObject} from '@dreamerbird/core'
import {useVal} from '@dreamerbird/react'
import {useEffect, useMemo} from 'react'
import {TextureLoader, type Group} from 'three'
import {sharedTextureAssets} from '../collaboration/sharedUiEditing'
import {getLibrary} from '../assetLibrary/library'
import {LibraryError} from '../assetLibrary/source'
import {
  applyMaterialScalars,
  createMaterialTextureController,
} from './modelMaterials'
import type {MaterialSlot, MaterialValues} from './types'

export function useModelMaterials({
  instance,
  sheetObject,
  slots,
  invalidate,
}: {
  instance: Group
  sheetObject: ISheetObject<any> | undefined
  slots: MaterialSlot[]
  invalidate(): void
}): void {
  const overrides =
    (useVal(sheetObject?.props.materialOverrides) as
      | Record<string, MaterialValues>
      | undefined) ?? {}
  const controller = useMemo(() => {
    const loader = new TextureLoader()
    const owned = new Set<string>()
    return createMaterialTextureController({
      getBlobUrl: async (blobId) => {
        const textures = sharedTextureAssets(sheetObject)
        if (!textures) return getLibrary().getBlobUrl(blobId)
        const url = URL.createObjectURL(await textures.read(blobId))
        owned.add(url)
        return url
      },
      loadTexture: async (url) => {
        try {
          return await loader.loadAsync(url)
        } finally {
          if (owned.delete(url)) URL.revokeObjectURL(url)
        }
      },
      onError: (error, slotId, property) => {
        getLibrary().reportError(
          new LibraryError(
            'network',
            `材质贴图加载失败: ${slotId}/${property}`,
            error,
          ),
        )
      },
      invalidate,
    })
  }, [instance, invalidate, sheetObject])

  useEffect(() => {
    applyMaterialScalars(instance, slots, overrides)
    invalidate()
    void controller.update(instance, slots, overrides)
  }, [instance, slots, overrides, controller, invalidate])

  useEffect(() => () => controller.dispose(), [controller])
}
