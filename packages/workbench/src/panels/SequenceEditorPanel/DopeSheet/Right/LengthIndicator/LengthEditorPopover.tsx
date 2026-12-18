import type {SharedLengthEdit} from '@dreamerbird/workbench/panels/SequenceEditorPanel/lengthEditing'
import type {Pointer} from '@dreamerbird/dataverse'
import React, {useLayoutEffect, useMemo, useRef} from 'react'
import styled from 'styled-components'
import type {SequenceEditorPanelLayout} from '@dreamerbird/workbench/panels/SequenceEditorPanel/layout/layout'
import {usePrism, useVal} from '@dreamerbird/react'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import type {BasicNumberInputNudgeFn} from '@dreamerbird/workbench/uiComponents/form/BasicNumberInput'
import BasicNumberInput from '@dreamerbird/workbench/uiComponents/form/BasicNumberInput'
import type {CommitOrDiscardOrRecapture} from '@dreamerbird/workbench/StudioStore/StudioStore'
import {propNameTextCSS} from '@dreamerbird/workbench/propEditors/utils/propNameTextCSS'
import {useProjectUserEditingCancel} from '@dreamerbird/workbench/projectUserEditing'

const greaterThanZero = (v: number) => isFinite(v) && v > 0

const Container = styled.div`
  display: flex;
  gap: 8px;
  height: 28px;
  align-items: center;
`

const Label = styled.div`
  ${propNameTextCSS};
  white-space: nowrap;
`

const nudge: BasicNumberInputNudgeFn = ({deltaX}) => deltaX * 0.25

const LengthEditorPopover: React.FC<{
  layoutP: Pointer<SequenceEditorPanelLayout>
  /**
   * Called when user hits enter/escape
   */
  onRequestClose: (reason: string) => void
  shared?: SharedLengthEdit
  canEdit: () => boolean
}> = ({layoutP, canEdit, shared, onRequestClose}) => {
  const sheet = useVal(layoutP.sheet)

  const fns = useMemo(() => {
    let tempTransaction: CommitOrDiscardOrRecapture | undefined

    return {
      temporarilySetValue(newLength: number): void {
        if (shared || !canEdit()) return
        if (tempTransaction) {
          tempTransaction.discard()
          tempTransaction = undefined
        }
        tempTransaction = getWorkbench()!.tempTransaction(({stateEditors}) => {
          stateEditors.coreByProject.historic.sheetsById.sequence.setLength({
            ...sheet.address,
            length: newLength,
          })
        })
      },
      discardTemporaryValue(): void {
        if (tempTransaction) {
          tempTransaction.discard()
          tempTransaction = undefined
        }
      },
      permanentlySetValue(newLength: number): void {
        if (shared) {
          if (canEdit()) shared.commit(newLength)
          onRequestClose('commit')
          return
        }
        if (!canEdit()) return
        if (tempTransaction) {
          tempTransaction.discard()
          tempTransaction = undefined
        }
        getWorkbench()!.transaction(({stateEditors}) => {
          stateEditors.coreByProject.historic.sheetsById.sequence.setLength({
            ...sheet.address,
            length: newLength,
          })
        })
      },
    }
  }, [sheet, canEdit, shared, onRequestClose])
  useProjectUserEditingCancel(
    sheet.address.projectId,
    fns.discardTemporaryValue,
  )

  const inputRef = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    inputRef.current!.focus()
  }, [])

  return usePrism(() => {
    const sequence = sheet.getSequence()
    const sequenceLength = sequence.length

    return (
      <Container>
        <Label>Sequence length</Label>
        <BasicNumberInput
          projectId={shared ? undefined : sheet.address.projectId}
          value={sequenceLength}
          {...fns}
          isValid={greaterThanZero}
          inputRef={inputRef}
          nudge={nudge}
        />
      </Container>
    )
  }, [sheet, fns, inputRef])
}

export default LengthEditorPopover
