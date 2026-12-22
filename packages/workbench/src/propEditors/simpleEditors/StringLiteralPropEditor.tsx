import type {PropTypeConfig_StringLiteral} from '@dreamerbird/core/types/public'
import React, {useCallback} from 'react'
import BasicSwitch from '@dreamerbird/workbench/uiComponents/form/BasicSwitch'
import BasicSelect from '@dreamerbird/workbench/uiComponents/form/BasicSelect'
import type {ISimplePropEditorReactProps} from './ISimplePropEditorReactProps'

function StringLiteralPropEditor<TLiteralOptions extends string>({
  propConfig,
  editingTools,
  value,
  autoFocus,
  ariaLabel,
  readOnly: readOnlyProp,
}: ISimplePropEditorReactProps<PropTypeConfig_StringLiteral<TLiteralOptions>>) {
  const readOnly = readOnlyProp ?? editingTools.readOnly ?? false
  const onChange = useCallback(
    (val: TLiteralOptions) => {
      if (readOnly) return
      editingTools.permanentlySetValue(val)
    },
    [propConfig, editingTools, readOnly],
  )

  // 选项可以是函数(动态选项,比如库里的动作列表),渲染时现取;
  // 打开中的面板不随库变化实时刷新,重新选中/刷新后即为最新(既定取舍)
  const options =
    typeof propConfig.valuesAndLabels === 'function'
      ? propConfig.valuesAndLabels()
      : propConfig.valuesAndLabels

  return propConfig.as === 'menu' ? (
    <BasicSelect
      ariaLabel={ariaLabel}
      value={value}
      onChange={onChange}
      options={options}
      autoFocus={autoFocus}
      disabled={readOnly}
    />
  ) : (
    <BasicSwitch
      value={value}
      onChange={onChange}
      options={options}
      autoFocus={autoFocus}
      disabled={readOnly}
    />
  )
}

export default StringLiteralPropEditor
