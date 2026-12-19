import type * as propTypes from '@dreamerbird/core/types/public'
import type {Prism} from '@dreamerbird/dataverse'
import React from 'react'
import {
  type useEditingToolsForSimplePropInDetailsPanel,
  propertyAnimationState,
} from '@dreamerbird/workbench/propEditors/useEditingToolsForSimpleProp'
import styled from 'styled-components'
import {pointerEventsAutoInNormalMode} from '@dreamerbird/workbench/css'
import {propNameTextCSS} from '@dreamerbird/workbench/propEditors/utils/propNameTextCSS'
import type {PropHighlighted} from '@dreamerbird/workbench/panels/SequenceEditorPanel/whatPropIsHighlighted'
import {rowIndentationFormulaCSS} from './rowIndentationFormulaCSS'
import {useVal} from '@dreamerbird/react'
import useChordial from '@dreamerbird/workbench/uiComponents/chordial/useChodrial'
import type {$FixMe} from '@dreamerbird/core/types/public'
import type SheetObject from '@dreamerbird/core/sheetObjects/SheetObject'
import {PropertyNumberField, animationFieldCSS} from './PropertyNumberField'

const Container = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 54%);
  min-height: var(--detail-row-height);
  ${pointerEventsAutoInNormalMode};
  &:has(input:disabled) > div:first-child {
    opacity: 0.45;
    pointer-events: none;
  }
  &:has(input:disabled) input {
    opacity: 0.45;
    cursor: default;
  }
`

const Left = styled.div`
  box-sizing: border-box;
  padding-inline: ${rowIndentationFormulaCSS} 4px;
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 2px;
`

const PropNameContainer = styled.div<{
  $isHighlighted: PropHighlighted
}>`
  text-align: left;
  flex: 1;
  align-self: stretch;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  display: flex;
  align-items: center;
  user-select: none;
  cursor: default;

  > span {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  ${propNameTextCSS};
  font-size: inherit;
  font-weight: 400;
  text-shadow: none;

  &:hover {
    color: var(--theatre-text-primary);
  }
`

const InputContainer = styled.div`
  ${animationFieldCSS};
  &[data-animation-state]:not([data-animation-state='static']) {
    border-radius: 5px;
    background: var(--animation-fill);
    --theatre-ui-input: var(--animation-fill);
    :is(input, select, [role='combobox']) {
      background-color: var(--animation-fill);
    }
  }
  display: flex;
  align-items: center;
  min-width: 0;
  padding: 1px 6px 1px 2px;
`

type ISingleRowPropEditorProps = {
  propConfig: propTypes.PropTypeConfig
  obj: SheetObject
  label: string
  inputLabel: string
  editingTools: ReturnType<typeof useEditingToolsForSimplePropInDetailsPanel>
  isPropHighlightedD: Prism<PropHighlighted>
}

export function SingleRowPropEditor({
  propConfig,
  obj,
  label,
  inputLabel,
  editingTools,
  children,
  isPropHighlightedD,
}: React.PropsWithChildren<ISingleRowPropEditorProps>): React.ReactElement<
  any,
  any
> | null {
  const animationState = propertyAnimationState(editingTools)
  const isHighlighted = useVal(isPropHighlightedD)

  const {targetRef} = useChordial(
    () => {
      return {
        title: inputLabel,
        items: editingTools.contextMenuItems,
      }
    },
    editingTools.sharedProperty ? undefined : obj.address.projectId,
  )

  return (
    <Container>
      <Left>
        <PropNameContainer
          $isHighlighted={isHighlighted}
          ref={targetRef as $FixMe}
        >
          <span>{label}</span>
        </PropNameContainer>
        {editingTools.controlIndicators}
      </Left>

      <InputContainer
        data-animation-state={
          propConfig.type === 'number' ? undefined : animationState
        }
      >
        {propConfig.type === 'number' ? (
          <PropertyNumberField animationState={animationState}>
            {children}
          </PropertyNumberField>
        ) : (
          children
        )}
      </InputContainer>
    </Container>
  )
}
