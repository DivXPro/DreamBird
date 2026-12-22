import type {$FixMe, ProjectId} from '@dreamerbird/core/types/public'
import React from 'react'
import styled, {css} from 'styled-components'
import noop from '@dreamerbird/utils/noop'
import {pointerEventsAutoInNormalMode} from '@dreamerbird/workbench/css'
import {useProjectUserEditingCancel} from '@dreamerbird/workbench/projectUserEditing'
import {ChevronDown, Package} from '@dreamerbird/workbench/uiComponents/icons'

export const Container = styled.li`
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  justify-content: flex-start;
  flex-direction: column;
  align-items: stretch;
`

export const BaseHeader = styled.div``

const Header = styled(BaseHeader)`
  position: relative;
  margin-top: 2px;
  margin-bottom: 2px;
  margin-inline: 4px;
  padding-left: calc(4px + var(--depth) * 16px);
  padding-right: 8px;
  gap: 4px;
  height: 30px;
  line-height: 0;
  box-sizing: border-box;
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  pointer-events: none;
  white-space: nowrap;

  border-radius: 6px;
  color: var(--theatre-text-primary);
  background: transparent;
  border: 1px solid transparent;

  &.descendant-is-selected {
    color: var(--theatre-text-secondary);
  }

  &[data-drop='before'] {
    box-shadow: inset 0 2px var(--theatre-accent);
  }
  &[data-drop='after'] {
    box-shadow: inset 0 -2px var(--theatre-accent);
  }
  &[data-drop='inside'] {
    outline: 1px solid var(--theatre-accent);
  }
  &[data-object-hidden] > span {
    opacity: 0.55;
  }
  &[draggable='true'] {
    cursor: grab;
    user-select: none;
  }
  &[data-renaming] {
    background: var(--theatre-panel-bg-65);
  }

  ${pointerEventsAutoInNormalMode};
  &:not(.not-selectable, .selected, [data-renaming]):hover {
    background: var(--theatre-input-bg);
  }

  &:not(.not-selectable, .selected, [data-renaming]):active {
    background: var(--theatre-input-bg);
    border-color: var(--theatre-panel-border);
  }

  &.selected:not([data-renaming]) {
    color: var(--theatre-accent);
    background: var(--theatre-selected-bg);
    border-color: var(--theatre-selected-border);
  }
`

export const outlineItemFont = css`
  font-weight: 500;
  font-size: 13px;
  line-height: 18px;
`

const Head_Label = styled.span`
  ${outlineItemFont};

  ${pointerEventsAutoInNormalMode};
  position: relative;
  // Compensate for border bottom
  top: 0.5px;
  display: flex;
  height: 20px;
  align-items: center;
  box-sizing: border-box;
`

const NameInput = styled.input`
  ${outlineItemFont};
  background: transparent;
  border: 0;
  border-radius: 4px;
  color: var(--theatre-text-primary);
  height: 18px;
  padding: 0 4px;
  width: 150px;
  outline: 1px solid var(--theatre-accent);
  box-sizing: border-box;

  &::placeholder {
    color: var(--theatre-text-muted);
  }
`

const Head_IconContainer = styled.div`
  font-weight: 500;
  display: flex;
  justify-content: center;
  align-items: center;
  position: relative;
  opacity: 0.99;
`

const Head_Icon_WithDescendants = styled.span`
  font-size: 9px;
  position: relative;
  display: block;
  transition: transform 0.1s ease-out;

  &:hover {
    transform: rotate(-20deg);
  }

  ${Container}.collapsed & {
    transform: rotate(-90deg);

    &:hover {
      transform: rotate(-70deg);
    }
  }
`

const ChildrenContainer = styled.ul`
  margin: 0;
  padding: 0;
  list-style: none;

  ${Container}.collapsed & {
    display: none;
  }
`

type SelectionStatus =
  | 'not-selectable'
  | 'not-selected'
  | 'selected'
  | 'descendant-is-selected'

