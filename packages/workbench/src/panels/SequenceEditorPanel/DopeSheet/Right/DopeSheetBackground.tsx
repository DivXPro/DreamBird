import type {SequenceEditorPanelLayout} from '@dreamerbird/workbench/panels/SequenceEditorPanel/layout/layout'
import {zIndexes} from '@dreamerbird/workbench/panels/SequenceEditorPanel/SequenceEditorPanel'
import {useVal} from '@dreamerbird/react'
import type {Pointer} from '@dreamerbird/dataverse'
import React from 'react'
import styled from 'styled-components'
import FrameGrid from '@dreamerbird/workbench/panels/SequenceEditorPanel/FrameGrid/FrameGrid'

const Container = styled.div`
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  z-index: ${() => zIndexes.rightBackground};
  overflow: hidden;
  background: var(--theatre-ui-recessed, rgba(33, 35, 39, 0.99));
  pointer-events: none;
`

const DopeSheetBackground: React.FC<{
  layoutP: Pointer<SequenceEditorPanelLayout>
}> = ({layoutP}) => {
  const width = useVal(layoutP.rightDims.width)
  const height = useVal(layoutP.panelDims.height)

  return (
    <Container style={{width: width + 'px'}}>
      <FrameGrid width={width} height={height} layoutP={layoutP} />
    </Container>
  )
}

export default DopeSheetBackground
