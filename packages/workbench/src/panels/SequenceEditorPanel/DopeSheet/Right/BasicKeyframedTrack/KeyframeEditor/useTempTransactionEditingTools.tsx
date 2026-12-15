import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import type {SerializableValue} from '@dreamerbird/core/types/public'
import type {
  CommitOrDiscardOrRecapture,
  ITransactionPrivateApi,
} from '@dreamerbird/workbench/StudioStore/StudioStore'
import type {IEditingTools} from '@dreamerbird/workbench/propEditors/utils/IEditingTools'
import {useMemo} from 'react'
import type SheetObject from '@dreamerbird/core/sheetObjects/SheetObject'
import type {Asset} from '@dreamerbird/core/types/public'
import {
  getProjectUserEditing,
  isProjectReadOnly,
  useProjectReadOnly,
  useProjectUserEditingCancel,
} from '@dreamerbird/workbench/projectUserEditing'

/**
 * This function takes a function `writeTx` that sets a value in the private Studio API and
 * returns a memoized editingTools object which contains three functions:
 * - `temporarilySetValue` - uses `writeTx` to set a value that can be discarded
 * - `discardTemporaryValue` - if `temporarilySetValue` was called, discards the value it set
 * - `permanentlySetValue` - uses `writeTx` to set a value
 *
 * @param writeTx - a function that uses a value to perform an action using the
 * private Studio API.
 * @returns an editingTools object that can be passed to `DeterminePropEditorForKeyframe` or
 * `DetailDeterminePropEditor` and is used by the prop editors in `simplePropEditorByPropType`.
 */
export function useTempTransactionEditingTools<T extends SerializableValue>(
  writeTx: (api: ITransactionPrivateApi, value: T) => void,
  obj: SheetObject,
): IEditingTools<T> {
  const tools = useMemo(
    () => createTempTransactionEditingTools<T>(writeTx, obj),
    [],
  )
  const readOnly = useProjectReadOnly(obj.address.projectId)
  useProjectUserEditingCancel(
    obj.address.projectId,
    tools.discardTemporaryValue,
  )

  if (!readOnly) return {...tools, readOnly: false}

  return {
    ...tools,
    readOnly: true,
    temporarilySetValue() {},
    permanentlySetValue() {},
    createAsset: async () => null,
  }
}

function createTempTransactionEditingTools<T>(
  writeTx: (api: ITransactionPrivateApi, value: T) => void,
  obj: SheetObject,
) {
  let currentTransaction: CommitOrDiscardOrRecapture | null = null
  let currentGuard: (() => boolean) | null = null
  const createTempTx = (value: T) =>
    getWorkbench().tempTransaction((api) => writeTx(api, value))

  function discardTemporaryValue() {
    currentTransaction?.discard()
    currentTransaction = null
    currentGuard = null
  }

  const editAssets = {
    createAsset: obj.sheet.project.assetStorage.createAsset,
    getAssetUrl: (asset: Asset) =>
      asset.id
        ? obj.sheet.project.assetStorage.getAssetUrl(asset.id)
        : undefined,
  }

  return {
    readOnly: false,
    temporarilySetValue(value: T): void {
      if (isProjectReadOnly(obj.address.projectId)) return
      discardTemporaryValue()
      currentGuard = getProjectUserEditing(obj.address.projectId).guard()
      currentTransaction = createTempTx(value)
    },
    discardTemporaryValue,
    permanentlySetValue(value: T): void {
      if (isProjectReadOnly(obj.address.projectId)) return
      const guard = currentGuard
      discardTemporaryValue()
      if (guard && !guard()) return
      createTempTx(value).commit()
    },
    ...editAssets,
  }
}
