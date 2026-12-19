import type {PropTypeConfig_Rgba, Rgba} from '@dreamerbird/core/types/public'
import {validHexRegExp} from '@dreamerbird/utils/color'
import {
  decorateRgba,
  rgba2hex,
  parseRgbaFromHex,
} from '@dreamerbird/utils/color'
import React, {useCallback, useRef} from 'react'
import {RgbaColorPicker} from '@dreamerbird/workbench/uiComponents/colorPicker'
import styled from 'styled-components'
import usePopover from '@dreamerbird/workbench/uiComponents/Popover/usePopover'
import BasicStringInput from '@dreamerbird/workbench/uiComponents/form/BasicStringInput'
import {popoverBackgroundColor} from '@dreamerbird/workbench/uiComponents/Popover/BasicPopover'
import type {ISimplePropEditorReactProps} from './ISimplePropEditorReactProps'

const RowContainer = styled.div`
  display: flex;
  align-items: center;
  height: 100%;
  gap: 4px;
`

interface ColorPreviewPuckProps {
  $rgbaColor: Rgba
}

const ColorPreviewPuck = styled.div.attrs<ColorPreviewPuckProps>((props) => ({
  style: {
    // weirdly, rgba2hex is needed to ensure initial render was correct background?
    // huge head scratcher.
    background: rgba2hex(props.$rgbaColor),
  },
}))<ColorPreviewPuckProps>`
  height: 18px;
  aspect-ratio: 1;
  border-radius: 99999px;
`

const HexInput = styled(BasicStringInput)`
  flex: 1;
`

const noop = () => {}

const RgbaPopover = styled.div`
  position: absolute;
  background-color: ${popoverBackgroundColor};
  color: var(--theatre-text-primary);
  margin: 0;
  cursor: default;
  border-radius: 3px;
  z-index: 10000;
  backdrop-filter: blur(8px);

  padding: 4px;
  pointer-events: all;

  border: none;
  box-shadow: none;
`

function RgbaPropEditor({
  editingTools,
  value,
  autoFocus,
  obj,
  readOnly: readOnlyProp,
}: ISimplePropEditorReactProps<PropTypeConfig_Rgba>) {
  const containerRef = useRef<HTMLDivElement>(null!)
  const readOnly = readOnlyProp ?? editingTools.readOnly ?? false

  const onChange = useCallback(
    (color: string) => {
      if (readOnly) return
      const rgba = decorateRgba(parseRgbaFromHex(color))
      editingTools.permanentlySetValue(rgba)
    },
    [editingTools, readOnly],
  )

  const projectId = editingTools.sharedProperty
    ? undefined
    : obj?.address.projectId
  const popover = usePopover(
    {debugName: 'RgbaPropEditor'},
    (canEdit) => (
      <RgbaPopover>
        <RgbaColorPicker
          color={{
            r: value.r,
            g: value.g,
            b: value.b,
            a: value.a,
          }}
          temporarilySetValue={(color) => {
            if (canEdit()) editingTools.temporarilySetValue(decorateRgba(color))
          }}
          permanentlySetValue={(color) => {
            if (canEdit()) editingTools.permanentlySetValue(decorateRgba(color))
          }}
          discardTemporaryValue={editingTools.discardTemporaryValue}
        />
      </RgbaPopover>
    ),
    projectId,
  )

  return (
    <>
      <RowContainer>
        <ColorPreviewPuck
          $rgbaColor={value}
          ref={containerRef}
          onClick={(e) => {
            if (readOnly) return
            popover.toggle(e, containerRef.current)
          }}
        />
        <HexInput
          value={rgba2hex(value, {removeAlphaIfOpaque: true})}
          temporarilySetValue={noop}
          discardTemporaryValue={noop}
          permanentlySetValue={onChange}
          isValid={(v) => !!v.match(validHexRegExp)}
          autoFocus={autoFocus}
          readOnly={readOnly}
          projectId={projectId}
        />
      </RowContainer>
      {popover.node}
    </>
  )
}

export default RgbaPropEditor
