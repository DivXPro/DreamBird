import React from 'react'
import pointerDeep from '@dreamerbird/utils/pointerDeep'
import type {Pointer} from '@dreamerbird/dataverse'
import {capturePropertyEdit} from './propertyKeyframes'
import styled from 'styled-components'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import type {PathToProp} from '@dreamerbird/utils/pathToProp'
import type SheetObject from '@dreamerbird/core/sheetObjects/SheetObject'
import type {PropTypeConfig} from '@dreamerbird/core/types/public'
import {__private} from '@dreamerbird/core'
import {useT} from '@dreamerbird/workbench/i18n'
import {
  isProjectReadOnly,
  useProjectReadOnly,
  useOutlineEditing,
} from '@dreamerbird/workbench/projectUserEditing'
const {isPropConfigComposite, iteratePropType} = __private.propTypeUtils

const Container = styled.button<{
  $hasStaticOverride: boolean
}>`
  width: 16px;
  height: 20px;
  display: flex;
  justify-content: center;
  align-items: center;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  cursor: pointer;
  color: var(--theatre-text-muted);
  opacity: ${({$hasStaticOverride}) => ($hasStaticOverride ? 0.85 : 0.55)};

  &:hover:not(:disabled),
  &:focus-visible {
    color: var(--theatre-ui-keyframe-selected, #e0c917);
    opacity: 1;
  }

  &:focus-visible {
    outline: 1px solid var(--theatre-accent);
    outline-offset: -1px;
  }

  &:disabled {
    cursor: default;
  }
`

const Icon = styled.span`
  width: 5px;
  height: 5px;
  border-radius: 1px;
  transform: rotate(45deg);
  background-color: currentColor;
`

const DefaultOrStaticValueIndicator: React.FC<{
  hasStaticOverride: boolean
  pathToProp: PathToProp
  obj: SheetObject
  propConfig: PropTypeConfig
}> = (props) => {
  const {hasStaticOverride, obj, propConfig, pathToProp} = props
  const t = useT()
  const action = t('property.addAllTracks')
  const readOnly = useProjectReadOnly(obj.address.projectId)
  const editor = useOutlineEditing(obj.address)
  const pointers: Pointer<any>[] = []
  if (readOnly && editor)
    for (const {path, conf} of iteratePropType(propConfig, pathToProp)) {
      if (!isPropConfigComposite(conf))
        pointers.push(pointerDeep(obj.propsP, path) as Pointer<any>)
    }
  const edit = capturePropertyEdit(obj, pointers)
  const sequenceCb = () => {
    if (edit) {
      void edit.addTrack()
      return
    }
    if (isProjectReadOnly(obj.address.projectId)) return
    getWorkbench()!.transaction(({stateEditors}) => {
      for (const {path, conf} of iteratePropType(propConfig, pathToProp)) {
        if (isPropConfigComposite(conf)) continue
        const propAddress = {...obj.address, pathToProp: path}

        stateEditors.coreByProject.historic.sheetsById.sequence.setPrimitivePropAsSequenced(
          propAddress,
        )
      }
    })
  }
  return (
    <Container
      type="button"
      $hasStaticOverride={hasStaticOverride}
      disabled={readOnly && !edit}
      onClick={sequenceCb}
      aria-label={action}
      title={action}
    >
      <Icon aria-hidden="true" />
    </Container>
  )
}

export default DefaultOrStaticValueIndicator
