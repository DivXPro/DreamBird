import type {PropTypeConfig_Number} from '@dreamerbird/core/types/public'
import BasicNumberInput from '@dreamerbird/workbench/uiComponents/form/BasicNumberInput'
import React, {useCallback} from 'react'
import type {ISimplePropEditorReactProps} from './ISimplePropEditorReactProps'

function NumberPropEditor({
  propConfig,
  editingTools,
  value,
  autoFocus,
  ariaLabel,
  obj,
  readOnly: readOnlyProp,
}: ISimplePropEditorReactProps<PropTypeConfig_Number>) {
  const readOnly = readOnlyProp ?? editingTools.readOnly ?? false
  const {range, nudgeMultiplier, dragSnapStep} = propConfig
  const defaultSnapStep = range && range[0] >= -1 && range[1] <= 1 ? 0.01 : 0.1
  const snapStep =
    dragSnapStep ?? (Math.abs(nudgeMultiplier ?? 0) || defaultSnapStep)
  const nudge = useCallback(
    (params: {deltaX: number; deltaFraction: number; magnitude: number}) => {
      return propConfig.nudgeFn({...params, config: propConfig})
    },
    [propConfig],
  )

  return (
    <BasicNumberInput
      value={value}
      temporarilySetValue={editingTools.temporarilySetValue}
      discardTemporaryValue={editingTools.discardTemporaryValue}
      permanentlySetValue={editingTools.permanentlySetValue}
      range={range}
      nudge={nudge}
      dragSnapSteps={[snapStep, snapStep / 10]}
      autoFocus={autoFocus}
      aria-label={ariaLabel}
      inputMode="decimal"
      readOnly={readOnly}
      beginNumericEdit={editingTools.beginNumericEdit}
      projectId={
        editingTools.sharedTransform || editingTools.beginNumericEdit
          ? undefined
          : obj?.address.projectId
      }
    />
  )
}

export default NumberPropEditor
