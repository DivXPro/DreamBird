import type React from 'react'
import {useRef} from 'react'
import {getProjectUserEditing} from '@dreamerbird/workbench/projectUserEditing'

export function useAssetInput(
  projectId: string | undefined,
  readOnly: boolean,
  createAsset: (file: File) => Promise<string | null>,
  setAssetId: (id: string) => void,
) {
  const selectionGuard = useRef<(() => boolean) | undefined>(undefined)
  const createGuard = () =>
    projectId === undefined
      ? () => !readOnly
      : getProjectUserEditing(projectId).guard()

  const startSelection = (event: React.SyntheticEvent<HTMLInputElement>) => {
    const canUpload = createGuard()
    selectionGuard.current = canUpload
    if (readOnly || !canUpload()) event.preventDefault()
  }

  return {
    disabled: readOnly,
    onClick: startSelection,
    onDrop: startSelection,
    async onChange(event: React.ChangeEvent<HTMLInputElement>) {
      const canUpload = selectionGuard.current ?? createGuard()
      selectionGuard.current = undefined
      const input = event.currentTarget
      const file = input.files?.[0]
      input.value = ''
      if (!file || readOnly || !canUpload()) return
      const assetId = await createAsset(file)
      if (assetId && canUpload()) setAssetId(assetId)
    },
  }
}
