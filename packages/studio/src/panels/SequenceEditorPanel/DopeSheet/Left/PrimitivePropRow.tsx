import type {SequenceEditorTree_PrimitiveProp} from '@dreamerbird/studio/panels/SequenceEditorPanel/layout/tree'
import getStudio from '@dreamerbird/studio/getStudio'
import {encodePathToProp} from '@dreamerbird/utils/pathToProp'
import pointerDeep from '@dreamerbird/utils/pointerDeep'
import {usePrism} from '@dreamerbird/react'
import type {$IntentionalAny} from '@dreamerbird/core/types/public'
import {usePropLabel, useT} from '@dreamerbird/studio/i18n'
import type {Pointer} from '@dreamerbird/dataverse'
import {val} from '@dreamerbird/dataverse'
import React, {useCallback, useRef} from 'react'
import styled from 'styled-components'
import {useEditingToolsForSimplePropInDetailsPanel} from '@dreamerbird/studio/propEditors/useEditingToolsForSimpleProp'
import {nextPrevCursorsTheme} from '@dreamerbird/studio/propEditors/NextPrevKeyframeCursors'
import useContextMenu from '@dreamerbird/studio/uiComponents/simpleContextMenu/useContextMenu'
import useRefAndState from '@dreamerbird/studio/utils/useRefAndState'
import {
  BaseHeader,
  LeftRowContainer as BaseContainer,
  sequenceRowLabelCSS,
  sequenceRowPaddingLeft,
  SequenceRowLeadingSpacer,
} from './AnyCompositeRow'
import {usePropHighlightMouseEnter} from './usePropHighlightMouseEnter'
import type {GraphEditorColors} from '@dreamerbird/core/types/private'
import {graphEditorColors} from '@dreamerbird/sync-server/state/schema'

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

const PrimitivePropRowIconContainer = styled.button<{
  $isSelected: boolean
  $graphEditorColor: keyof GraphEditorColors
}>`
  background: none;
  border: none;
  outline: none;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  width: 22px;
  height: 22px;
  margin-left: 2px;
  padding: 0;
  border-radius: 4px;
  color: ${(props) =>
    props.$isSelected
      ? graphEditorColors[props.$graphEditorColor].iconColor
      : nextPrevCursorsTheme.offColor};

  &:not([disabled]):hover {
    color: var(--theatre-text-primary);
    background: var(--theatre-ui-hover, rgba(255, 255, 255, 0.055));
  }

  &:focus-visible {
    outline: 1px solid var(--theatre-accent);
  }

  &:disabled {
    cursor: default;
  }
`

const GraphIcon = () => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width="10"
    height="12"
    viewBox="0 0 640 512"
  >
    <g transform="translate(0 100)">
      <path
        fill="currentColor"
        d="M368 32h-96c-17.67 0-32 14.33-32 32v96c0 17.67 14.33 32 32 32h96c17.67 0 32-14.33 32-32V64c0-17.67-14.33-32-32-32zM208 88h-84.75C113.75 64.56 90.84 48 64 48 28.66 48 0 76.65 0 112s28.66 64 64 64c26.84 0 49.75-16.56 59.25-40h79.73c-55.37 32.52-95.86 87.32-109.54 152h49.4c11.3-41.61 36.77-77.21 71.04-101.56-3.7-8.08-5.88-16.99-5.88-26.44V88zm-48 232H64c-17.67 0-32 14.33-32 32v96c0 17.67 14.33 32 32 32h96c17.67 0 32-14.33 32-32v-96c0-17.67-14.33-32-32-32zM576 48c-26.84 0-49.75 16.56-59.25 40H432v72c0 9.45-2.19 18.36-5.88 26.44 34.27 24.35 59.74 59.95 71.04 101.56h49.4c-13.68-64.68-54.17-119.48-109.54-152h79.73c9.5 23.44 32.41 40 59.25 40 35.34 0 64-28.65 64-64s-28.66-64-64-64zm0 272h-96c-17.67 0-32 14.33-32 32v96c0 17.67 14.33 32 32 32h96c17.67 0 32-14.33 32-32v-96c0-17.67-14.33-32-32-32z"
      />
    </g>
  </svg>
)

const PrimitivePropRowHead_Label = styled.span`
  ${sequenceRowLabelCSS};
  flex: 1;
  margin-right: 8px;

  ${PrimitivePropRowHead}:hover & {
    color: var(--theatre-text-primary);
  }
`

const PrimitivePropRowTools = styled.span`
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex: 0 0 auto;
  height: 100%;
  margin-left: auto;
`

const PrimitivePropRow: React.FC<{
  leaf: SequenceEditorTree_PrimitiveProp
}> = ({leaf}) => {
  const pointerToProp = pointerDeep(
    leaf.sheetObject.propsP,
    leaf.pathToProp,
  ) as Pointer<$IntentionalAny>

  const obj = leaf.sheetObject
  const {controlIndicators, keyframeControls} =
    useEditingToolsForSimplePropInDetailsPanel(
      pointerToProp,
      obj,
      leaf.propConf,
    )

  const possibleColor = usePrism(() => {
    const c = leaf.sheetObject.address
    const encodedPathToProp = encodePathToProp(leaf.pathToProp)
    return val(
      getStudio()!.atomP.historic.projects.stateByProjectId[c.projectId]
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
    getStudio()!.transaction(({stateEditors}) => {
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
  const isSelectable = true

  const [headRef, headNode] = useRefAndState<HTMLDivElement | null>(null)

  usePropHighlightMouseEnter(headNode, leaf)

  const [contextMenu] = useContextMenu(headNode, {
    projectId: leaf.sheetObject.address.projectId,
    items: () => [
      ...(keyframeControls
        ? [
            {
              type: 'normal' as const,
              label: t(
                keyframeControls.cur.type === 'on'
                  ? 'keyframes.remove'
                  : 'keyframes.add',
              ),
              callback: keyframeControls.cur.toggle,
            },
          ]
        : []),
      {type: 'normal', label: curveAction, callback: toggleSelect},
      {type: 'separator'},
      {
        type: 'normal',
        label: removeFromTimeline,
        callback: () => {
          getStudio()!.publicApi.transaction(({unsequenceProp}) => {
            unsequenceProp(pointerToProp)
          })
        },
      },
    ],
  })

  return (
    <PrimitivePropRowContainer $depth={leaf.depth}>
      {contextMenu}
      <PrimitivePropRowHead
        ref={headRef}
        $isEven={leaf.n % 2 === 0}
        style={{
          height: leaf.nodeHeight + 'px',
        }}
        $depth={leaf.depth}
        $isSelected={isSelected === true}
      >
        <SequenceRowLeadingSpacer />
        <PrimitivePropRowHead_Label title={String(label)}>
          {label}
        </PrimitivePropRowHead_Label>
        <PrimitivePropRowTools>
          {controlIndicators}
          <PrimitivePropRowIconContainer
            onClick={toggleSelect}
            $isSelected={isSelected === true}
            $graphEditorColor={possibleColor ?? '1'}
            style={{opacity: isSelectable ? 1 : 0.25}}
            disabled={!isSelectable}
            aria-label={curveAction}
            title={curveAction}
          >
            <GraphIcon />
          </PrimitivePropRowIconContainer>
        </PrimitivePropRowTools>
      </PrimitivePropRowHead>
    </PrimitivePropRowContainer>
  )
}

export default PrimitivePropRow
