import React, {useState, useSyncExternalStore} from 'react'
import styled from 'styled-components'
import {getWorkbenchSync, val} from '@dreamerbird/core'
import {useT} from '@dreamerbird/workbench/i18n'
import {useProjectReadOnly, useProjectUserEditing} from '../projectUserEditing'
import {
  sharedUiEditing,
  useSharedUiEditing,
} from '../collaboration/sharedUiEditing'
import type {CharacterPathTrackObject} from '../characterPaths/storage'
import type {AnimationTracksObject} from './storage'
import {renameTrack} from './renameTrack'
import {trackNameLimit, validTrackName} from './trackName'

const Input = styled.input`
  box-sizing: border-box;
  min-width: 0;
  flex: 1;
  width: 100%;
  height: 26px;
  padding: 0 6px;
  border: 1px solid var(--theatre-panel-border);
  border-radius: 4px;
  background: var(--theatre-input-bg, #303132);
  font: inherit;
  color: inherit;
  text-overflow: ellipsis;
  &:focus {
    outline: 1px solid var(--theatre-ui-accent, #79c6ac);
    outline-offset: -1px;
  }
`

type Props = {name: string; inline: boolean} & (
  | {object: AnimationTracksObject; trackId: string}
  | {object: CharacterPathTrackObject; trackId?: undefined}
)

export function TrackNameField(props: Props) {
  const {object, inline, name} = props
  const t = useT()
  const label = t('shared.timeline.trackName')
  const editing = useProjectUserEditing(object.address.projectId)
  const readOnly = useProjectReadOnly(editing)
  const api = useSharedUiEditing(object, 'rename_track')
  const ready = useSyncExternalStore(
    api?.subscribe ?? editing.subscribe,
    () => !!api?.ready(),
  )
  const disabled = sharedUiEditing(object) ? !ready : readOnly
  const cancelled = React.useRef(false)
  const [draft, setDraft] = useState<{
    text: string
    original: string
    revision?: number
  }>()
  const begin = () => {
    cancelled.current = false
    if (!disabled)
      setDraft({text: name, original: name, revision: api?.revision()})
  }
  function commit() {
    setDraft(undefined)
    if (cancelled.current || !draft || disabled || draft.original !== name)
      return
    const next = draft.text.trim()
    if (!validTrackName(next) || next === name) return
    const id = props.trackId ?? ''
    if (api && draft.revision !== undefined) {
      void api.submit(
        [{object, operation: 'rename_track', args: [id, next]}],
        draft.revision,
      )
      return
    }
    if (editing.readOnly || sharedUiEditing(object)) return
    const pointer =
      props.trackId === undefined
        ? props.object.props.characterPathClips
        : props.object.props.animationTracks
    const {value} = renameTrack(val(pointer), id, next)
    getWorkbenchSync()?.transaction(({set}) => set(pointer, value))
  }
  if (inline && !draft)
    return (
      <span
        className="cs-strip-row-track-name"
        title={name}
        onDoubleClick={(event) => {
          event.stopPropagation()
          begin()
        }}
      >
        {name}
      </span>
    )
  return (
    <Input
      data-track-name={inline ? 'row' : 'sidebar'}
      aria-label={label}
      title={name}
      value={draft?.text ?? name}
      disabled={disabled}
      autoFocus={inline}
      maxLength={trackNameLimit}
      onFocus={(event) => {
        begin()
        event.currentTarget.select()
      }}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onChange={(event) => {
        if (draft) setDraft({...draft, text: event.currentTarget.value})
      }}
      onBlur={commit}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Escape') {
          cancelled.current = true
          event.preventDefault()
          setDraft(undefined)
          if (!inline) event.currentTarget.blur()
        } else if (event.key === 'Enter') {
          event.preventDefault()
          event.currentTarget.blur()
        }
      }}
    />
  )
}
