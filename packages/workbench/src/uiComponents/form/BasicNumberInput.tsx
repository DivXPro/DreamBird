import {clamp, isInteger, round} from 'lodash-es'
import type {MutableRefObject} from 'react'
import {useEffect} from 'react'
import {useState} from 'react'
import React, {useCallback, useMemo, useRef} from 'react'
import styled from 'styled-components'
import useRefAndState from '@dreamerbird/workbench/utils/useRefAndState'
import useOnClickOutside from '@dreamerbird/workbench/uiComponents/useOnClickOutside'
import useDrag from '@dreamerbird/workbench/uiComponents/useDrag'
import type {ProjectId} from '@dreamerbird/core/types/public'
import {
  getProjectUserEditing,
  useProjectUserEditingCancel,
} from '@dreamerbird/workbench/projectUserEditing'
import {numberDragScale, snapNumber} from './numberDrag'

const Container = styled.div`
  height: 100%;
  width: 100%;
  position: relative;
  z-index: 0;
  box-sizing: border-box;
  display: flex;
  align-items: center;

  &:after {
    position: absolute;
    inset: 0;
    display: block;
    content: ' ';
    background-color: transparent;
    border: 1px solid transparent;
    z-index: -2;
    box-sizing: border-box;
    border-radius: 1px;
  }

  &:hover:after,
  &.dragging:after,
  &.editingViaKeyboard:after {
    background-color: var(--theatre-ui-hover, #ffffff14);
  }

  &.dragging:after,
  &.editingViaKeyboard:after {
    border-color: var(--theatre-ui-border, #00000059);
  }
`

const Input = styled.input`
  box-sizing: border-box;
  background: transparent;
  border: 1px solid transparent;
  color: var(--theatre-ui-text, rgba(255, 255, 255, 0.9));
  padding: 0 6px;
  font: inherit;
  font-variant-numeric: tabular-nums;
  outline: none;
  cursor: ew-resize;
  text-align: left;
  width: 100%;
  height: 100%;
  border-radius: 2px;

  &:focus,
  &:read-only {
    cursor: text;
  }
`

const FillIndicator = styled.div`
  position: absolute;
  inset: 0;
  transform: scale(var(--percentage), 1);
  transform-origin: top left;
  background-color: var(--theatre-ui-selected, #2d5561);
  z-index: -1;
  border-radius: 2px;
  pointer-events: none;

  ${Container}.dragging &, ${Container}.noFocus:hover & {
    background-color: var(--theatre-ui-selected-border, #338198);
  }
`

type IState_NoFocus = {
  mode: 'noFocus'
}

type IState_EditingViaKeyboard = {
  mode: 'editingViaKeyboard'
  currentEditedValueInString: string
  valueBeforeEditing: number
}

type IState_Dragging = {
  mode: 'dragging'
}

type IState = IState_NoFocus | IState_EditingViaKeyboard | IState_Dragging

const alwaysValid = (v: number) => true

export type BasicNumberInputNudgeFn = (params: {
  deltaX: number
  deltaFraction: number
  magnitude: number
}) => number

