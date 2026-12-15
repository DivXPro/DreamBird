import React from 'react'
import styled from 'styled-components'
import {pointerEventsAutoInNormalMode} from '@dreamerbird/workbench/css'
import type {ToolConfigSwitch} from '@dreamerbird/core/types/public'
import ToolbarSwitchSelect from '@dreamerbird/workbench/uiComponents/toolbar/ToolbarSwitchSelect'

const IconContainer = styled.div`
  ${pointerEventsAutoInNormalMode};
  & > svg {
    width: 1em;
    height: 1em;
    pointer-events: none;
  }
`

const Switch: React.FC<{
  config: ToolConfigSwitch
}> = ({config}) => {
  return (
    <ToolbarSwitchSelect
      onChange={config.onChange}
      options={config.options.map(({label, value, svgSource}) => ({
        label,
        value,
        icon: <IconContainer dangerouslySetInnerHTML={{__html: svgSource}} />,
      }))}
      value={config.value}
    />
  )
}

export default Switch
