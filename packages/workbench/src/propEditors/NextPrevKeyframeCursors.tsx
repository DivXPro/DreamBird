import type {ProjectId, VoidFn} from '@dreamerbird/core/types/public'
import {pointerEventsAutoInNormalMode} from '@dreamerbird/workbench/css'
import React from 'react'
import styled, {css} from 'styled-components'
import {PresenceFlag} from '@dreamerbird/workbench/uiComponents/usePresence'
import usePresence from '@dreamerbird/workbench/uiComponents/usePresence'
import type {StudioSheetItemKey} from '@dreamerbird/core/types/private'
import type {BasicKeyframe} from '@dreamerbird/core'
import {useT} from '@dreamerbird/workbench/i18n'
import {
  isProjectReadOnly,
  useProjectReadOnly,
} from '@dreamerbird/workbench/projectUserEditing'

export type NearbyKeyframesControls = {
  prev?: Pick<BasicKeyframe, 'position'> & {
    jump: VoidFn
    itemKey: StudioSheetItemKey
  }
  cur:
    | {type: 'on'; toggle: VoidFn; itemKey: StudioSheetItemKey}
    | {type: 'off'; toggle: VoidFn}
    | {type: 'unsequenced'; toggle: VoidFn}
  next?: Pick<BasicKeyframe, 'position'> & {
    jump: VoidFn
    itemKey: StudioSheetItemKey
  }
}

const cursorWidth = 13

export const KeyframeControlSlot = styled.div`
  display: grid;
  place-items: center;
  flex: 0 0 ${cursorWidth * 3}px;
  min-width: 0;
`

const Container = styled.div`
  display: flex;
  align-items: center;
`

const Button = styled.div`
  display: grid;
  place-items: center;
  width: ${cursorWidth}px;
  height: 20px;
  cursor: pointer;
`

export const nextPrevCursorsTheme = {
  offColor: '#555',
  onColor: '#e0c917',
}

const CurButton = styled.button<{
  $compact: boolean
  $presence: PresenceFlag | undefined
}>`
  ${pointerEventsAutoInNormalMode};
  display: grid;
  place-items: center;
  width: ${({$compact}) => ($compact ? 26 : cursorWidth)}px;
  height: ${({$compact}) => ($compact ? 26 : 20)}px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  --keyframe-color: var(--theatre-text-muted);
  color: ${({$presence}) =>
    $presence === PresenceFlag.Primary
      ? 'var(--theatre-ui-text, white)'
      : 'var(--keyframe-color)'};
  cursor: pointer;

  &[data-keyframe-state='on'] {
    --keyframe-color: var(--theatre-ui-keyframe-selected, #e0c917);
  }

  &::before {
    content: '';
    box-sizing: border-box;
    width: ${({$compact}) => ($compact ? 8 : 7)}px;
    height: ${({$compact}) => ($compact ? 8 : 7)}px;
    transform: rotate(45deg);
    border: 1px solid currentColor;
    border-radius: 1px;
  }

  &[data-keyframe-state='on']::before {
    background: currentColor;
  }

  &[data-keyframe-state='unsequenced']::before {
    border-style: dashed;
  }

  &:hover:not(:disabled),
  &:focus-visible {
    color: var(--theatre-ui-keyframe-selected, #e0c917);
    background: var(--theatre-input-bg);
  }

  &:focus-visible {
    outline: 1px solid var(--theatre-accent);
    outline-offset: -1px;
  }

  &:disabled {
    cursor: default;
  }
`

export function CompactKeyframeButton({
  state,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  state: NearbyKeyframesControls['cur']['type']
}) {
  return (
    <CurButton
      {...props}
      type="button"
      $compact
      $presence={undefined}
      data-keyframe-state={state}
    />
  )
}

const pointerEventsNone = css`
  pointer-events: none !important;
`

const PrevOrNextButton = styled(Button)<{
  $available: boolean
  $flag: PresenceFlag | undefined
}>`
  visibility: ${(props) => (props.$available ? 'visible' : 'hidden')};
  color: ${(props) =>
    props.$flag === PresenceFlag.Primary
      ? 'var(--theatre-ui-text, white)'
      : 'var(--theatre-text-muted)'};

  &:hover {
    color: var(--theatre-ui-keyframe-selected, #e0c917);
  }

  ${(props) =>
    props.$available ? pointerEventsAutoInNormalMode : pointerEventsNone};
`

namespace Icons {
  const Chevron_Group = styled.g`
    stroke-width: 1;
    ${PrevOrNextButton}:hover & path {
      stroke-width: 3;
    }
  `

  export const Prev = () => (
    <svg
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <Chevron_Group transform={`translate(6 3)`}>
        <path d="M4 1L1 4L4 7" stroke="currentColor" />
      </Chevron_Group>
    </svg>
  )

  export const Next = () => (
    <svg
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <Chevron_Group transform={`translate(1 3)`}>
        <path d="M1 1L4 4L1 7" stroke="currentColor" />
      </Chevron_Group>
    </svg>
  )
}

const NextPrevKeyframeCursors: React.FC<
  NearbyKeyframesControls & {
    projectId: ProjectId
    detailLabel?: string
    sharedToggle?: () => void
  }
> = (props) => {
  const t = useT()
  const readOnly = useProjectReadOnly(props.projectId)
  const compact = props.detailLabel !== undefined
  const action = t(
    props.cur.type === 'on' ? 'keyframes.remove' : 'keyframes.add',
  )
  const prevPresence = usePresence(props.prev?.itemKey)
  const curPresence = usePresence(
    props.cur?.type === 'on' ? props.cur.itemKey : undefined,
  )
  const nextPresence = usePresence(props.next?.itemKey)

  return (
    <Container>
      {!compact && (
        <PrevOrNextButton
          $available={!!props.prev}
          onClick={props.prev?.jump}
          $flag={prevPresence.flag}
          {...prevPresence.attrs}
        >
          <Icons.Prev />
        </PrevOrNextButton>
      )}
      <CurButton
        type="button"
        $compact={compact}
        data-keyframe-state={props.cur.type}
        disabled={readOnly && !props.sharedToggle}
        aria-label={compact ? `${props.detailLabel} · ${action}` : action}
        title={action}
        onClick={() => {
          if (isProjectReadOnly(props.projectId)) props.sharedToggle?.()
          else if (!props.sharedToggle) props.cur.toggle()
        }}
        $presence={curPresence.flag}
        {...curPresence.attrs}
      />
      {!compact && (
        <PrevOrNextButton
          $available={!!props.next}
          onClick={props.next?.jump}
          $flag={nextPresence.flag}
          {...nextPresence.attrs}
        >
          <Icons.Next />
        </PrevOrNextButton>
      )}
    </Container>
  )
}

export default NextPrevKeyframeCursors
