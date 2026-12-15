import styled from 'styled-components'
import type {MutableRefObject} from 'react'
import {useEffect} from 'react'
import React, {useMemo, useRef} from 'react'
import {mergeRefs} from 'react-merge-refs'
import useRefAndState from '@dreamerbird/workbench/utils/useRefAndState'
import useOnClickOutside from '@dreamerbird/workbench/uiComponents/useOnClickOutside'
import type {ProjectId} from '@dreamerbird/core/types/public'
import {
  getProjectUserEditing,
  useProjectUserEditingCancel,
} from '@dreamerbird/workbench/projectUserEditing'

const Input = styled.input.attrs({type: 'text'})`
  background: transparent;
  border: 1px solid transparent;
  color: var(--theatre-ui-text, rgba(255, 255, 255, 0.9));
  padding: 1px 6px;
  font: inherit;
  outline: none;
  cursor: text;
  text-align: left;
  width: 100%;
  height: calc(100% - 4px);
  border-radius: 2px;
  border: 1px solid transparent;
  box-sizing: border-box;

  &:hover {
    background-color: var(--theatre-ui-input, #10101042);
    border-color: var(--theatre-ui-border, #00000059);
  }

  &:hover,
  &:focus {
    cursor: text;
    background-color: var(--theatre-ui-input, #10101042);
    border-color: var(--theatre-ui-border, #00000059);
  }

  &.invalid {
    border-color: red;
  }
`

type IState_NoFocus = {
  mode: 'noFocus'
}

type IState_EditingViaKeyboard = {
  mode: 'editingViaKeyboard'
  currentEditedValueInString: string
  valueBeforeEditing: string
}

type IState = IState_NoFocus | IState_EditingViaKeyboard

const alwaysValid = (v: string) => true

const BasicStringInput: React.FC<{
  value: string
  temporarilySetValue: (v: string) => void
  discardTemporaryValue: () => void
  permanentlySetValue: (v: string) => void
  className?: string
  isValid?: (v: string) => boolean
  inputRef?: MutableRefObject<HTMLInputElement | null>
  /**
   * Called when the user hits Enter. One of the *SetValue() callbacks will be called
   * before this, so use this for UI purposes such as closing a popover.
   */
  onBlur?: () => void
  autoFocus?: boolean
  readOnly?: boolean
  projectId?: ProjectId
}> = (props) => {
  const [stateRef] = useRefAndState<IState>({mode: 'noFocus'})
  const isValid = props.isValid ?? alwaysValid

  const propsRef = useRef(props)
  propsRef.current = props

  const inputRef = useRef<HTMLInputElement | null>(null)
  const editGuardRef = useRef<() => boolean>(() => true)

  useProjectUserEditingCancel(props.projectId, () => {
    if (stateRef.current.mode === 'editingViaKeyboard') {
      propsRef.current.discardTemporaryValue()
      stateRef.current = {mode: 'noFocus'}
    }
  })

  useOnClickOutside(
    inputRef.current,
    () => {
      inputRef.current!.blur()
    },
    stateRef.current.mode === 'editingViaKeyboard',
  )

  const callbacks = useMemo(() => {
    const inputChange = (e: React.ChangeEvent) => {
      if (propsRef.current.readOnly) return
      const target = e.target as HTMLInputElement
      const {value} = target
      if (stateRef.current.mode === 'noFocus') {
        transitionToEditingViaKeyboardMode()
      }
      const curState = stateRef.current
      if (curState.mode !== 'editingViaKeyboard' || !editGuardRef.current()) {
        return
      }

      stateRef.current = {...curState, currentEditedValueInString: value}

      if (!isValid(value)) return

      propsRef.current.temporarilySetValue(value)
    }

    const onBlur = () => {
      if (stateRef.current.mode === 'editingViaKeyboard') {
        commitKeyboardInput()
        stateRef.current = {mode: 'noFocus'}
      }
      propsRef.current.onBlur?.()
    }

    const commitKeyboardInput = () => {
      const curState = stateRef.current
      if (curState.mode !== 'editingViaKeyboard') return
      const value = curState.currentEditedValueInString

      if (
        !editGuardRef.current() ||
        propsRef.current.readOnly ||
        !isValid(value)
      ) {
        propsRef.current.discardTemporaryValue()
      } else {
        if (curState.valueBeforeEditing === value) {
          propsRef.current.discardTemporaryValue()
        } else {
          propsRef.current.permanentlySetValue(value)
        }
      }
    }

    const onInputKeyDown = (e: React.KeyboardEvent) => {
      if (propsRef.current.readOnly) return
      if (e.key === 'Escape') {
        propsRef.current.discardTemporaryValue()
        stateRef.current = {mode: 'noFocus'}
        inputRef.current!.blur()
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        commitKeyboardInput()
        inputRef.current!.blur()
      }
    }

    const onClick = (e: React.MouseEvent) => {
      if (propsRef.current.readOnly) return
      if (stateRef.current.mode === 'noFocus') {
        const c = inputRef.current!
        c.focus()
        e.preventDefault()
        e.stopPropagation()
      } else {
        e.stopPropagation()
      }
    }

    const onFocus = () => {
      if (propsRef.current.readOnly) return
      if (stateRef.current.mode === 'noFocus') {
        transitionToEditingViaKeyboardMode()
      }
    }

    const transitionToEditingViaKeyboardMode = () => {
      const {projectId, value} = propsRef.current
      const canEdit = projectId
        ? getProjectUserEditing(projectId).guard()
        : () => true
      if (!canEdit()) return
      editGuardRef.current = canEdit
      stateRef.current = {
        mode: 'editingViaKeyboard',
        currentEditedValueInString: value,
        valueBeforeEditing: value,
      }
    }

    return {
      inputChange,
      onBlur,
      onInputKeyDown,
      onClick,
      onFocus,
    }
  }, [])

  // Call onBlur on unmount. Because technically it _is_ a blur, but also, otherwise edits wouldn't be committed.
  useEffect(() => {
    return () => {
      callbacks.onBlur()
    }
  }, [])

  let value =
    stateRef.current.mode !== 'editingViaKeyboard'
      ? format(props.value)
      : stateRef.current.currentEditedValueInString

  const _refs = [inputRef]
  if (props.inputRef) _refs.push(props.inputRef)

  const theInput = (
    <Input
      key="input"
      type="text"
      className={`${props.className ?? ''} ${!isValid(value) ? 'invalid' : ''}`}
      onChange={callbacks.inputChange}
      value={value}
      onBlur={callbacks.onBlur}
      onKeyDown={callbacks.onInputKeyDown}
      onClick={callbacks.onClick}
      onFocus={callbacks.onFocus}
      ref={mergeRefs(_refs)}
      onMouseDown={(e: React.MouseEvent) => {
        e.stopPropagation()
      }}
      onDoubleClick={(e: React.MouseEvent) => {
        if (!props.readOnly) e.preventDefault()
        e.stopPropagation()
      }}
      autoFocus={props.autoFocus}
      readOnly={props.readOnly}
    />
  )

  return theInput
}

function format(v: string): string {
  return v
}

export default BasicStringInput
