import React from 'react'
import type {PropTypeConfig_String} from '@dreamerbird/core/types/public'
import BasicStringInput from '@dreamerbird/workbench/uiComponents/form/BasicStringInput'
import type {ISimplePropEditorReactProps} from './ISimplePropEditorReactProps'

function StringPropEditor({
  editingTools,
  value,
  autoFocus,
  obj,
  readOnly: readOnlyProp,
}: ISimplePropEditorReactProps<PropTypeConfig_String>) {
  const readOnly = readOnlyProp ?? editingTools.readOnly ?? false
  return (
    <BasicStringInput
      value={value}
      temporarilySetValue={editingTools.temporarilySetValue}
      discardTemporaryValue={editingTools.discardTemporaryValue}
      permanentlySetValue={editingTools.permanentlySetValue}
      autoFocus={autoFocus}
      readOnly={readOnly}
      projectId={
        editingTools.sharedProperty ? undefined : obj?.address.projectId
      }
    />
  )
}

export default StringPropEditor
