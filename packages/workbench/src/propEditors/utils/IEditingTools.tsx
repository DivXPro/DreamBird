import type {Asset, File} from '@dreamerbird/core/types/public'

export interface IEditingTools<T> {
  readonly readOnly?: boolean
  readonly sharedProperty?: boolean
  readonly sharedTransform?: boolean
  beginNumericEdit?: () => () => boolean
  temporarilySetValue(v: T): void
  discardTemporaryValue(): void
  permanentlySetValue(v: T): void

  getAssetUrl(asset: Asset | File): string | undefined
  createAsset(asset: Blob): Promise<string | null>
}
