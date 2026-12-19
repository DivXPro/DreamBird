import type {SequenceEditorTree_PrimitiveProp} from '@dreamerbird/workbench/panels/SequenceEditorPanel/layout/tree'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import {encodePathToProp} from '@dreamerbird/utils/pathToProp'
import pointerDeep from '@dreamerbird/utils/pointerDeep'
import {usePrism} from '@dreamerbird/react'
import type {$IntentionalAny} from '@dreamerbird/core/types/public'
import {usePropLabel, useT} from '@dreamerbird/workbench/i18n'
import type {Pointer} from '@dreamerbird/dataverse'
import {val} from '@dreamerbird/dataverse'
import React, {useCallback, useRef} from 'react'
import styled from 'styled-components'
import {useEditingToolsForSimplePropInDetailsPanel} from '@dreamerbird/workbench/propEditors/useEditingToolsForSimpleProp'
import {TrackMenu} from './TrackMenu'
import useRefAndState from '@dreamerbird/workbench/utils/useRefAndState'
import {
  BaseHeader,
  LeftRowContainer as BaseContainer,
  sequenceRowLabelCSS,
  sequenceRowPaddingLeft,
  SequenceRowLeadingSpacer,
} from './AnyCompositeRow'
import {usePropHighlightMouseEnter} from './usePropHighlightMouseEnter'
import {graphEditorColors} from '@dreamerbird/sync-server/state/schema'
import {capturePropertyEdit} from '@dreamerbird/workbench/propEditors/propertyKeyframes'
import {
  useOutlineEditing,
  useProjectReadOnly,
} from '@dreamerbird/workbench/projectUserEditing'

const PrimitivePropRowContainer = styled(BaseContainer)<{}>``

const PrimitivePropRowHead = styled(BaseHeader)<{
  $isSelected: boolean
  $isEven: boolean
  $depth: number
}>`
  padding-right: 6px;
  padding-left: ${(props) => sequenceRowPaddingLeft(props.$depth)}px;

  &:hover {
    background: var(--theatre-ui-hover, rgba(255, 255, 255, 0.026));
  }

  ${(props) =>
    props.$isSelected &&
    `
      background: var(--theatre-ui-selected, rgba(64, 170, 164, 0.13));
      box-shadow: inset 2px 0 0 var(--theatre-accent);

      &:hover {
        background: var(--theatre-ui-selected, rgba(64, 170, 164, 0.17));
      }
    `}
`

const PrimitivePropRowHead_Label = styled.span`
  ${sequenceRowLabelCSS};
  flex: 1;
  margin-right: 8px;

  ${PrimitivePropRowHead}:hover & {
    color: var(--theatre-text-primary);
  }
`

const PrimitivePropRow: React.FC<{
  leaf: SequenceEditorTree_PrimitiveProp
}> = ({leaf}) => {
  const pointerToProp = pointerDeep(
    leaf.sheetObject.propsP,
    leaf.pathToProp,
  ) as Pointer<$IntentionalAny>

  const obj = leaf.sheetObject
  const readOnly = useProjectReadOnly(obj.address.projectId)
  useOutlineEditing(obj.publicApi.address)
  const sharedRemove = readOnly && !!capturePropertyEdit(obj, [pointerToProp])
  const {keyframeControls} = useEditingToolsForSimplePropInDetailsPanel(
    pointerToProp,
    obj,
    leaf.propConf,
  )

  const possibleColor = usePrism(() => {
    const c = leaf.sheetObject.address
    const encodedPathToProp = encodePathToProp(leaf.pathToProp)
    return val(
      getWorkbench()!.atomP.historic.projects.stateByProjectId[c.projectId]
        .stateBySheetId[c.sheetId].sequenceEditor.selectedPropsByObject[
        c.objectKey
      ][encodedPathToProp],
    )
  }, [leaf])

  const isSelectedRef = useRef<boolean>(false)
  const isSelected = typeof possibleColor === 'string'
  isSelectedRef.current = isSelected
  const t = useT()
  const curveAction = t(
    isSelected ? 'workspace.curves.remove' : 'workspace.curves.add',
  )
  const removeFromTimeline = t('workspace.timeline.removeProp')

  const toggleSelect = useCallback(() => {
    const c = leaf.sheetObject.address
    getWorkbench()!.transaction(({stateEditors}) => {
      if (isSelectedRef.current) {
        stateEditors.studio.historic.projects.stateByProjectId.stateBySheetId.sequenceEditor.removePropFromGraphEditor(
          {...c, pathToProp: leaf.pathToProp},
        )
      } else {
        stateEditors.studio.historic.projects.stateByProjectId.stateBySheetId.sequenceEditor.addPropToGraphEditor(
          {...c, pathToProp: leaf.pathToProp},
        )
        stateEditors.studio.historic.panels.sequenceEditor.graphEditor.setIsOpen(
          {
            isOpen: true,
          },
        )
      }
    })
  }, [leaf])

  const label =
    usePropLabel(leaf.propConf.label) ??
    leaf.pathToProp[leaf.pathToProp.length - 1]

  const [headRef, headNode] = useRefAndState<HTMLDivElement | null>(null)

  usePropHighlightMouseEnter(headNode, leaf)

  return (
    <PrimitivePropRowContainer $depth={leaf.depth}>
      <TrackMenu
        property={leaf}
        projectId={obj.address.projectId}
        label={String(label)}
        groups={[
          ...(keyframeControls
            ? [
                [
                  {
                    label: t(
                      keyframeControls.cur.type === 'on'
                        ? 'keyframes.remove'
                        : 'keyframes.add',
                    ),
                    run: keyframeControls.cur.toggle,
                  },
                  {
                    label: t('keyframes.previous'),
                    run: keyframeControls.prev?.jump,
                    navigation: true,
                  },
                  {
                    label: t('keyframes.next'),
                    run: keyframeControls.next?.jump,
                    navigation: true,
                  },
                ],
              ]
            : []),
          [{label: curveAction, run: toggleSelect}],
          [
            {
              label: removeFromTimeline,
              destructive: true,
              shared: sharedRemove,
              run: sharedRemove
                ? () => {
                    void capturePropertyEdit(obj, [pointerToProp])?.makeStatic()
                  }
                : () =>
                    getWorkbench().publicApi.transaction(({unsequenceProp}) =>
                      unsequenceProp(pointerToProp),
                    ),
            },
          ],
        ]}
      >
        <PrimitivePropRowHead
          ref={headRef}
          $isEven={leaf.n % 2 === 0}
          style={{
            height: leaf.nodeHeight + 'px',
            ...(possibleColor && {
              boxShadow:
                'inset 2px 0 0 ' + graphEditorColors[possibleColor].iconColor,
            }),
          }}
          $depth={leaf.depth}
          $isSelected={isSelected === true}
        >
          <SequenceRowLeadingSpacer />
          <PrimitivePropRowHead_Label title={String(label)}>
            {label}
          </PrimitivePropRowHead_Label>
        </PrimitivePropRowHead>
      </TrackMenu>
    </PrimitivePropRowContainer>
  )
}

export default PrimitivePropRow
