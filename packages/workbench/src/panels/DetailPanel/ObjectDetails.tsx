import React from 'react'
import type SheetObject from '@dreamerbird/core/sheetObjects/SheetObject'
import type {Pointer} from '@dreamerbird/dataverse'
import type {$FixMe} from '@dreamerbird/core/types/public'
import DeterminePropEditorForDetail from './DeterminePropEditorForDetail'
import {useVal} from '@dreamerbird/react'
import uniqueKeyForAnyObject from '@dreamerbird/utils/uniqueKeyForAnyObject'
import styled from 'styled-components'
import {
  isProjectReadOnly,
  useProjectReadOnly,
} from '@dreamerbird/workbench/projectUserEditing'
import {useSharedInspector} from './sharedInspector'

const ActionButtonContainer = styled.div`
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px;

  &:empty {
    display: none;
  }
`

const ActionButton = styled.button`
  display: flex;
  align-items: center;
  justify-content: center;
  outline: none;
  border-radius: 2px;

  color: var(--theatre-ui-secondary, #a8a8a9);
  background: var(--theatre-ui-input, rgba(255, 255, 255, 0.1));

  border: none;
  height: 28px;

  &:hover {
    background: var(--theatre-ui-hover, rgba(255, 255, 255, 0.15));
  }

  &:active {
    background: var(--theatre-ui-selected, rgba(255, 255, 255, 0.2));
  }
`

const ObjectDetails: React.FC<{
  /** TODO: add support for multiple objects (it would show their common props) */
  objects: [SheetObject]
  nativePath: boolean
}> = ({objects, nativePath}) => {
  const obj = objects[0]
  const {projectId} = obj.address
  const readOnly = useProjectReadOnly(projectId)
  const SharedInspector = useSharedInspector(projectId)
  const config = useVal(obj.template.configPointer)
  const actions = useVal(obj.template._temp_actionsPointer)

  return (
    <>
      <DeterminePropEditorForDetail
        // we don't use the object's address as the key because if a user calls `sheet.detachObject(key)` and later
        // calls `sheet.object(key)` with the same key, we want to re-render the object details panel.
        key={uniqueKeyForAnyObject(obj)}
        obj={obj}
        pointerToProp={obj.propsP as Pointer<$FixMe>}
        propConfig={config}
        visualIndentation={1}
      />
      <ActionButtonContainer>
        {actions &&
          Object.entries(actions).map(([actionName, action]) => {
            return (
              <ActionButton
                key={actionName}
                disabled={readOnly}
                onClick={() => {
                  if (!isProjectReadOnly(projectId)) action(obj.publicApi)
                }}
              >
                {actionName}
              </ActionButton>
            )
          })}
      </ActionButtonContainer>
      {SharedInspector && (
        <>
          <SharedInspector
            section="path"
            object={obj.publicApi}
            nativePath={nativePath}
          />
          <SharedInspector
            section="object"
            object={obj.publicApi}
            nativePath={nativePath}
          />
        </>
      )}
    </>
  )
}

export default ObjectDetails