type NameEdit = {
  projectId: ProjectId
  canSubmit: () => boolean
  onSubmit: (name: string) => void
  onCancel: () => void
}

function OutlineNameInput({
  value,
  projectId,
  canSubmit,
  onSubmit,
  onCancel,
}: NameEdit & {value: string}) {
  const input = React.useRef<HTMLInputElement>(null)
  const [draft, setDraft] = React.useState<{
    text: string | undefined
    canSubmit: () => boolean
  }>()
  const editable = canSubmit()
  const text =
    editable && draft?.canSubmit === canSubmit ? draft.text : undefined

  useProjectUserEditingCancel(projectId, () => {
    setDraft({text: undefined, canSubmit})
  })
  React.useLayoutEffect(() => {
    if (!editable && !input.current?.matches(':focus')) onCancel()
  }, [editable, onCancel])

  return (
    <NameInput
      ref={input}
      autoFocus={editable}
      readOnly={!editable}
      value={text ?? value}
      onFocus={(e) => e.currentTarget.select()}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => {
        if (canSubmit()) setDraft({text: e.currentTarget.value, canSubmit})
      }}
      onBlur={() => {
        if (!canSubmit()) onCancel()
      }}
      onKeyDown={(e) => {
        // 输入态接管按键:别让折叠/全局快捷键抢(spec §8)
        e.stopPropagation()
        if (e.key === 'Enter' && canSubmit()) {
          onSubmit(e.currentTarget.value)
        } else if (e.key === 'Escape') {
          onCancel()
        }
      }}
    />
  )
}

const BaseItem: React.FC<{
  label: React.ReactNode
  select?: React.MouseEventHandler<HTMLDivElement>
  rowProps?: React.HTMLAttributes<HTMLDivElement>
  icon?: React.ReactNode
  objectKey?: string
  sharedTarget?: string
  hidden?: boolean
  depth: number
  selectionStatus: SelectionStatus
  labelDecoration?: React.ReactNode
  rowEditor?: React.ReactNode
  children?: React.ReactNode | undefined
  collapsed?: boolean
  setIsCollapsed?: (v: boolean) => void
  headerRef?: React.MutableRefObject<$FixMe>
  rename?: NameEdit
}> = ({
  label,
  children,
  depth,
  select,
  rowProps,
  icon,
  objectKey,
  sharedTarget,
  hidden,
  selectionStatus,
  labelDecoration,
  rowEditor,
  collapsed = false,
  setIsCollapsed,
  headerRef,
  rename,
}) => {
  const canContainChildren = children !== undefined

  return (
    <Container
      style={
        /* @ts-ignore */
        {'--depth': depth}
      }
      className={collapsed ? 'collapsed' : ''}
    >
      <Header
        className={selectionStatus}
        data-renaming={rename ? true : undefined}
        onClick={select ?? noop}
        {...(!rename && rowProps)}
        data-object-key={objectKey}
        data-shared-target={sharedTarget}
        data-object-hidden={hidden || undefined}
        data-header
        ref={headerRef}
      >
        <Head_IconContainer>
          {canContainChildren ? (
            <Head_Icon_WithDescendants
              onClick={(evt) => {
                evt.stopPropagation()
                evt.preventDefault()
                setIsCollapsed?.(!collapsed)
              }}
            >
              <ChevronDown />
            </Head_Icon_WithDescendants>
          ) : (
            icon ?? <Package />
          )}
        </Head_IconContainer>

        {canContainChildren && icon}
        <Head_Label>
          {rename ? (
            <OutlineNameInput
              {...rename}
              value={typeof label === 'string' ? label : ''}
            />
          ) : (
            <span>{label}</span>
          )}
        </Head_Label>
        {labelDecoration}
      </Header>
      {rowEditor}
      {canContainChildren && <ChildrenContainer>{children}</ChildrenContainer>}
    </Container>
  )
}

export default BaseItem
