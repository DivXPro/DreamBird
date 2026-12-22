import React, {useCallback} from 'react'
import {val} from '@dreamerbird/core'
import type {
  PropTypeConfig_AllSimples,
  PropTypeConfig_Number,
} from '@dreamerbird/core'
import {usePrism} from '@dreamerbird/react'
import {
  BasicNumberInput,
  registerCustomPropEditor,
  unregisterCustomPropEditor,
  type ISimplePropEditorReactProps,
} from '../runtime'

export const SENSOR_WIDTH_EDITOR = 'camera-sensor-width'
export const SENSOR_HEIGHT_EDITOR = 'camera-sensor-height'
export const FOCAL_LENGTH_EDITOR = 'camera-focal-length'

function CameraLensPropEditor({
  propConfig,
  editingTools,
  value,
  autoFocus,
  ariaLabel,
  obj,
  readOnly,
}: ISimplePropEditorReactProps<PropTypeConfig_Number>) {
  const sensorFit = usePrism(
    () => (obj ? val(obj.publicApi.props.sensorFit) : undefined),
    [obj],
  )
  const inactive =
    !editingTools.sharedProperty &&
    (propConfig.editor === SENSOR_WIDTH_EDITOR
      ? sensorFit === 'VERTICAL' || sensorFit === 'FOV'
      : propConfig.editor === SENSOR_HEIGHT_EDITOR
        ? sensorFit !== 'VERTICAL'
        : sensorFit === 'FOV')
  const nudge = useCallback(
    (params: {deltaX: number; deltaFraction: number; magnitude: number}) =>
      propConfig.nudgeFn({...params, config: propConfig}),
    [propConfig],
  )
  return (
    <BasicNumberInput
      value={value}
      temporarilySetValue={editingTools.temporarilySetValue}
      discardTemporaryValue={editingTools.discardTemporaryValue}
      permanentlySetValue={editingTools.permanentlySetValue}
      range={propConfig.range}
      nudge={nudge}
      dragSnapSteps={[0.1, 0.01]}
      autoFocus={autoFocus}
      aria-label={ariaLabel}
      inputMode="decimal"
      readOnly={inactive || readOnly || editingTools.readOnly}
      disabled={inactive}
      suffix="mm"
      beginNumericEdit={editingTools.beginNumericEdit}
      projectId={
        editingTools.beginNumericEdit ? undefined : obj?.address.projectId
      }
    />
  )
}

let mountedScenes = 0
function LensEditor(
  props: ISimplePropEditorReactProps<PropTypeConfig_AllSimples>,
) {
  if (props.propConfig.type !== 'number') return null
  return (
    <CameraLensPropEditor
      {...(props as ISimplePropEditorReactProps<PropTypeConfig_Number>)}
    />
  )
}

export function registerCameraLensPropEditors(): () => void {
  const keys = [SENSOR_WIDTH_EDITOR, SENSOR_HEIGHT_EDITOR, FOCAL_LENGTH_EDITOR]
  if (mountedScenes++ === 0) {
    for (const key of keys) registerCustomPropEditor(key, LensEditor)
  }
  return () => {
    if (--mountedScenes === 0) {
      for (const key of keys) unregisterCustomPropEditor(key)
    }
  }
}
