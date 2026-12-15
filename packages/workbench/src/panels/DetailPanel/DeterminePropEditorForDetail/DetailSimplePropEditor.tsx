import type {
  IBasePropType,
  PropTypeConfig_AllSimples,
} from '@dreamerbird/core/types/public'
import React, {useMemo} from 'react'
import {useEditingToolsForSimplePropInDetailsPanel} from '@dreamerbird/workbench/propEditors/useEditingToolsForSimpleProp'
import {SingleRowPropEditor} from '@dreamerbird/workbench/panels/DetailPanel/DeterminePropEditorForDetail/SingleRowPropEditor'
import type {Pointer} from '@dreamerbird/dataverse'
import {getPointerParts} from '@dreamerbird/dataverse'
import type SheetObject from '@dreamerbird/core/sheetObjects/SheetObject'
import type {ISimplePropEditorReactProps} from '@dreamerbird/workbench/propEditors/simpleEditors/ISimplePropEditorReactProps'
import {whatPropIsHighlighted} from '@dreamerbird/workbench/panels/SequenceEditorPanel/whatPropIsHighlighted'
import {usePropLabel} from '@dreamerbird/workbench/i18n'

export type IDetailSimplePropEditorProps<
  TPropTypeConfig extends IBasePropType<string, any>,
> = {
  propConfig: TPropTypeConfig
  pointerToProp: Pointer<TPropTypeConfig['valueType']>
  obj: SheetObject
  visualIndentation: number
  vectorLabel?: string
  SimpleEditorComponent: React.FC<ISimplePropEditorReactProps<TPropTypeConfig>>
}

/**
 * Shown in the Object details panel, changes to this editor are usually reflected at either
 * the playhead position (the `sequence.position`) or if static, the static override value.
 */
function DetailSimplePropEditor<
  TPropTypeConfig extends PropTypeConfig_AllSimples,
>({
  propConfig,
  pointerToProp,
  obj,
  vectorLabel,
  SimpleEditorComponent: EditorComponent,
}: IDetailSimplePropEditorProps<TPropTypeConfig>) {
  const path = getPointerParts(pointerToProp).path
  const key = String(path[path.length - 1])
  const label =
    usePropLabel(propConfig.label) ?? (vectorLabel ? key.toUpperCase() : key)
  const inputLabel = vectorLabel ? `${vectorLabel} ${label}` : label
  const editingTools = useEditingToolsForSimplePropInDetailsPanel(
    pointerToProp,
    obj,
    propConfig,
    inputLabel,
  )

  const isPropHighlightedD = useMemo(
    () =>
      whatPropIsHighlighted.getIsPropHighlightedD({
        ...obj.address,
        pathToProp: getPointerParts(pointerToProp).path,
      }),
    [pointerToProp],
  )

  return (
    <SingleRowPropEditor
      {...{
        editingTools,
        propConfig,
        obj,
        label,
        inputLabel,
        isPropHighlightedD,
      }}
    >
      <EditorComponent
        editingTools={editingTools}
        propConfig={propConfig}
        value={editingTools.value}
        obj={obj}
        readOnly={editingTools.readOnly ?? false}
        ariaLabel={inputLabel}
      />
    </SingleRowPropEditor>
  )
}

export default React.memo(DetailSimplePropEditor)
