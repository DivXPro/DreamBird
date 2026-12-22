import type {PropTypeConfig_Boolean} from '@dreamerbird/core/types/public'
import React, {useCallback} from 'react'
import styled from 'styled-components'
import BasicCheckbox from '@dreamerbird/workbench/uiComponents/form/BasicCheckbox'
import type {ISimplePropEditorReactProps} from './ISimplePropEditorReactProps'

const Input = styled(BasicCheckbox)`
  margin-left: 6px;

  :focus {
    outline: 1px solid #555;
  }
`

function BooleanPropEditor({
  propConfig,
  editingTools,
  value,
  autoFocus,
  ariaLabel,
  readOnly: readOnlyProp,
}: ISimplePropEditorReactProps<PropTypeConfig_Boolean>) {
  const readOnly = readOnlyProp ?? editingTools.readOnly ?? false
  const onChange = useCallback(
    (el: React.ChangeEvent<HTMLInputElement>) => {
      if (readOnly) return
      editingTools.permanentlySetValue(Boolean(el.target.checked))
    },
    [propConfig, editingTools, readOnly],
  )

  return (
    <Input
      aria-label={ariaLabel}
      checked={value}
      onChange={onChange}
      autoFocus={autoFocus}
      disabled={readOnly}
    />
  )
}

export default BooleanPropEditor