const BasicNumberInput: React.FC<{
  value: number
  beginNumericEdit?: () => () => boolean
  temporarilySetValue: (v: number) => void
  discardTemporaryValue: () => void
  permanentlySetValue: (v: number) => void
  className?: string
  range?: [min: number, max: number]
  isValid?: (v: number) => boolean
  inputRef?: MutableRefObject<HTMLInputElement | null>
  id?: string
  name?: string
  inputMode?: 'decimal' | 'numeric'
  'aria-label'?: string
  dragSnapSteps?: readonly [normal: number, precise: number]
  /**
   * Called when the user hits Enter. One of the *SetValue() callbacks will be called
   * before this, so use this for UI purposes such as closing a popover.
   */
  onBlur?: () => void
  nudge: BasicNumberInputNudgeFn
  autoFocus?: boolean
  readOnly?: boolean
  disabled?: boolean
  cancelOnEscape?: boolean
  suffix?: string
  projectId?: ProjectId
}> = (propsA) => {
  const [stateRef] = useRefAndState<IState>({mode: 'noFocus'})
  const isValid = propsA.isValid ?? alwaysValid

  const propsRef = useRef(propsA)
  propsRef.current = propsA

  const inputRef = useRef<HTMLInputElement | null>(null)
  const {inputRef: forwardedRef} = propsA
  const setInputRef = useCallback(
    (node: HTMLInputElement | null) => {
      inputRef.current = node
      if (forwardedRef) forwardedRef.current = node
    },
    [forwardedRef],
  )

  useOnClickOutside(
    inputRef.current,
    () => {
      inputRef.current!.blur()
    },
    stateRef.current.mode === 'editingViaKeyboard',
  )

  const editGuardRef = useRef<() => boolean>(() => true)

  useProjectUserEditingCancel(propsA.projectId, () => {
    if (stateRef.current.mode === 'editingViaKeyboard') {
      propsRef.current.discardTemporaryValue()
      stateRef.current = {mode: 'noFocus'}
    }
  })

  const callbacks = useMemo(() => {
    const inputChange = (e: React.ChangeEvent) => {
      if (propsRef.current.readOnly) return
      const target = e.target as HTMLInputElement
      const {value} = target
      if (stateRef.current.mode === 'noFocus') {
        transitionToEditingViaKeyboardMode(false)
      }
      const curState = stateRef.current
      if (curState.mode !== 'editingViaKeyboard' || !editGuardRef.current()) {
        return
      }

      stateRef.current = {...curState, currentEditedValueInString: value}

      const valInFloat = parseFloat(value)
      if (!isFinite(valInFloat) || !isValid(valInFloat)) return

      propsRef.current.temporarilySetValue(valInFloat)
    }

    const onBlur = () => {
      if (stateRef.current.mode === 'editingViaKeyboard') {
        commitKeyboardInput()
      }
      propsRef.current.onBlur?.()
    }

    const commitKeyboardInput = () => {
      const curState = stateRef.current
      if (curState.mode !== 'editingViaKeyboard') return
      // Consume this draft before invoking callbacks. Enter and Tab also
      // blur the field, and saving can synchronously unmount it.
      stateRef.current = {mode: 'noFocus'}
      const value = parseFloat(curState.currentEditedValueInString)

      if (
        !editGuardRef.current() ||
        propsRef.current.readOnly ||
        !isFinite(value) ||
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

    const transitionToEditingViaKeyboardMode = (select = true) => {
      const {projectId, value} = propsRef.current
      const canEdit =
        propsRef.current.beginNumericEdit?.() ??
        (projectId ? getProjectUserEditing(projectId).guard() : () => true)
      if (!canEdit()) return
      editGuardRef.current = canEdit
      stateRef.current = {
        mode: 'editingViaKeyboard',
        currentEditedValueInString: String(value),
        valueBeforeEditing: value,
      }

      if (select) {
        setTimeout(() => {
          const input = inputRef.current
          if (!input || !canEdit()) return
          const root = input.getRootNode()
          if (
            (root instanceof Document || root instanceof ShadowRoot) &&
            root.activeElement === input
          ) {
            input.select()
          }
        })
      }
    }

    let inputWidth: number

    const transitionToDraggingMode = () => {
      if (propsRef.current.readOnly) return false
      editGuardRef.current =
        propsRef.current.beginNumericEdit?.() ??
        (propsRef.current.projectId
          ? getProjectUserEditing(propsRef.current.projectId).guard()
          : () => true)
      if (!editGuardRef.current()) return false
      const curValue = propsRef.current.value
      inputWidth = inputRef.current?.getBoundingClientRect().width!

      stateRef.current = {
        mode: 'dragging',
      }

      let valueBeforeDragging = curValue
      let valueDuringDragging = curValue
      let unsnappedValue = curValue

      return {
        onDrag(_dx: number, _dy: number, e: MouseEvent, mx: number) {
          // We use `mx` here because it allows us to offer better UX when dragging
          // a value beyond its range. If we were to use `_dx`, and the number had a range,
          // and the user nudged the number beyond its range, they would have to un-nudge all
          // the way back until the number's value is within its range. But with `mx`,
          // as soon as they reverse their mouse drag, the number will jump back to its range.
          const {dragSnapSteps, nudge, range} = propsRef.current
          const deltaX = mx * numberDragScale(e, dragSnapSteps !== undefined)
          const newValue =
            unsnappedValue +
            nudge({
              deltaX,
              deltaFraction: deltaX / inputWidth,
              magnitude: 1,
            })

          unsnappedValue = range
            ? clamp(newValue, range[0], range[1])
            : newValue
          const step =
            e.ctrlKey || e.metaKey
              ? dragSnapSteps?.[e.shiftKey ? 1 : 0]
              : undefined
          const snapped = snapNumber(unsnappedValue, step)
          valueDuringDragging = range
            ? clamp(snapped, range[0], range[1])
            : snapped

          if (editGuardRef.current())
            propsRef.current.temporarilySetValue(valueDuringDragging)
        },
        onDragEnd(happened: boolean) {
          if (!happened || !editGuardRef.current()) {
            propsRef.current.discardTemporaryValue()
            stateRef.current = {mode: 'noFocus'}
          } else {
            if (valueBeforeDragging === valueDuringDragging) {
              propsRef.current.discardTemporaryValue()
            } else {
              propsRef.current.permanentlySetValue(valueDuringDragging)
            }
            stateRef.current = {mode: 'noFocus'}
          }
        },
        onClick() {
          inputRef.current!.focus()
          inputRef.current!.setSelectionRange(0, 100)
        },
      }
    }

    return {
      inputChange,
      onBlur,
      transitionToDraggingMode,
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
      ? `${format(propsA.value)}${propsA.suffix ? ` ${propsA.suffix}` : ''}`
      : stateRef.current.currentEditedValueInString

  if (typeof value === 'number' && isNaN(value)) {
    value = 'NaN'
  }

  const theInput = (
    <Input
      key="input"
      type="text"
      id={propsA.id}
      name={propsA.name}
      inputMode={propsA.inputMode}
      aria-label={propsA['aria-label']}
      onChange={callbacks.inputChange}
      value={value}
      onBlur={callbacks.onBlur}
      onKeyDown={callbacks.onInputKeyDown}
      onClick={callbacks.onClick}
      onFocus={callbacks.onFocus}
      ref={setInputRef}
      onMouseDown={(e: React.MouseEvent) => {
        e.stopPropagation()
      }}
      onDoubleClick={(e: React.MouseEvent) => {
        if (!propsA.readOnly) e.preventDefault()
        e.stopPropagation()
      }}
      autoFocus={propsA.autoFocus}
      readOnly={propsA.readOnly}
      disabled={propsA.disabled}
    />
  )

  const {range} = propsA
  const num = parseFloat(value)

  const fillIndicator = range ? (
    <FillIndicator
      style={{
        // @ts-ignore
        '--percentage': clamp((num - range[0]) / (range[1] - range[0]), 0, 1),
      }}
    />
  ) : null

  const [dragNode, setDragNode] = useState<HTMLDivElement | null>(null)
  useDrag(dragNode, {
    debugName: 'form/BasicNumberInput',
    cancelOnEscape: propsA.cancelOnEscape,
    onDragStart: callbacks.transitionToDraggingMode,
    lockCSSCursorTo: 'ew-resize',
    shouldPointerLock: true,
    disabled: stateRef.current.mode === 'editingViaKeyboard' || propsA.readOnly,
    projectId: propsA.projectId,
  })

  return (
    <Container
      ref={setDragNode}
      className={propsA.className + ' ' + stateRef.current.mode}
    >
      {theInput}
      {fillIndicator}
    </Container>
  )
}

function format(v: number): string {
  return isNaN(v) ? 'NaN' : isInteger(v) ? v.toFixed(0) : round(v, 3).toString()
}

export default BasicNumberInput
